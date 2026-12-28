"""
Модуль для извлечения содержимого веб-страниц из ссылок в сообщениях.
Находит все URL в тексте, скачивает контент и подставляет его в запрос.
"""

import re
import json
import time
import logging
import asyncio
from urllib.parse import parse_qs, unquote, urldefrag, urlparse, urljoin
from typing import List, Optional, Tuple

import aiohttp
from bs4 import BeautifulSoup

logger = logging.getLogger(__name__)
reader_audit = logging.getLogger('uvicorn.error.marketplace_reader')

# Регулярка для поиска URL в тексте
URL_PATTERN = re.compile(
    r'(https?://[^\s<>\"\'\)\]\,]+)',
    re.IGNORECASE
)

# Лимиты
MAX_URLS = 5               # Макс. ссылок для обработки в одном сообщении
MAX_CONTENT_PER_URL = 15000  # Макс. символов текста с одной страницы
MAX_QUERY_PAGE_TEXT = 500_000
from contextvars import ContextVar
# Query-based readers select a bounded excerpt after fetching. Other callers
# retain the original limit; never raise the amount sent to a model here.
page_text_limit = ContextVar('page_text_limit', default=MAX_CONTENT_PER_URL)
FETCH_TIMEOUT = 15          # Таймаут на скачивание (секунды)

# User-Agent для обхода простых блокировок
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
    "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Upgrade-Insecure-Requests": "1",
}

# Прокси через российский сервер (для обхода гео-блокировок)
from config import RU_PROXY_URL


# Ссылка на файл Google Диска: /file/d/ID/..., ?id=ID, /open?id=ID
GDRIVE_PATTERN = re.compile(
    r'drive\.google\.com/(?:file/d/([a-zA-Z0-9_-]+)|(?:open|uc)\?[^\s]*\bid=([a-zA-Z0-9_-]+))',
    re.IGNORECASE
)
GDRIVE_MAX_SIZE = 200 * 1024 * 1024  # 200MB защитный лимит на скачивание


def extract_gdrive_file_id(text: str) -> Optional[str]:
    """Находит первую ссылку на файл Google Диска в тексте и возвращает его file_id."""
    match = GDRIVE_PATTERN.search(text)
    if not match:
        return None
    return next((g for g in match.groups() if g), None)


async def _read_gdrive_response(resp: aiohttp.ClientResponse, file_id: str) -> Tuple[Optional[bytes], Optional[str], str]:
    if resp.status != 200:
        return None, None, f"[Ошибка загрузки с Google Диска: HTTP {resp.status}]"

    content_length = resp.headers.get("Content-Length")
    if content_length and int(content_length) > GDRIVE_MAX_SIZE:
        return None, None, f"[Ошибка: файл больше {GDRIVE_MAX_SIZE // (1024 * 1024)}MB]"

    filename = file_id
    cd = resp.headers.get("Content-Disposition", "")
    name_match = re.search(r'filename\*?="?(?:UTF-8\'\')?([^";]+)"?', cd)
    if name_match:
        filename = name_match.group(1)

    # Читаем потоково и обрываем сразу при превышении лимита — Content-Length может
    # отсутствовать (chunked-ответ), поэтому resp.read() целиком небезопасен для памяти.
    chunks = []
    total = 0
    async for chunk in resp.content.iter_chunked(1024 * 1024):
        total += len(chunk)
        if total > GDRIVE_MAX_SIZE:
            return None, None, f"[Ошибка: файл больше {GDRIVE_MAX_SIZE // (1024 * 1024)}MB]"
        chunks.append(chunk)

    return b"".join(chunks), filename, ""


async def download_gdrive_file(file_id: str) -> Tuple[Optional[bytes], Optional[str], str]:
    """
    Скачивает файл с Google Диска по file_id (ссылка должна быть открыта на доступ "Все, у кого есть ссылка").
    Для больших файлов Google Диск отдаёт HTML-страницу с предупреждением — обходим через токен confirm.
    Возвращает (bytes, filename, сообщение_об_ошибке). bytes=None при ошибке.
    """
    base_url = f"https://drive.google.com/uc?export=download&id={file_id}"
    timeout = aiohttp.ClientTimeout(total=120)
    try:
        async with aiohttp.ClientSession(timeout=timeout, headers=HEADERS) as session:
            async with session.get(base_url, allow_redirects=True, ssl=False) as resp:
                content_type = resp.headers.get("Content-Type", "")
                if "text/html" in content_type:
                    html_text = await resp.text(errors="replace")
                    confirm_match = re.search(r'confirm=([0-9A-Za-z_-]+)', html_text)
                    if not confirm_match:
                        return None, None, "[Ошибка: не удалось скачать файл с Google Диска. Проверьте, что доступ открыт по ссылке.]"
                    confirm_url = f"https://drive.google.com/uc?export=download&confirm={confirm_match.group(1)}&id={file_id}"
                    async with session.get(confirm_url, allow_redirects=True, ssl=False) as resp2:
                        return await _read_gdrive_response(resp2, file_id)
                return await _read_gdrive_response(resp, file_id)
    except asyncio.TimeoutError:
        return None, None, "[Ошибка: превышено время ожидания загрузки с Google Диска]"
    except Exception as e:
        logger.error(f"Google Drive download error: {e}")
        return None, None, f"[Ошибка загрузки с Google Диска: {str(e)[:100]}]"


def find_urls(text: str) -> List[str]:
    """Находит все URL в тексте."""
    urls = URL_PATTERN.findall(text)
    # Убираем дубликаты, сохраняя порядок
    seen = set()
    unique = []
    for url in urls:
        # Очищаем URL от возможных лишних символов на конце
        url = url.rstrip('.,;:!?')
        if url not in seen:
            seen.add(url)
            unique.append(url)
    return unique[:MAX_URLS]


def _product_metadata(soup: BeautifulSoup) -> str:
    """Keep product facts embedded in JSON-LD before removing script tags."""
    products = []

    def visit(value):
        if isinstance(value, list):
            for item in value:
                visit(item)
        elif isinstance(value, dict):
            kind = value.get("@type", [])
            kinds = [kind] if isinstance(kind, str) else kind
            if isinstance(kinds, list) and any(str(k).rsplit("/", 1)[-1] == "Product" for k in kinds):
                facts = {k: value[k] for k in (
                    "name", "description", "sku", "brand", "offers", "aggregateRating", "review",
                ) if k in value}
                if facts:
                    products.append(json.dumps(facts, ensure_ascii=False))
            for child in value.values():
                if isinstance(child, (dict, list)):
                    visit(child)

    for script in soup.find_all("script", type="application/ld+json"):
        try:
            visit(json.loads(script.string or script.get_text()))
        except (ValueError, TypeError, RecursionError):
            continue
    if not products:
        return ""
    return "Данные товара из страницы (JSON-LD):\n" + "\n".join(products)[:MAX_CONTENT_PER_URL]


_STRUCTURED_TYPES = {
    "QAPage", "DiscussionForumPosting", "Article", "NewsArticle",
    "BlogPosting", "TechArticle", "FAQPage", "HowTo",
}
_JS_PLACEHOLDER_RE = re.compile(
    r"please\s+enable\s+javascript|javascript\s+(?:is\s+required|must\s+be\s+enabled|disabled)|"
    r"you\s+need\s+to\s+enable\s+javascript|включите\s+javascript|"
    r"requires?\s+javascript\s+to\s+(?:run|work|view)",
    re.I,
)


def _looks_like_js_placeholder(text: str) -> bool:
    collapsed = " ".join((text or "").split())
    return len(collapsed) < 400 and bool(_JS_PLACEHOLDER_RE.search(collapsed))


def _ld_author(value) -> str:
    if isinstance(value, dict):
        return str(value.get("name") or value.get("alternateName") or "").strip()
    if isinstance(value, list) and value:
        return _ld_author(value[0])
    return str(value or "").strip() if isinstance(value, str) else ""


def _ld_text(value) -> str:
    if not isinstance(value, str):
        return ""
    if "<" in value and ">" in value:
        return BeautifulSoup(value, "html.parser").get_text(" ", strip=True)
    return " ".join(value.split())


def _structured_metadata(soup: BeautifulSoup) -> str:
    """Extract readable Q&A/article facts from JSON-LD when the HTML body is JS-rendered."""
    sections = []

    def format_answer(ans: dict, label: str) -> str:
        body = _ld_text(ans.get("text"))
        if not body:
            return ""
        meta = [p for p in (_ld_author(ans.get("author")), str(ans.get("dateCreated") or ans.get("datePublished") or "")[:10]) if p]
        votes = ans.get("upvoteCount")
        if isinstance(votes, int) and votes > 0:
            meta.append(f"+{votes}")
        head = f"{label} ({', '.join(meta)})" if meta else label
        return f"{head}: {body[:1800]}"

    def visit(value):
        if isinstance(value, list):
            for item in value:
                visit(item)
            return
        if not isinstance(value, dict):
            return
        raw_type = value.get("@type", [])
        kinds = {str(k).rsplit("/", 1)[-1] for k in ([raw_type] if isinstance(raw_type, str) else raw_type or [])}
        if kinds & _STRUCTURED_TYPES:
            parts = []
            title = _ld_text(value.get("headline") or value.get("name"))
            if title:
                parts.append(title)
            if "QAPage" in kinds and isinstance(value.get("mainEntity"), dict):
                q = value["mainEntity"]
                q_title = _ld_text(q.get("name"))
                if q_title and q_title != title:
                    parts.append(q_title)
                q_meta = [p for p in (_ld_author(q.get("author")), str(q.get("dateCreated") or q.get("datePublished") or "")[:10]) if p]
                q_text = _ld_text(q.get("text"))
                if q_text:
                    prefix = f"Вопрос ({', '.join(q_meta)}): " if q_meta else "Вопрос: "
                    parts.append(prefix + q_text[:2500])
                accepted = q.get("acceptedAnswer")
                if isinstance(accepted, dict):
                    formatted = format_answer(accepted, "Принятый ответ")
                    if formatted:
                        parts.append(formatted)
                suggested = q.get("suggestedAnswer") or []
                if isinstance(suggested, dict):
                    suggested = [suggested]
                for idx, ans in enumerate(suggested[:8], 1):
                    if isinstance(ans, dict):
                        formatted = format_answer(ans, f"Ответ {idx}")
                        if formatted:
                            parts.append(formatted)
            elif "FAQPage" in kinds and isinstance(value.get("mainEntity"), list):
                for item in value["mainEntity"][:12]:
                    if not isinstance(item, dict):
                        continue
                    q_name = _ld_text(item.get("name"))
                    ans = item.get("acceptedAnswer")
                    ans_text = _ld_text(ans.get("text")) if isinstance(ans, dict) else ""
                    if q_name and ans_text:
                        parts.append(f"{q_name}\n{ans_text[:1200]}")
            else:
                meta = [p for p in (_ld_author(value.get("author")), str(value.get("datePublished") or "")[:10]) if p]
                if meta:
                    parts.append(", ".join(meta))
                body = _ld_text(value.get("articleBody") or value.get("text") or value.get("description"))
                if body:
                    parts.append(body[:6000])
            block = "\n".join(parts).strip()
            if len(block) >= 80:
                sections.append(block)
        for child in value.values():
            if isinstance(child, (dict, list)):
                visit(child)

    for script in soup.find_all("script", type="application/ld+json"):
        try:
            visit(json.loads(script.string or script.get_text()))
        except (ValueError, TypeError, RecursionError):
            continue
    return "\n\n".join(sections)[:MAX_CONTENT_PER_URL]


def _clean_noscript_fallback(chunks: list[str], page_url: str = "") -> str:
    """Extract readable SSR content from <noscript> when the main body is an empty JS shell."""
    raw = "\n".join(c for c in chunks if c and c.strip())
    if not raw:
        return ""
    ns_soup = BeautifulSoup(raw, "html.parser")
    for tag in ns_soup(["script", "style", "nav", "footer", "form", "iframe", "svg",
                        "button", "input", "select", "textarea", "menu", "menuitem"]):
        tag.decompose()
    for link in ns_soup.find_all("a", href=True, limit=64):
        label = link.get_text(" ", strip=True)
        target = urljoin(page_url, link["href"]) if page_url else link["href"]
        parsed = urlparse(target)
        if label and len(target) <= 2048 and parsed.scheme in {"http", "https"} and parsed.hostname and not parsed.username and not parsed.password:
            link.replace_with(f"{label} ({target})")
    lines = [line.strip() for line in ns_soup.get_text(separator="\n", strip=True).splitlines() if line.strip()]
    text = "\n".join(lines)
    if len(text) < 120 or _looks_like_js_placeholder(text) or _looks_like_bot_wall(text):
        return ""
    return text


def _format_discourse_topic(data: dict, url: str) -> str:
    """Format a Discourse topic JSON payload into structured posts with author roles."""
    if not isinstance(data, dict):
        return ""
    posts = (data.get("post_stream") or {}).get("posts") or []
    if not posts:
        return ""
    title = str(data.get("title") or "").strip()
    blocks = []
    if title:
        blocks.append(f"{title}\nURL: {url}")
    total_chars = sum(len(b) for b in blocks)
    count = 0
    for post in posts:
        if not isinstance(post, dict):
            continue
        cooked = post.get("cooked") or ""
        if not cooked:
            continue
        post_soup = BeautifulSoup(cooked, "html.parser")
        for link in post_soup.find_all("a", href=True, limit=24):
            label = link.get_text(" ", strip=True)
            target = urljoin(url, link["href"])
            parsed = urlparse(target)
            if label and len(target) <= 2048 and parsed.scheme in {"http", "https"} and parsed.hostname:
                link.replace_with(f"{label} ({target})")
        body = "\n".join(line.strip() for line in post_soup.get_text("\n", strip=True).splitlines() if line.strip())
        if not body:
            continue
        author = str(post.get("username") or post.get("name") or "user").strip()
        date = str(post.get("created_at") or "")[:10]
        flags = []
        if post.get("staff") or post.get("admin") or post.get("moderator"):
            flags.append("сотрудник")
        if post.get("accepted_answer"):
            flags.append("решение")
        meta = ", ".join(p for p in (date, *flags) if p)
        header = f"@{author} ({meta})" if meta else f"@{author}"
        entry = f"{header}:\n{body[:3000]}"
        if total_chars + len(entry) > MAX_CONTENT_PER_URL and count > 0:
            break
        blocks.append(entry)
        total_chars += len(entry) + 2
        count += 1
        if count >= 25:
            break
    if count == 0:
        return ""
    return "\n\n".join(blocks)


async def _fetch_discourse_topic(session: aiohttp.ClientSession, url: str, html: str) -> str:
    """Read Discourse forum topics via their public .json endpoint when available."""
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return ""
    if not re.match(r'^/t/(?:[^/]+/)?\d+(?:/\d+)?/?$', parsed.path):
        return ""
    head = (html or "")[:25_000].lower()
    if not ('content="discourse' in head or "content='discourse" in head or 'id="data-preloaded"' in head or 'discourse-' in head):
        return ""
    json_path = re.sub(r'(/t/(?:[^/]+/)?\d+)(?:/\d+)?/?$', r'\1.json', parsed.path)
    json_url = f"{parsed.scheme}://{parsed.netloc}{json_path}"
    try:
        async with session.get(
            json_url,
            headers={**HEADERS, "Accept": "application/json"},
            allow_redirects=False,
            ssl=False,
            timeout=aiohttp.ClientTimeout(total=6),
        ) as resp:
            if resp.status != 200 or "json" not in (resp.headers.get("Content-Type") or "").lower():
                return ""
            try:
                raw = await resp.content.readexactly(1_500_001)
            except asyncio.IncompleteReadError as exc:
                raw = exc.partial
            if len(raw) > 1_500_000:
                return ""
        data = json.loads(raw.decode("utf-8", errors="replace"))
        formatted = _format_discourse_topic(data, url)
        return formatted if len(formatted) >= 100 else ""
    except (aiohttp.ClientError, asyncio.TimeoutError, ValueError, TypeError):
        return ""


def _clean_html(html: str, page_url: str = '') -> str:
    """Извлекает чистый текст из HTML, удаляя скрипты, стили и навигацию."""
    soup = BeautifulSoup(html, "html.parser")
    product_facts = _product_metadata(soup)
    structured_facts = _structured_metadata(soup)
    noscript_chunks = [tag.decode_contents() for tag in soup.find_all("noscript")]
    cards = {}
    releases = {}
    host = urlparse(page_url).hostname
    for link in soup.select('a[href]'):
        target = urljoin(page_url, link.get('href', ''))
        parsed = urlparse(target)
        if (len(releases) < 10 and parsed.scheme == 'https' and parsed.hostname == host
                and not (parsed.username or parsed.password or parsed.query or parsed.fragment)
                and re.search(r'/(?:downloads/release|releases/tag)/[^/]+/?$', parsed.path)):
            label = link.get_text(' ', strip=True)
            if re.search(r'\d+\.\d+', label):
                releases.setdefault(target, label[:100])
        if not is_ru_marketplace(target) or parsed.scheme != 'https':
            continue
        if not re.match(r'^/(product0?/|card/|product--[^/]+/|catalog/\d+/detail\.aspx)', parsed.path):
            continue
        cards.setdefault(target, link.get_text(' ',strip=True)[:180] or 'Карточка товара')
        if len(cards) >= 24:
            break
    candidate_links = ('Ссылки на отдельные карточки из страницы (ещё не проверены):\n'+ '\n'.join(f'{label} — {target}' for target,label in cards.items())+'\n\n') if cards else ''
    
    # Удаляем ненужные теги, НО ОСТАВЛЯЕМ header и aside, так как там часто лежат виджеты курсов
    for tag in soup(["script", "style", "nav", "footer", 
                     "form", "iframe", "noscript", "svg",
                     "button", "input", "select", "textarea",
                     "menu", "menuitem"]):
        if tag.name == 'button' and tag.find_parent(['th', 'td']):
            tag.unwrap()  # Sort controls often contain the only column label.
            continue
        tag.decompose()
    
    # Match actual control names, not substrings in layout containers. In
    # particular touchnav-wrapper can wrap the whole Python.org article and
    # header_margin-left contains CBR's currency table. Widgets/banners may be
    # editorial content. Never discard a container carrying the primary body.
    boilerplate = re.compile(
        r"^(?:nav(?:igation|bar)?|menu|breadcrumbs?|sidebar|cookie(?:s)?|"
        r"popup|modal|share|social|advert(?:isement|ising)?|footer)(?:$|[-_])", re.I
    )
    for attr in ("class", "id"):
        for tag in soup.find_all(attrs={attr: boilerplate}):
            if tag.attrs is None or tag.name in {"html", "body", "main", "article"}:
                continue
            if tag.get("role") == "main" or tag.find(["main", "article", "table"]) or tag.find(attrs={"role": "main"}):
                continue
            tag.decompose()
    
    # Расширенный поиск основного контента — пробуем множество селекторов
    candidates = [
        soup.find("article"),
        soup.find("main"),
        soup.find(role="main"),
        soup.find(class_=re.compile(r"(article|post[-_]?content|entry[-_]?content|page[-_]?content|main[-_]?content|news[-_]?content|single[-_]?content|detail)", re.I)),
        soup.find(id=re.compile(r"(article|content|main|post|entry|page[-_]?body|news)", re.I)),
        soup.find(class_=re.compile(r"(content|text|body|wrapper|container)", re.I)),
    ]
    
    # Берём первого непустого кандидата с достаточным количеством текста
    main_content = None
    for candidate in candidates:
        if candidate:
            candidate_text = candidate.get_text(strip=True)
            if len(candidate_text) > 200:
                main_content = candidate
                break
    
    # Если ни один селектор не дал хорошего результата — ищем самый большой div
    if not main_content:
        all_divs = soup.find_all(["div", "section"])
        best_div = None
        best_len = 0
        for div in all_divs:
            t = div.get_text(strip=True)
            if len(t) > best_len:
                best_len = len(t)
                best_div = div
        body_size = len((soup.body or soup).get_text(strip=True))
        if best_div and best_len > 200 and best_len >= 0.65 * body_size:
            main_content = best_div
    
    # Запасной вариант — body целиком
    if not main_content:
        main_content = soup.body or soup
    
    # Preserve names rendered only as image alt text (common in statistics tables).
    for image in soup.find_all('img', alt=True):
        alt = image.get('alt', '').strip()
        if alt:
            image.replace_with(alt[:160])
    # Tables may be siblings of the article, or lower down than the text budget.
    # Keep cell boundaries and column headings so numbers retain their meaning.
    tables, table_chars = [], 0
    for table in soup.find_all('table', limit=8):
        rows = []
        for row in table.find_all('tr', limit=60):
            cells = [' '.join(cell.stripped_strings)[:240] for cell in row.find_all(['th', 'td'], recursive=False)[:16]]
            if cells:
                rows.append(' | '.join(cells))
        while rows and table_chars + len('\n'.join(rows)) > 6500:
            rows.pop()
        block = '\n'.join(rows)
        if block:
            tables.append(block); table_chars += len(block)
    table_text = 'Таблицы страницы (строки и столбцы):\n' + '\n\n'.join(tables) + '\n\n' if tables else ''
    # Let the reader follow a relevant guide/detail link rather than search again.
    for link in main_content.find_all('a', href=True, limit=64):
        label = link.get_text(' ', strip=True)
        target = urljoin(page_url, link['href'])
        parsed = urlparse(target)
        if is_ru_marketplace(page_url) and (
            not is_ru_marketplace(target)
            or re.match(r'^/(my|cart|checkout|account|auth)(/|$)', parsed.path)
        ):
            link.replace_with(label)
            continue
        if label and len(target) <= 2048 and parsed.scheme in {'http', 'https'} and parsed.hostname and not parsed.username and not parsed.password:
            link.replace_with(f'{label} ({target})')
    # Получаем текст
    text = main_content.get_text(separator="\n", strip=True)
    
    # Убираем лишние пустые строки и короткие мусорные строки (меню, кнопки)
    lines = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        # Пропускаем строки-ссылки навигации (очень короткие одиночные слова без предложений)
        if len(line) < 3 and not any(char.isalnum() for char in line):
            continue
        lines.append(line)
    text = "\n".join(lines)

    if len(text) < 200 or _looks_like_js_placeholder(text):
        noscript_text = _clean_noscript_fallback(noscript_chunks, page_url)
        if noscript_text and len(noscript_text) > len(text):
            text = noscript_text
        if len(text) < 200 and len(structured_facts) >= 100:
            text = f"{text}\n\n{structured_facts}".strip() if text else structured_facts

    body = (product_facts + "\n\n" + text).strip() if product_facts else text
    release_links = ('Ссылки на конкретные выпуски из страницы:\n'
                     + '\n'.join(f'{label} — {target}' for target, label in releases.items()) + '\n\n') if releases else ''
    return candidate_links + release_links + table_text + body


def _web_pdf_text(data: bytes, limit=500_000) -> str:
    """Bound extraction, preserving source page numbers and missing-page information."""
    import fitz

    sections = []
    skipped = []
    used = 0
    truncated = False
    with fitz.open(stream=data, filetype='pdf') as pdf:
        if pdf.needs_pass:
            return '[Ошибка чтения PDF: требуется пароль]'
        total = len(pdf)
        for i in range(min(total, 300)):
            if used >= limit:
                truncated = True
                break
            try:
                text = pdf[i].get_text(sort=True).strip()
            except (RuntimeError, ValueError):
                text = ''
            if not text:
                skipped.append(i+1)
                continue
            size = min(30000, limit-used)
            truncated |= len(text)>size
            sections.append(f'Страница {i + 1}:\n{text[:size]}')
            used += len(sections[-1])+2
    if not sections:
        return '[Ошибка чтения PDF: в проверенных страницах нет доступного текста. Нужен OCR или другой источник]'
    notes = []
    if skipped:
        notes.append('Без извлечённого текста (возможен скан): '+', '.join(map(str,skipped[:12]))+('…' if len(skipped)>12 else ''))
    if truncated or total>300:
        notes.append('Текст извлечён частично')
    return 'PDF — извлечённый текст\n' + '\n'.join(notes) + '\n\n' + '\n\n'.join(sections)


async def _read_pdf_response(response, *, component=False):
    data = bytearray()
    max_mb = 16 if component else 10
    async for chunk in response.content.iter_chunked(65536):
        data.extend(chunk)
        if len(data)>max_mb*1024*1024:
            return -1, f'[Ошибка чтения PDF: размер превышает {max_mb} МБ]'
    if b'%PDF-' not in data[:1024]:
        return -1, '[Ошибка чтения PDF: по ссылке получен другой формат]'
    try:
        text = await asyncio.to_thread(_web_pdf_text, bytes(data), MAX_QUERY_PAGE_TEXT if component else page_text_limit.get())
    except Exception:
        return -1, '[Ошибка чтения PDF: повреждён или недоступен. Проверь другой источник]'
    return (200 if text.startswith('PDF —') else -1), text


async def _fetch_direct(session: aiohttp.ClientSession, url: str, *, redirects=True) -> Tuple[int, str]:
    """Прямой запрос к URL. Возвращает (status_code, html_or_error)."""
    async with session.get(url, allow_redirects=redirects, ssl=None if not redirects else False) as resp:
        if resp.headers.get('cf-mitigated', '').lower() == 'challenge':
            return 403, ''
        if resp.status != 200:
            location = resp.headers.get("Location", "") if not redirects else ""
            return resp.status, location
        content_type = resp.headers.get("Content-Type", "").lower()
        if 'application/pdf' in content_type or (urlparse(url).path.lower().endswith('.pdf')
                and 'text/html' not in content_type):
            return await _read_pdf_response(resp, component=not redirects)
        if not any(kind in content_type for kind in ("text/html", "text/plain", "application/json", "+json")):
            return -1, f"[Невозможно прочитать: тип контента {content_type}]"
        if not redirects:
            data = bytearray()
            async for chunk in resp.content.iter_chunked(64 * 1024):
                data.extend(chunk)
                if len(data) > 4 * 1024 * 1024:
                    break
            return 200, data.decode(resp.charset or "utf-8", errors="replace")
        return 200, await resp.text(errors="replace")


class _PublicWebResolver(aiohttp.ThreadedResolver):
    async def resolve(self, host, port=0, family=0):
        from ipaddress import ip_address

        addresses = await super().resolve(host, port, family)
        if any(not ip_address(item["host"]).is_global for item in addresses):
            raise OSError("Non-public web address")
        return addresses


async def fetch_component_document(url: str, *, follow_datasheet: str = "", _follow_download: bool = True) -> Tuple[str, str]:
    from app.services.page_shot import public_http_url

    try:
        async with asyncio.timeout(8), aiohttp.ClientSession(
            headers=HEADERS, timeout=aiohttp.ClientTimeout(total=6),
            connector=aiohttp.TCPConnector(resolver=_PublicWebResolver()),
            max_field_size=32768, max_line_size=32768,
        ) as session:
            for _ in range(4):
                await asyncio.to_thread(public_http_url, url)
                status, content = await _fetch_direct(session, url, redirects=False)
                if status not in (301, 302, 303, 307, 308) or not content:
                    break
                url = urljoin(url, content)
        if status == 200 and content.startswith('PDF — извлечённый текст'):
            return url, content
        if status == 200 and not content.startswith('['):
            if follow_datasheet:
                soup = BeautifulSoup(content, "html.parser")
                for link in soup.select("a[href], iframe[src]"):
                    target = urljoin(url, link.get("href") or link["src"])
                    path = urlparse(target).path.lower()
                    label = (target + " " + link.get_text(" ", strip=True)).casefold()
                    if follow_datasheet.casefold() not in label or target == url:
                        continue
                    if path.endswith(".pdf"):
                        resolved, document = await fetch_component_document(target)
                    elif (_follow_download and "/download/" in path
                          and urlparse(target).netloc == urlparse(url).netloc):
                        resolved, document = await fetch_component_document(
                            target, follow_datasheet=follow_datasheet, _follow_download=False,
                        )
                    else:
                        continue
                    if document and (document.startswith("PDF — извлечённый текст") or urlparse(resolved).path.lower().endswith(".pdf")):
                        return resolved, document
                    break
            text = _clean_html(content, url)
            if (len(text) >= 50 and not _looks_like_bot_wall(text)
                    and not (len(text) < 500 and '<script' in content.lower())):
                return url, text
    except (ValueError, LookupError, OSError, RuntimeError, aiohttp.ClientError, asyncio.TimeoutError):
        pass
    return url, ''


_SENSITIVE_QUERY_KEYS = frozenset({
    "token", "key", "secret", "password", "auth", "sig", "session", "cookie", "access_token",
})


async def fetch_rendered_search_page(url: str) -> str:
    """Render a public search result through the hosted reader."""
    from app.services.page_shot import public_http_url

    try:
        clean_url = urldefrag(url or "")[0]
        parsed = urlparse(clean_url)
        if is_ru_marketplace(clean_url):
            return ""
        if parsed.query:
            q_keys = {k.lower() for k in parse_qs(parsed.query, keep_blank_values=True)}
            if q_keys & _SENSITIVE_QUERY_KEYS:
                return ""
        async with asyncio.timeout(9):
            target = await asyncio.to_thread(public_http_url, clean_url)
            async with aiohttp.ClientSession(headers={
                "X-Retain-Images": "none", "X-Retain-Links": "text",
                "X-Max-Tokens": "12000", "X-Respond-Timing": "resource-idle",
                "X-Cache-Tolerance": "300",
            }) as session, session.get(f"https://r.jina.ai/{target}", allow_redirects=False) as response:
                if response.status != 200:
                    return ""
                data = bytearray()
                async for chunk in response.content.iter_chunked(16384):
                    data.extend(chunk)
                    if len(data) >= 180000:
                        break
        return _rendered_page_text(data.decode("utf-8", errors="replace"))
    except (ValueError, OSError, aiohttp.ClientError, asyncio.TimeoutError):
        pass
    return ""


def _rendered_page_text(payload: str) -> str:
    header, separator, body = payload.partition("Markdown Content:")
    body = body.strip()
    if (not separator or "URL Source:" not in header or len(body) < 100
            or _looks_like_bot_wall(header + body[:1500])
            or re.search(r"(?im)^Warning:.*(?:returned error|captcha|cloudflare|access denied|blocked)", header)):
        return ""
    title = re.search(r"(?m)^Title: (.+)$", header)
    return f"{title[1]}\n\n{body}" if title else body


async def _fetch_via_archive(session: aiohttp.ClientSession, url: str) -> Tuple[int, str]:
    """Попытка получить страницу через Wayback Machine (archive.org)."""
    archive_url = f"https://web.archive.org/web/2/{url}"
    try:
        async with session.get(archive_url, allow_redirects=True, ssl=False) as resp:
            if resp.status == 200:
                html = await resp.text(errors="replace")
                return 200, html
            return resp.status, ""
    except Exception:
        return -1, ""


def _archive_date(snapshot: str, original: str) -> str:
    capture = urlparse(snapshot)
    match = re.fullmatch(r'/web/(\d{14})(?:id_)?/(https?://.+)', capture.path)
    if capture.netloc != 'web.archive.org' or capture.query or not match:
        return ''
    archived, expected = urlparse(match[2]), urlparse(original)
    if archived.netloc != expected.netloc or archived.path.rstrip('/') != expected.path.rstrip('/'):
        return ''
    date = match[1]
    return f'{date[:4]}-{date[4:6]}-{date[6:8]}'


async def _recover_archived_page(url: str) -> Tuple[str, str]:
    from app.services.page_shot import public_http_url

    try:
        async with asyncio.timeout(7), aiohttp.ClientSession() as session:
            if urlparse(url).query or is_ru_marketplace(url):
                return url, ''
            public_url = (await asyncio.to_thread(public_http_url, url)).split('#', 1)[0]
            async with session.get('https://archive.org/wayback/available', params={'url': public_url},
                                   allow_redirects=False) as reply:
                if reply.status != 200:
                    return url, ''
                data = await reply.content.read(8192)
                capture = json.loads(data).get('archived_snapshots', {}).get('closest', {})
            snapshot = capture.get('url', '')
            if snapshot.startswith('http://'):
                snapshot = 'https://' + snapshot[len('http://'):]
            if not snapshot.startswith('https://') or not _archive_date(snapshot, public_url) or capture.get('available') is not True:
                return url, ''
            raw_snapshot = re.sub(r'(/web/\d{14})(?:id_)?/', r'\1id_/', snapshot, count=1)
            resolved, content = await fetch_component_document(raw_snapshot)
            date = _archive_date(resolved, public_url)
            if date and re.search(r'/web/\d{14}id_/', urlparse(resolved).path) and content:
                source = re.sub(r'(/web/\d{14})id_/', r'\1/', resolved, count=1)
                return source, f'[Копия из веб-архива, снимок от {date}]\n\n{content[:MAX_CONTENT_PER_URL]}'
    except (ValueError, LookupError, OSError, aiohttp.ClientError, asyncio.TimeoutError, AttributeError):
        pass
    return url, ''


# A dead proxy used to cost every page the full timeout. After a failure it is skipped for a while.
PROXY_TIMEOUT = 10
PROXY_COOLDOWN = 600
_proxy_down_until = 0.0

# Statuses that mean "we are not allowed", not "the page is gone".
BLOCK_STATUSES = {400, 401, 403, 407, 429, 498, 439}

# Marketplaces that refuse datacenter IPs (even a real Chromium gets the same wall), so their
# pages are pre-read for the model instead of being left to a tool call that always fails.
BOT_WALLED_HOSTS = (
    "ozon.ru", "ozon.by", "ozon.kz", "wildberries.ru", "wb.ru", "market.yandex.ru", "avito.ru",
    "aliexpress.ru", "megamarket.ru", "sbermegamarket.ru", "lamoda.ru", "citilink.ru", "dns-shop.ru",
)

_BOT_WALL_MARKERS = (
    "вы не робот", "подтвердите, что запросы отправляли вы", "похоже, нет соединения", "выключите vpn",
    "подозрительная активность", "доступ ограничен", "проблема с ip", "just a moment",
    "attention required", "are you not a robot", "verify you are human", "access denied", "enable javascript and cookies", "captcha", "антибот",
)


def is_bot_walled_host(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return any(host == h or host.endswith("." + h) for h in BOT_WALLED_HOSTS)


def _looks_like_bot_wall(text: str) -> bool:
    """A short page that is a challenge or a block notice, not content (real pages are long)."""
    lowered = ' '.join((text or "").lower().split())
    return len(lowered) < 2500 and any(marker in lowered for marker in _BOT_WALL_MARKERS)


RU_MARKETPLACE_HOSTS = tuple(h for h in BOT_WALLED_HOSTS if h not in ("ozon.by", "ozon.kz")) + (
    "mvideo.ru", "eldorado.ru", "lemanapro.ru", "leroymerlin.ru",
    "chipdip.ru", "terraelectronica.ru", "promelec.ru", "compel.ru", "platan.ru",
)


def is_ru_marketplace(url: str) -> bool:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or parsed.username or parsed.password:
        return False
    try:
        if parsed.port not in (None, 80, 443):
            return False
    except ValueError:
        return False
    host = (parsed.hostname or "").lower().rstrip(".")
    return any(host == h or host.endswith("." + h) for h in RU_MARKETPLACE_HOSTS)


def _mark_listing_page(url: str, text: str) -> str:
    """Categories are discovery evidence, never a verified individual offer."""
    p=urlparse(url)
    host=(p.hostname or '').lower()
    listing = (
        (host=='ozon.ru' or host.endswith('.ozon.ru')) and p.path.startswith(('/category/','/search'))
        or (host in ('wildberries.ru','wb.ru') or host.endswith(('.wildberries.ru','.wb.ru'))) and p.path.startswith('/catalog/') and not re.fullmatch(r'/catalog/\d+/detail\.aspx',p.path,re.I)
        or (host=='market.yandex.ru' or host.endswith('.market.yandex.ru')) and p.path.startswith(('/search','/catalog','/offers/'))
    )
    if listing:
        return '[Подборка/поиск, НЕ проверенная карточка товара. Найди реальные ссылки на отдельные карточки, открой их и сравни предложения. Этот URL не подходит для готовой рекомендации или корзины.]\n\n'+text
    return text


async def _fetch_via_ru_proxy(session: aiohttp.ClientSession, url: str) -> Tuple[int, str]:
    """Попытка получить страницу через российский прокси-сервер."""
    global _proxy_down_until
    if not RU_PROXY_URL or time.time() < _proxy_down_until:
        return -1, ""
    try:
        async with session.get(
            url, allow_redirects=True, ssl=False, proxy=RU_PROXY_URL,
            timeout=aiohttp.ClientTimeout(total=PROXY_TIMEOUT),
        ) as resp:
            if resp.status != 200:
                return resp.status, ""
            content_type = resp.headers.get("Content-Type", "")
            if 'application/pdf' in content_type.lower():
                return await _read_pdf_response(resp)
            if "text/html" not in content_type and "text/plain" not in content_type:
                return -1, f"[Невозможно прочитать: тип контента {content_type}]"
            html = await resp.text(errors="replace")
            return 200, html
    except Exception as e:
        _proxy_down_until = time.time() + PROXY_COOLDOWN
        logger.warning("RU proxy failed for %s (%s); skipping it for %ss", url, type(e).__name__, PROXY_COOLDOWN)
        return -1, ""


_URL_NOISE = {"product", "products", "category", "catalog", "catalogue", "item", "items", "dp", "itm", "p", "search", "html", "www"}


def _query_from_url(url: str) -> Tuple[str, str]:
    """(search query, SKU) guessed from a product or search URL: slugs read as words, long ids as SKU."""
    from app.services.article_access import doi_from_url
    if doi := doi_from_url(url):
        return f'"{doi}"', doi
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower().removeprefix("www.")
    brand = host.split(".")[0] if host else ""
    params = parse_qs(parsed.query)
    for key in ("text", "q", "query", "search", "searchtext"):
        if params.get(key):
            return f"{brand} {params[key][0]}".strip(), ""
    words, sku = [], ""
    for chunk in unquote(parsed.path).split("/"):
        for part in re.split(r"[-_+.]", chunk):
            if not part or part.lower() in _URL_NOISE:
                continue
            if part.isdigit() and len(part) >= 6:
                sku = sku or part
            elif len(part) > 1:
                words.append(part)
    return f"{brand} {' '.join(words[:14])}".strip(), sku


async def _recover_from_search(url: str) -> str:
    """The page itself is walled off for our server. The search index still knows the product."""
    try:
        from search_engine import search_web

        query, sku = _query_from_url(url)
        if not query:
            return ""
        results = await search_web(query, max_results=8)
        if not results and sku:
            results = await search_web(f"{query} {sku}", max_results=8)
    except Exception as exc:
        logger.info("Search recovery failed for %s: %s", url, exc)
        return ""
    host = (urlparse(url).hostname or "").lower().removeprefix("www.")
    base = ".".join(host.split(".")[-2:])
    same = [r for r in results if base and base in (urlparse(r.get("url") or "").hostname or "")]
    exact = [r for r in same if sku and sku in (r.get("url") or "")]
    picked = (exact + [r for r in same if r not in exact] + [r for r in results if r not in same])[:6]
    if not picked:
        return ""
    lines = [
        f"{i}. {(r.get('title') or '').strip()} – {(r.get('snippet') or '').strip()[:400]} ({r.get('url')})"
        for i, r in enumerate(picked, 1)
    ]
    return (
        f"[Сайт {host} закрыт от автоматического чтения с серверов (антибот-защита), саму страницу открыть "
        "не удалось. Ниже то, что поиск знает по этой ссылке: это может быть неполно и не заменяет сайт. "
        "Не выдавай эти фрагменты за прочитанную страницу. Если нужных фактов нет, уточни поиск "
        "по пробелу и открой альтернативный источник; сохрани полезную подтверждённую часть ответа.]\n\nЗапрос: " + query + "\n" + "\n".join(lines)
    )


def _is_fetch_failure(text: str) -> bool:
    stripped = (text or "").lstrip()
    return stripped.startswith(("[Ошибка", "[Страница пуста", "[Невозможно прочитать"))


async def _recover_with_kimi_fetch(url: str) -> str:
    try:
        from kimi_web_search import kimi_fetch

        fetched = await kimi_fetch(url)
        markdown = (fetched or {}).get("markdown") or ""
        if not markdown.strip() or _looks_like_bot_wall(markdown):
            return ""
        if len(markdown) > MAX_CONTENT_PER_URL:
            return markdown[:MAX_CONTENT_PER_URL] + "\n\n[...текст обрезан...]"
        return markdown
    except Exception as exc:
        logger.info("Kimi fetch fallback failed for %s: %s", url, exc)
        return ""


async def _fetch_url_content_local(url: str) -> Tuple[str, str]:
    """
    Скачивает и очищает контент одной URL.
    Порядок: российский прокси для маркетплейсов, прямой запрос для остальных, поисковая выдача по ссылке
    (для сайтов с антиботом), веб-архив. Возвращает (url, текст) или (url, сообщение_об_ошибке).
    """
    try:
        timeout = aiohttp.ClientTimeout(total=FETCH_TIMEOUT)
        # Modern CSP headers routinely exceed aiohttp's historical 8 KiB field
        # limit. Keep a bounded limit without mistaking a valid page for HTTP 400.
        async with aiohttp.ClientSession(headers=HEADERS, timeout=timeout, max_field_size=32768, max_line_size=32768) as session:
            # Read Russian product pages from the RU IP on the first attempt.
            # Keep direct access as a fallback when the tunnel is unavailable.
            proxy_first = bool(RU_PROXY_URL) and is_ru_marketplace(url)
            if proxy_first:
                status, html = await _fetch_via_ru_proxy(session, url)
                if status == -1:
                    status, html = await _fetch_direct(session, url)
            else:
                status, html = await _fetch_direct(session, url)
            if html and html.startswith(('PDF — извлечённый текст', '[Ошибка чтения PDF')):
                return url, html
            walled = status in BLOCK_STATUSES or (status == 200 and _looks_like_bot_wall(_clean_html(html)))

            if walled and not proxy_first:
                logger.info(f"HTTP {status} / bot wall for {url}, trying RU proxy...")
                proxy_status, proxy_html = await _fetch_via_ru_proxy(session, url)
                if proxy_status == 200 and not _looks_like_bot_wall(_clean_html(proxy_html)):
                    status, html, walled = proxy_status, proxy_html, False

            if walled:
                rendered = await fetch_rendered_search_page(url)
                if rendered:
                    limit = max(MAX_CONTENT_PER_URL, min(page_text_limit.get(), MAX_QUERY_PAGE_TEXT))
                    if len(rendered) > limit:
                        rendered = rendered[:limit] + "\n\n[...текст обрезан...]"
                    return url, rendered
                archived_url, archived = await _recover_archived_page(url)
                if archived:
                    return archived_url, archived
                recovered = await _recover_from_search(url)
                if recovered:
                    return url, recovered
                return url, (
                    "[Эта страница защищена от автоматического чтения и не открылась. "
                    "НЕ останавливайся на этом: сразу открой другой источник из выдачи через browse_page "
                    "или выполни уточнённый поиск по нужному факту и доведи ответ до конца.]"
                )

            note = ""
            if status != 200 or not html:
                rendered = await fetch_rendered_search_page(url)
                if rendered:
                    limit = max(MAX_CONTENT_PER_URL, min(page_text_limit.get(), MAX_QUERY_PAGE_TEXT))
                    if len(rendered) > limit:
                        rendered = rendered[:limit] + "\n\n[...текст обрезан...]"
                    return url, rendered
                logger.info(f"Trying Wayback Machine for {url}...")
                status, html = await _fetch_via_archive(session, url)
                if status == 200 and html:
                    note = "[Копия из веб-архива, может быть устаревшей]\n"

            if status != 200 or not html:
                if status == -1 and html:
                    return url, html  # content-type error
                return url, (
                    f"[Ошибка загрузки: HTTP {status}. Не останавливайся на этом: открой другой "
                    "источник из выдачи или уточни поисковый запрос и доведи ответ до конца.]"
                )

            discourse_text = await _fetch_discourse_topic(session, url, html)

        text = discourse_text or _clean_html(html, url)

        if not text or len(text) < 120 or _looks_like_js_placeholder(text):
            rendered = await fetch_rendered_search_page(url)
            if rendered:
                text = rendered
                note = ""

        if not text or len(text) < 50:
            return url, (
                "[Страница пуста или не содержит текста (возможно, требует JS). "
                "Открой другой источник из выдачи или выполни уточнённый поиск и доведи ответ до конца.]"
            )

        limit = max(MAX_CONTENT_PER_URL, min(page_text_limit.get(), MAX_QUERY_PAGE_TEXT))
        if len(text) > limit:
            text = text[:limit] + "\n\n[...текст обрезан...]"

        return url, note + text

    except asyncio.TimeoutError:
        return url, "[Ошибка: превышено время ожидания загрузки страницы]"
    except Exception as e:
        logger.error(f"Error fetching {url}: {e}")
        return url, f"[Ошибка загрузки: {str(e)[:100]}]"


async def fetch_url_content(url: str, *, use_kimi_fallback: bool = True) -> Tuple[str, str]:
    """Share identical reads within this turn only, including concurrent workers."""
    from turn_scope import page_reads, reader_mode
    reads = page_reads()
    if reads is None:
        return await _fetch_url_content_once(url, use_kimi_fallback=use_kimi_fallback)
    key = (url.strip(), reader_mode(), bool(use_kimi_fallback), page_text_limit.get())
    task = reads.get(key)
    if task is None:
        # Do not retain unbounded page content on a very large specification.
        if len(reads) >= 40:
            return await _fetch_url_content_once(url, use_kimi_fallback=use_kimi_fallback)
        task = asyncio.create_task(_fetch_url_content_once(url, use_kimi_fallback=use_kimi_fallback))
        reads[key] = task
    try:
        result = await asyncio.shield(task)
        if result[0] != url and len(reads) < 40:
            reads.setdefault((result[0], reader_mode(), bool(use_kimi_fallback), page_text_limit.get()), task)
        return result
    except Exception:
        reads.pop(key, None)
        raise


async def _fetch_url_content_once(url: str, *, use_kimi_fallback: bool = True) -> Tuple[str, str]:
    result = await _fetch_url_content_transport(url, use_kimi_fallback=use_kimi_fallback)
    from app.services.run_protocol import current_run
    record = current_run.get()
    if record:
        record.observe_page(f'URL: {result[0]}\n\n{result[1]}')
    return result


def _wb_basket_num(vol: int) -> str:
    """Standard Wildberries CDN volume -> basket number mapping."""
    if vol <= 143:
        return "01"
    if vol <= 287:
        return "02"
    if vol <= 431:
        return "03"
    if vol <= 719:
        return "04"
    if vol <= 1007:
        return "05"
    if vol <= 1061:
        return "06"
    if vol <= 1115:
        return "07"
    if vol <= 1169:
        return "08"
    if vol <= 1313:
        return "09"
    if vol <= 1601:
        return "10"
    if vol <= 1655:
        return "11"
    if vol <= 1919:
        return "12"
    if vol <= 2045:
        return "13"
    if vol <= 2189:
        return "14"
    if vol <= 2405:
        return "15"
    if vol <= 2621:
        return "16"
    if vol <= 2837:
        return "17"
    if vol <= 3053:
        return "18"
    if vol <= 3269:
        return "19"
    if vol <= 3485:
        return "20"
    if vol <= 3701:
        return "21"
    if vol <= 3917:
        return "22"
    if vol <= 4133:
        return "23"
    if vol <= 4349:
        return "24"
    return "25"


def _is_marketplace_or_yandex(url: str) -> bool:
    if is_ru_marketplace(url):
        return True
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower().rstrip(".")
    if host in ("yandex.ru", "www.yandex.ru", "ya.ru"):
        path = (parsed.path or "").lower()
        return any(seg in path for seg in ("/products", "/goods", "/search", "/review"))
    return False


async def _fetch_wildberries_cdn(url: str) -> str:
    """Fetch public Wildberries product card.json + customer feedbacks without bot walls."""
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower().rstrip(".")
    if not (host in ("wildberries.ru", "wb.ru") or host.endswith((".wildberries.ru", ".wb.ru"))):
        return ""
    match = re.search(r"/catalog/(\d+)/", parsed.path)
    if not match:
        return ""
    nm_str = match.group(1)
    try:
        nm = int(nm_str)
    except ValueError:
        return ""
    vol = nm // 100000
    part = nm // 1000
    primary_num = int(_wb_basket_num(vol))
    candidates = [primary_num]
    if primary_num > 1:
        candidates.append(primary_num - 1)
    if primary_num < 30:
        candidates.append(primary_num + 1)

    card = None
    basket_used = ""
    try:
        async with aiohttp.ClientSession(headers=HEADERS, timeout=aiohttp.ClientTimeout(total=6)) as session:
            for num in candidates:
                b = f"{num:02d}"
                card_url = f"https://basket-{b}.wbbasket.ru/vol{vol}/part{part}/{nm}/info/ru/card.json"
                try:
                    async with session.get(card_url, ssl=False) as resp:
                        if resp.status == 200:
                            data = await resp.json(content_type=None)
                            if isinstance(data, dict) and (data.get("imt_name") or data.get("description") or data.get("options")):
                                card = data
                                basket_used = b
                                break
                except Exception:
                    continue
            if not card:
                return ""

            lines = []
            name = str(card.get("imt_name") or "").strip()
            if name:
                lines.append(f"Название: {name}")
            selling = card.get("selling") if isinstance(card.get("selling"), dict) else {}
            brand = str(selling.get("brand_name") or card.get("brand_name") or "").strip()
            if brand:
                lines.append(f"Бренд: {brand}")
            if basket_used:
                photo = f"https://basket-{basket_used}.wbbasket.ru/vol{vol}/part{part}/{nm}/images/big/1.webp"
                lines.append(f"Фото: {photo}")
            desc = str(card.get("description") or "").strip()
            if desc:
                lines.append(f"\nОписание:\n{desc[:4000]}")
            options = card.get("options") if isinstance(card.get("options"), list) else []
            spec_lines = []
            for opt in options[:25]:
                if isinstance(opt, dict):
                    k = str(opt.get("name") or "").strip()
                    v = str(opt.get("value") or "").strip()
                    if k and v:
                        spec_lines.append(f"- {k}: {v}")
            if spec_lines:
                lines.append("\nХарактеристики:\n" + "\n".join(spec_lines))

            imt_id = card.get("imt_id")
            if imt_id:
                fb_url = f"https://feedbacks2.wb.ru/feedbacks/v1/{imt_id}"
                try:
                    async with session.get(fb_url, ssl=False) as fb_resp:
                        if fb_resp.status == 200:
                            fb_data = await fb_resp.json(content_type=None)
                            if isinstance(fb_data, dict):
                                rating = str(fb_data.get("valuation") or "").strip()
                                count = fb_data.get("feedbackCount")
                                if rating or count:
                                    lines.append(f"\nРейтинг и отзывы: {rating or '—'} ({count or 0} шт.)")
                                reviews = fb_data.get("feedbacks") or []
                                rev_lines = []
                                for rev in reviews:
                                    if not isinstance(rev, dict):
                                        continue
                                    stars = rev.get("productValuation")
                                    pros = str(rev.get("pros") or "").strip()
                                    cons = str(rev.get("cons") or "").strip()
                                    body = str(rev.get("text") or "").strip()
                                    if not (pros or cons or body):
                                        continue
                                    parts_r = []
                                    if stars:
                                        parts_r.append(f"[{stars}/5]")
                                    if pros:
                                        parts_r.append(f"Плюсы: {pros[:220]}")
                                    if cons:
                                        parts_r.append(f"Минусы: {cons[:220]}")
                                    if body:
                                        parts_r.append(body[:300])
                                    rev_lines.append("- " + " | ".join(parts_r))
                                    if len(rev_lines) >= 8:
                                        break
                                if rev_lines:
                                    lines.append(f"\nТЕКСТЫ ОТЗЫВОВ ({len(rev_lines)}):\n" + "\n".join(rev_lines))
                except Exception:
                    pass
            return "\n".join(lines).strip()
    except Exception:
        return ""


async def _fetch_url_content_transport(url: str, *, use_kimi_fallback: bool = True) -> Tuple[str, str]:
    """Read marketplace pages at home when connected, then use existing fallbacks."""
    from app.services.article_access import doi_from_url, recover_article

    if doi := doi_from_url(url):
        resolved, content = await fetch_component_document(url)
        if content.startswith('PDF — извлечённый текст'):
            return resolved, content
        if content and '/doi/full/' in urlparse(resolved).path.casefold():
            return resolved, content
        recovered, note = await recover_article(doi, resolved, fetch_component_document)
        if recovered:
            return recovered
        snippets = '' if content else await _recover_from_search(url)
        gap = '[Ошибка чтения: полный текст статьи не получен. Метаданные и поисковые фрагменты не заменяют PDF.]'
        return url, '\n\n'.join(part for part in (gap, note, snippets or content) if part)
    if is_ru_marketplace(url):
        try:
            from app.services.marketplace_relay import home_relay

            result = await home_relay.fetch(url)
            if result and result.get("status") == "ok":
                text = result.get("text", "").strip()
                if len(text) >= 50 and not _looks_like_bot_wall(text):
                    reviews = 'present' if 'ТЕКСТЫ ОТЗЫВОВ (' in text else 'not_extracted' if 'Тексты отзывов не извлечены:' in text else 'none' if 'На странице прямо указано отсутствие отзывов:' in text else 'unknown'
                    reader_audit.info('marketplace_read host=%s path=%s reader=home status=ok chars=%s review_texts=%s', urlparse(url).hostname, urlparse(url).path, len(text), reviews)
                    resolved = result.get('url') or url
                    return resolved, _mark_listing_page(resolved, text[:MAX_CONTENT_PER_URL])
            reader_audit.info('marketplace_read host=%s path=%s reader=home status=%s fallback=server', urlparse(url).hostname, urlparse(url).path, (result or {}).get('status', 'unavailable'))
        except Exception as exc:
            logger.info("Home reader unavailable (%s), using server fallback", type(exc).__name__)
    fetched_url, text = await _fetch_url_content_local(url)
    if _is_marketplace_or_yandex(url) and (
        _is_fetch_failure(text)
        or text.lstrip().startswith("[Сайт ")
        or _looks_like_bot_wall(text)
    ):
        try:
            from app.services.server_search import read_marketplace_via_openai
            host_l = (urlparse(url).hostname or "").lower().rstrip(".")
            is_wb = host_l in ("wildberries.ru", "wb.ru") or host_l.endswith((".wildberries.ru", ".wb.ru"))
            if is_wb:
                oa_text, wb_text = await asyncio.gather(
                    read_marketplace_via_openai(url),
                    _fetch_wildberries_cdn(url),
                    return_exceptions=True,
                )
                oa_text = oa_text if isinstance(oa_text, str) else ""
                wb_text = wb_text if isinstance(wb_text, str) else ""
            else:
                oa_text = await read_marketplace_via_openai(url)
                wb_text = ""
            combined_parts = []
            if oa_text:
                combined_parts.append(oa_text)
            if wb_text:
                combined_parts.append("=== Публичные данные каталога Wildberries ===\n" + wb_text)
            if combined_parts:
                header = "[Данные карточки маркетплейса получены через OpenAI Web Search (и публичный каталог WB, если применимо). Цену и наличие уточняй в корзине перед покупкой.]"
                merged = header + "\n\n" + "\n\n".join(combined_parts)
                return fetched_url or url, _mark_listing_page(fetched_url or url, merged[:MAX_CONTENT_PER_URL])
        except Exception as exc:
            logger.info("OpenAI marketplace read failed for %s (%s)", url, type(exc).__name__)
    from app.services.server_search import use_server_search
    if use_kimi_fallback and not use_server_search() and _is_fetch_failure(text):
        recovered = await _recover_with_kimi_fetch(url)
        if recovered:
            return fetched_url or url, recovered
    return fetched_url, _mark_listing_page(fetched_url or url, text)


async def process_urls_in_text(text: str) -> str:
    """
    Находит все URL в тексте, скачивает их содержимое
    и возвращает обогащённый текст, где после каждой ссылки 
    вставлено содержимое страницы.
    
    Если ссылок нет, возвращает исходный текст без изменений.
    """
    urls = find_urls(text)
    
    if not urls:
        return text
    
    # Скачиваем все URL параллельно
    tasks = [fetch_url_content(url) for url in urls]
    results = await asyncio.gather(*tasks)
    
    # Формируем обогащённый текст
    enriched = text
    
    for url, content in results:
        # Вставляем содержимое ссылки после самой ссылки в оригинальном тексте
        replacement = f"{url}\n\n--- Содержимое ссылки {url} ---\n{content}\n--- Конец содержимого ---\n"
        enriched = enriched.replace(url, replacement, 1)
    
    return enriched


async def walled_links_context(text: str) -> str:
    """Pages from sites that refuse our server, read ahead of the model call.

    Ordinary links are left to the model's own tools. These ones always fail there, and the
    model then blames the connection, so what the search index knows about them is handed over."""
    urls = [u for u in find_urls(text or "") if is_bot_walled_host(u)][:3]
    if not urls:
        return ""
    results = await asyncio.gather(*(fetch_url_content(u) for u in urls))
    parts = [f"Ссылка: {fetched_url or u}\n{content}" for u, (fetched_url, content) in zip(urls, results)]
    return (
        "Человек прислал ссылки на сайты, закрытые от серверных запросов. Сервер уже попытался их прочитать; "
        "результат ниже. Опирайся на него и честно скажи, чего не хватает.\n\n" + "\n\n---\n\n".join(parts)
    )[:14_000]
