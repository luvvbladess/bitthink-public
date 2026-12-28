"""Bounded server-side metasearch. No paid API, account, browser or page crawl.

Public result pages can rate-limit us. Hybrid mode can use a bounded hosted
fallback. Search snippets are not page evidence.
"""
from app.services.search_budget import current_search_budget, limited_search, LIMIT_NOTE
from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from itertools import zip_longest
import asyncio
import ipaddress
import os
import re
import time
from urllib.parse import unquote, urlsplit, urlunsplit, parse_qs, parse_qsl, urlencode
from xml.etree import ElementTree as ET

from app.services.search_focus import rank_results, refinements
import aiohttp
from bs4 import BeautifulSoup

MAX_QUERY = 500
MAX_BYTES = 1500000
TTL = 600
MAX_CACHE = 512
HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.7',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
}


from contextvars import ContextVar

orchestrator_search = ContextVar("orchestrator_server_search", default=False)


def use_server_search() -> bool:
    """Наш метапоиск — единственный веб-поиск. Платный поиск Kimi и OpenAI не используется."""
    return True


def safe_result_url(value: str) -> str:
    if value.startswith('//'):
        value = 'https:' + value
    try:
        parsed = urlsplit(value)
        host = (parsed.hostname or '').lower()
        if host == 'duckduckgo.com' or host.endswith('.duckduckgo.com'):
            target = parse_qs(parsed.query).get('uddg', [''])[0]
            if not target:
                return ''
            return safe_result_url(target)
        if parsed.path.rstrip('/') in {'/search', '/search/touch'} and (
            host.removeprefix('www.') in {'bing.com', 'yandex.ru', 'yandex.com'}
            or re.fullmatch(r'(?:www\.)?google\.(?:com|[a-z]{2}|co\.[a-z]{2})', host)
        ):
            return ''
        if parsed.scheme not in {'http', 'https'} or not host or parsed.username or parsed.password:
            return ''
        if host == 'localhost' or host.endswith(('.localhost', '.local')) or '.' not in host:
            return ''
        try:
            if not ipaddress.ip_address(host).is_global:
                return ''
        except ValueError:
            pass
        from app.services.run_protocol import public_url
        return public_url(urlunsplit((parsed.scheme, parsed.netloc, parsed.path, parsed.query, '')))
    except ValueError:
        return ''


def parse_ddg(body: str) -> list[dict]:
    soup = BeautifulSoup(body, 'html.parser')
    rows = []
    for result in soup.select('.result'):
        anchor = result.select_one('a.result__a')
        if not anchor or 'result--ad' in result.get('class', []):
            continue
        url = safe_result_url(anchor.get('href', ''))
        if not url:
            continue
        snippet = result.select_one('.result__snippet')
        rows.append({'title': anchor.get_text(' ', strip=True)[:240], 'url': url,
                     'snippet': snippet.get_text(' ', strip=True)[:1000] if snippet else '', 'provider': 'duckduckgo'})
    return rows[:20]


def parse_yahoo(body: str) -> list[dict]:
    soup = BeautifulSoup(body, 'html.parser')
    rows = []
    seen = set()
    for result in soup.select('div.algo, div.dd.algo'):
        anchor = result.select_one('h3 a, a')
        if not anchor:
            continue
        href = anchor.get('href', '')
        m = re.search(r'/RU=([^/]+)/', href)
        raw_url = unquote(m.group(1)) if m else href
        url = safe_result_url(raw_url)
        if not url or url in seen or 'yahoo.com' in (urlsplit(url).hostname or ''):
            continue
        seen.add(url)
        h3 = result.select_one('h3')
        # Remove Yahoo breadcrumb span inside h3 if present
        title_node = h3 if h3 else anchor
        title = title_node.get_text(' ', strip=True)[:240]
        snippet_el = result.select_one('.compText p, .compText')
        snippet = snippet_el.get_text(' ', strip=True)[:1000] if snippet_el else ''
        if title:
            rows.append({'title': title, 'url': url, 'snippet': snippet, 'provider': 'yahoo'})
    return rows[:20]


def parse_bing(body: str) -> list[dict]:
    try:
        root = ET.fromstring(body)
    except ET.ParseError:
        return []
    rows = []
    for result in root.findall('./channel/item'):
        url = safe_result_url(result.findtext('link') or '')
        if url:
            rows.append({'title': (result.findtext('title') or '')[:240], 'url': url,
                         'snippet': BeautifulSoup(result.findtext('description') or '', 'html.parser').get_text(' ', strip=True)[:1000],
                         'provider': 'bing'})
    return rows[:20]


@dataclass
class SearchState:
    loop: asyncio.AbstractEventLoop
    semaphore: asyncio.Semaphore = field(default_factory=lambda: asyncio.Semaphore(3))
    cache: OrderedDict = field(default_factory=OrderedDict)
    pending: dict = field(default_factory=dict)
    cooldown_until: dict[str, float] = field(default_factory=dict)


PROVIDER_COOLDOWN_SECONDS = 180.0
_COOLDOWN_PROVIDERS = frozenset({'duckduckgo', 'yahoo'})


def _in_cooldown(provider: str) -> bool:
    if provider not in _COOLDOWN_PROVIDERS:
        return False
    return time.monotonic() < state().cooldown_until.get(provider, 0.0)


def _mark_cooldown(provider: str, seconds: float = PROVIDER_COOLDOWN_SECONDS) -> None:
    if provider in _COOLDOWN_PROVIDERS:
        state().cooldown_until[provider] = time.monotonic() + seconds


def _strong_hit_count(rows: list[dict]) -> int:
    count = 0
    for row in rows:
        url = row.get('url') or ''
        path = (urlsplit(url).path or '').strip('/')
        snippet = (row.get('snippet') or '').strip()
        if path and len(snippet) >= 50:
            count += 1
    return count


_state: SearchState | None = None


def state() -> SearchState:
    global _state
    loop = asyncio.get_running_loop()
    if _state is None or _state.loop is not loop:
        _state = SearchState(loop)
    return _state


async def _fetch_with_proxy(provider: str, query: str, proxy_url: str | None, req_timeout: float) -> tuple[list[dict], str]:
    if not proxy_url and _in_cooldown(provider):
        return [], 'limited'
    has_cyrillic = bool(re.search(r'[а-яё]', query, re.I))
    if provider == 'duckduckgo':
        url = 'https://html.duckduckgo.com/html/'
        params = {'q': query, 'kl': 'ru-ru'} if has_cyrillic else {'q': query}
    elif provider == 'yahoo':
        url = 'https://ru.search.yahoo.com/search'
        params = {'p': query}
    else:
        url = 'https://www.bing.com/search'
        params = {'q': query, 'format': 'rss', 'setlang': 'ru-RU' if has_cyrillic else 'en-US'}
    attempts = 2 if provider == 'yahoo' else 1
    last_status = 'unavailable'
    for attempt in range(attempts):
        try:
            async with state().semaphore:
                async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=req_timeout)) as session:
                    async with session.get(url, params=params, headers=HEADERS, allow_redirects=False, proxy=proxy_url) as response:
                        if response.status != 200:
                            last_status = 'limited' if response.status in {202, 307, 403, 429} else 'unavailable'
                            if provider == 'yahoo' and response.status >= 500 and attempt == 0:
                                await asyncio.sleep(0.35)
                                continue
                            if not proxy_url and last_status in {'limited', 'unavailable'}:
                                _mark_cooldown(provider)
                            return [], last_status
                        data = await response.content.read(MAX_BYTES + 1)
                        if len(data) > MAX_BYTES:
                            return [], 'unavailable'
                        body = data.decode('utf-8', errors='replace')
            rows = (
                parse_ddg(body) if provider == 'duckduckgo'
                else parse_yahoo(body) if provider == 'yahoo'
                else parse_bing(body)
            )
            return rows, 'ok' if rows else 'empty'
        except (aiohttp.ClientError, asyncio.TimeoutError):
            last_status = 'unavailable'
            if provider == 'yahoo' and attempt == 0:
                await asyncio.sleep(0.35)
                continue
    if not proxy_url and last_status in {'limited', 'unavailable'}:
        _mark_cooldown(provider)
    return [], last_status


async def _fetch(provider: str, query: str) -> tuple[list[dict], str]:
    return await _fetch_with_proxy(provider, query, None, 6.5)


def _resolve_openai_api_key() -> str:
    try:
        from config import OPENAI_API_KEY
        if OPENAI_API_KEY:
            return str(OPENAI_API_KEY)
    except Exception:
        pass
    env_key = os.getenv('OPENAI_API_KEY') or ''
    if env_key:
        return env_key
    try:
        from app.config import get_settings
        return str(get_settings().OPENAI_API_KEY or '')
    except Exception:
        return ''


_TRACKING_PARAMS = frozenset({'fbclid', 'gclid', 'yclid', 'ref', 'mc_cid', 'mc_eid'})


def _canonical_url_key(url: str) -> str:
    try:
        parts = urlsplit(url)
        host = (parts.hostname or '').lower().removeprefix('www.')
        path = parts.path.rstrip('/') or '/'
        kept = [
            (k, v) for k, v in parse_qsl(parts.query, keep_blank_values=False)
            if not k.lower().startswith('utm_') and k.lower() not in _TRACKING_PARAMS
        ]
        query = urlencode(sorted(kept))
        return urlunsplit((parts.scheme.lower(), host, path, query, ''))
    except ValueError:
        return url


def _openai_fallback_enabled() -> bool:
    if not _resolve_openai_api_key():
        return False
    return os.getenv('OPENAI_SEARCH_FALLBACK', '').strip().lower() in {'1', 'true', 'yes', 'on'}


_RU_LOCATION_RE = re.compile(
    r'[а-яё]|ozon|wildberries|\bwb\.ru\b|yandex|яндекс|aliexpress\.ru|avito|dns-shop|citilink|megamarket|sbermegamarket|mvideo|eldorado',
    re.I,
)


def _wants_ru_location(text: str) -> bool:
    return bool(_RU_LOCATION_RE.search(text or ''))


def _clean_openai_text(text: str) -> str:
    if not text:
        return ''
    text = re.sub(r"\ue200[^\ue201]*\ue201", "", text)
    text = re.sub(r"\[[a-z]+:\s*[^\]]*\]", "", text)
    text = re.sub(r"(?:Crawled|Published|Content type|Source|Total chunks):\s*[^;]*;\s*", "", text, flags=re.IGNORECASE)
    return " ".join(text.split())


async def _search_openai_fallback(query: str, sites: list[str]) -> tuple[list[dict], str]:
    """Low-cost, high-quality OpenAI Responses API web_search (gpt-6-luna, reasoning=low)."""
    api_key = _resolve_openai_api_key()
    if not api_key:
        return [], 'unavailable'

    try:
        from openai import AsyncOpenAI, BadRequestError
        from app.billing.call_budget import model_call
    except Exception:
        return [], 'unavailable'

    client = AsyncOpenAI(api_key=api_key)
    site_hint = f" (приоритет сайтов: {', '.join(sites)})" if sites else ""
    prompt = (
        f"Найди актуальные источники по запросу: {query}{site_hint}. "
        "Верни только 1-2 коротких предложения с ключевыми фактами и цифрами."
    )
    use_ru = _wants_ru_location(f"{query} {' '.join(sites)}")
    if use_ru:
        ru_loc = {"type": "approximate", "country": "RU"}
        configs = (
            ([{"type": "web_search", "search_context_size": "medium", "user_location": ru_loc}], True),
            ([{"type": "web_search", "search_context_size": "medium", "user_location": ru_loc}], False),
            ([{"type": "web_search", "search_context_size": "medium"}], False),
            ([{"type": "web_search", "search_context_size": "low"}], False),
            ([{"type": "web_search"}], False),
        )
    else:
        configs = (
            ([{"type": "web_search", "search_context_size": "medium"}], True),
            ([{"type": "web_search", "search_context_size": "medium"}], False),
            ([{"type": "web_search", "search_context_size": "low"}], False),
            ([{"type": "web_search"}], False),
        )
    resp = None
    transient_retried = False
    idx = 0
    while idx < len(configs):
        tools, use_reasoning = configs[idx]
        payload = {
            "model": "gpt-6-luna",
            "input": prompt,
            "tools": tools,
            "tool_choice": "required",
            "include": ["web_search_call.results", "web_search_call.action.sources"],
            "max_output_tokens": 220,
            "max_tool_calls": 1,
        }
        if use_reasoning:
            payload["reasoning"] = {"effort": "low"}
        try:
            resp = await asyncio.wait_for(
                model_call(
                    client,
                    payload,
                    model="gpt-6-luna",
                    responses=True,
                    timeout=25,
                    input_token_ceiling=1_050_000,
                ),
                timeout=28,
            )
            break
        except BadRequestError:
            idx += 1
            continue
        except Exception:
            if not transient_retried:
                transient_retried = True
                await asyncio.sleep(0.4)
                continue
            return [], 'unavailable'

    if resp is None:
        return [], 'unavailable'

    def _clean(text: str) -> str:
        if not text:
            return ''
        text = re.sub(r"\ue200[^\ue201]*\ue201", "", text)
        text = re.sub(r"\[[a-z]+:\s*[^\]]*\]", "", text)
        text = re.sub(r"(?:Crawled|Published|Content type|Source|Total chunks):\s*[^;]*;\s*", "", text, flags=re.IGNORECASE)
        return " ".join(text.split())[:1000]

    output_summary = _clean(getattr(resp, "output_text", "") or "")[:400]
    rows: list[dict] = []
    seen: set[str] = set()

    def _add(raw):
        if isinstance(raw, dict):
            title = raw.get("title") or ""
            raw_url = raw.get("url") or ""
            snippet = raw.get("content") or raw.get("snippet") or ""
        else:
            title = getattr(raw, "title", None) or ""
            raw_url = getattr(raw, "url", None) or ""
            snippet = getattr(raw, "content", None) or getattr(raw, "snippet", None) or ""
        url = safe_result_url(str(raw_url))
        if not url:
            return
        canon = _canonical_url_key(url)
        if canon in seen:
            return
        seen.add(canon)
        clean_snip = _clean(str(snippet))
        if not clean_snip and output_summary:
            clean_snip = output_summary
        rows.append({
            "title": str(title).strip()[:240] or (urlsplit(url).hostname or url)[:120],
            "url": url,
            "snippet": clean_snip,
            "provider": "openai_web",
        })

    for item in (getattr(resp, "output", None) or []):
        item_type = getattr(item, "type", None)
        if item_type == "web_search_call":
            for result in (getattr(item, "results", None) or []):
                _add(result)
            action = getattr(item, "action", None)
            for source in (getattr(action, "sources", None) or []):
                _add(source)
        elif item_type == "message":
            for content in (getattr(item, "content", None) or []):
                for annotation in (getattr(content, "annotations", None) or []):
                    if getattr(annotation, "type", None) == "url_citation":
                        _add(annotation)

    return rows[:20], 'ok' if rows else 'empty'


async def read_marketplace_via_openai(url: str, *, query: str = '') -> str:
    """Read a RU marketplace product page (price, specs, description, reviews) via OpenAI web_search."""
    if not _openai_fallback_enabled():
        return ''
    api_key = _resolve_openai_api_key()
    if not api_key:
        return ''
    canon_key = ('mp_read', _canonical_url_key(url))
    try:
        current = state()
        cached = current.cache.get(canon_key)
        if cached and time.monotonic() - cached[0] < TTL:
            current.cache.move_to_end(canon_key)
            return str(cached[1])
    except RuntimeError:
        current = None

    try:
        from openai import AsyncOpenAI, BadRequestError
        from app.billing.call_budget import model_call
    except Exception:
        return ''

    client = AsyncOpenAI(api_key=api_key)
    focus = f" Особое внимание: {query[:200]}." if query else ""
    prompt = (
        f"Найди точную страницу товара {url} (а также её отзывы, если они на отдельной вкладке или в карточке) "
        "и подробно выпиши на русском языке, строго опираясь только на факты из найденных источников (ничего не выдумывай):\n"
        "1) Точное название и бренд/продавец;\n"
        "2) Цена в рублях (с картой Ozon/WB/Яндекс Пэй, без карты, старая цена, пошлина и наличие — если указаны);\n"
        "3) Подробное описание и ключевые характеристики;\n"
        "4) Рейтинг, количество отзывов и выжимка реальных отзывов покупателей (главные плюсы и минусы);\n"
        "5) Прямая HTTPS-ссылка на фото товара, если она явно есть в источнике."
        + focus
    )
    ru_loc = {"type": "approximate", "country": "RU"}
    configs = (
        ([{"type": "web_search", "search_context_size": "high", "user_location": ru_loc}], True),
        ([{"type": "web_search", "search_context_size": "high", "user_location": ru_loc}], False),
        ([{"type": "web_search", "search_context_size": "high"}], False),
        ([{"type": "web_search", "search_context_size": "medium"}], False),
    )
    resp = None
    transient_retried = False
    idx = 0
    while idx < len(configs):
        tools, use_reasoning = configs[idx]
        payload = {
            "model": "gpt-6-luna",
            "input": prompt,
            "tools": tools,
            "tool_choice": "required",
            "max_output_tokens": 900,
            "max_tool_calls": 2,
        }
        if use_reasoning:
            payload["reasoning"] = {"effort": "low"}
        try:
            resp = await asyncio.wait_for(
                model_call(
                    client,
                    payload,
                    model="gpt-6-luna",
                    responses=True,
                    timeout=28,
                    input_token_ceiling=1_050_000,
                ),
                timeout=31,
            )
            break
        except BadRequestError:
            idx += 1
            continue
        except Exception:
            if not transient_retried:
                transient_retried = True
                await asyncio.sleep(0.4)
                continue
            return ''

    if resp is None:
        return ''
    raw_out = getattr(resp, "output_text", "") or ""
    # Preserve line breaks while removing OpenAI citation control tokens and boilerplate metadata.
    raw_out = re.sub(r"\ue200[^\ue201]*\ue201", "", raw_out)
    raw_out = re.sub(r"\[[a-z]+:\s*[^\]]*\]", "", raw_out)
    raw_out = re.sub(r"(?:Crawled|Published|Content type|Source|Total chunks):\s*[^;\n]*;\s*", "", raw_out, flags=re.IGNORECASE)
    text = raw_out.strip()
    if len(text) >= 120 and current is not None:
        current.cache[canon_key] = (time.monotonic(), text)
        current.cache.move_to_end(canon_key)
        while len(current.cache) > MAX_CACHE:
            current.cache.popitem(last=False)
    return text if len(text) >= 120 else ''


async def _fetch_bing_proxy(query: str) -> tuple[list[dict], str]:
    try:
        from config import RU_PROXY_URL
        proxy_url = RU_PROXY_URL or None
    except Exception:
        proxy_url = None
    if not proxy_url:
        return [], 'unavailable'
    return await _fetch_with_proxy('bing', query, proxy_url, 5.0)


@limited_search(lambda: {'results': [], 'status': 'budget_exhausted', 'note': LIMIT_NOTE, 'paid_api_used': False})
async def _search(query: str, sites: list[str]) -> dict:
    # Spend the two available lookups on one source per identifier when
    # comparing parts. Rank the combined evidence against the original request.
    budget = current_search_budget.get()
    parts = refinements(query, [], query)
    lookup = parts[0] if len(parts) == 2 and (not budget or budget.search_left) else query
    qualified = lookup + (' (' + ' OR '.join('site:' + site for site in sites) + ')' if sites else '')
    if _openai_fallback_enabled():
        oa_rows, oa_status = await _search_openai_fallback(qualified, sites)
        useful: list[dict] = []
        if oa_rows:
            if sites:
                ranked_oa = rank_results(oa_rows, query, sites)
                if ranked_oa:
                    useful = ranked_oa
                else:
                    useful = [
                        row for row in oa_rows
                        if any(
                            (urlsplit(row.get('url') or '').hostname or '').lower().removeprefix('www.') == site
                            or (urlsplit(row.get('url') or '').hostname or '').lower().endswith('.' + site)
                            for site in sites
                        )
                    ]
            else:
                ranked_oa = rank_results(oa_rows, query, sites)
                useful = ranked_oa if len(ranked_oa) >= min(3, len(oa_rows)) else oa_rows
        retrieved_at = datetime.now(timezone.utc).isoformat()
        return {
            'results': [{**row, 'evidence_state': 'retrieved', 'read_at': retrieved_at} for row in useful[:20]],
            'status': 'ok' if useful else ('unavailable' if oa_status == 'unavailable' else 'empty'),
            'engines': {'openai': oa_status},
            'retrieved_at': retrieved_at,
            'paid_api_used': True,
        }
    statuses = {}
    tasks = {}
    received = {}
    useful = []
    try:
        async with asyncio.timeout(10.5):
            tasks = {asyncio.create_task(_fetch(provider, qualified)): provider
                     for provider in ('duckduckgo', 'bing')}
            pending = set(tasks)
            while pending:
                done, pending = await asyncio.wait(
                    pending, timeout=0.65 if len(useful) >= 3 else None,
                    return_when=asyncio.FIRST_COMPLETED,
                )
                if not done:
                    break
                for task in done:
                    provider = tasks[task]
                    received[provider], statuses[provider] = task.result()
                # Interleave provider ranks before relevance scoring so ties do
                # not always favor the provider that answered first.
                rows = [row for pair in zip_longest(received.get('duckduckgo', []),
                                                    received.get('bing', []))
                        for row in pair if row is not None]
                useful = rank_results(rows, query, sites)
    except asyncio.TimeoutError:
        statuses['deadline'] = 'timeout'
    finally:
        for task, provider in tasks.items():
            if not task.done():
                statuses[provider] = 'cancelled_after_results' if useful else 'timeout'
                task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
    # Free Yahoo fallback when DDG is rate-limited or Bing returns irrelevant/insufficient hits
    if len(useful) < 3 and any(v in {'unavailable', 'limited', 'timeout', 'empty'} for v in statuses.values()) or not useful:
        yahoo_rows, yahoo_status = await _fetch_with_proxy('yahoo', qualified, None, 7.0)
        statuses['yahoo'] = yahoo_status
        if yahoo_rows:
            merged_rows = [row for triplet in zip_longest(received.get('duckduckgo', []),
                                                          yahoo_rows,
                                                          received.get('bing', []))
                           for row in triplet if row is not None]
            useful = rank_results(merged_rows, query, sites)
    # One bounded Bing RSS retry via RU proxy if primary metasearch was blocked/unavailable
    if not useful and any(v in {'unavailable', 'limited', 'timeout'} for v in statuses.values()):
        proxy_rows, proxy_status = await _fetch_bing_proxy(qualified)
        statuses['bing_proxy'] = proxy_status
        if proxy_rows:
            useful = rank_results(proxy_rows, query, sites)
    paid_api_used = False
    # Cheap single-call OpenAI web_search fallback (gated by OPENAI_SEARCH_FALLBACK=1)
    free_degraded = (
        statuses.get('duckduckgo') in {'limited', 'unavailable', 'timeout'}
        and statuses.get('yahoo') in {None, 'limited', 'unavailable', 'timeout', 'empty'}
    )
    needs_openai_fallback = (
        len(useful) < 3
        or (free_degraded and _strong_hit_count(useful) < 3)
    )
    if needs_openai_fallback and _openai_fallback_enabled():
        paid_api_used = True
        oa_rows, oa_status = await _search_openai_fallback(qualified, sites)
        statuses['openai'] = oa_status
        if oa_rows:
            ranked_oa = rank_results(oa_rows, query, sites)
            # OpenAI already ranked these for the exact query; keep validated rows if rank_results is too strict on localized titles
            oa_best = ranked_oa if len(ranked_oa) >= min(3, len(oa_rows)) else oa_rows
            seen_urls = {row.get('url') for row in oa_best if row.get('url')}
            useful = list(oa_best) + [row for row in useful if row.get('url') not in seen_urls]
    retrieved_at = datetime.now(timezone.utc).isoformat()
    return {'results': [{**row, 'evidence_state': 'retrieved', 'read_at': retrieved_at} for row in useful[:20]],
            'status': 'ok' if useful else 'unavailable' if any(v in {'unavailable', 'limited', 'timeout'} for v in statuses.values()) else 'empty',
            'engines': statuses, 'retrieved_at': retrieved_at, 'paid_api_used': paid_api_used}


def relaxed_query(query: str) -> str:
    """One discovery fallback, never a relaxation of the user's factual criteria."""
    if any(char in query for char in ('"', '«', '»')):
        return query  # preserve quoted literals
    text=re.sub(r'\b(?:в\s+)?(?:текущ\w*|последн\w*|нов\w*)\s+патч\w*\b|'
                r'\b(?:current|latest|new)\s+patch\b|\b(?:сейчас|сегодня|актуальн\w*|currently|latest)\b', ' ',query,flags=re.I)
    text=re.sub(r'(?<![\w-])20\d{2}(?![\w-])(?:\s+год\w*)?', ' ',text,flags=re.I)
    text=' '.join(text.split()).strip(' ,;')
    return text if len(text)>=8 and len(text.split())>=2 else query


async def _search_with_recovery(query, sites):
    result = await _search(query, sites)
    if result.get('paid_api_used') and result.get('results'):
        return result
    if result.get('status') != 'empty' and not any(
        status in {'ok','empty'} for status in result.get('engines',{}).values()
    ):
        return result
    initial = result['results']
    alternatives = refinements(query, initial, relaxed_query(query))
    if not alternatives:
        return result
    budget = current_search_budget.get()
    if budget:
        alternatives = alternatives[-budget.search_left:] if budget.search_left else []
    if not alternatives:
        return result
    attempts = await asyncio.gather(*(_search(q, sites) for q in alternatives))
    additional = [row for attempt in attempts for row in attempt['results']]
    if not additional:
        return result
    # The relaxed search has already been ranked without the date constraint.
    merged = additional if not initial and alternatives == [relaxed_query(query)] else rank_results(initial + additional, query, sites)
    if not merged:
        return result
    return {**result, 'results': merged[:20], 'status':'ok', 'query_relaxed': True,
            'discovery_query': ' | '.join(alternatives), 'freshness_verified':False,
            'initial_engines':result.get('engines',{})}


async def _recover_with_provider(result, query, sites, limit, *, recovery):
    budget = current_search_budget.get()
    if ((result['results'] and not recovery) or os.getenv('WEB_SEARCH_BACKEND') != 'hybrid'
            or budget is None or budget.provider_fallback_used):
        return result
    from search_engine import OPENAI_API_KEY, _search_openai_sources
    if not OPENAI_API_KEY:
        return result
    budget.provider_fallback_used = True
    qualified = query + (' (' + ' OR '.join('site:' + site for site in sites) + ')' if sites else '')
    rows = await _search_openai_sources(qualified, limit, attempts=1, timeout=18)
    retrieved_at = datetime.now(timezone.utc).isoformat()
    recovered = []
    for row in rows:
        url = safe_result_url(row['url'])
        host = urlsplit(url).hostname or ''
        if url and (not sites or any(host == site or host.endswith('.' + site) for site in sites)):
            recovered.append({**row, 'url': url, 'provider': 'openai',
                              'evidence_state': 'retrieved', 'read_at': retrieved_at})
    seen = {row['url'] for row in recovered}
    combined = recovered + [row for row in result['results'] if row['url'] not in seen]
    return {**result, 'results': combined[:limit], 'status': 'ok' if combined else result['status'],
            'cached': False,
            'paid_api_used': True}


@limited_search(lambda: {'results': [], 'status': 'budget_exhausted', 'note': LIMIT_NOTE, 'paid_api_used': False})
async def server_search(query: str, *, limit: int = 10, sites: list[str] | None = None, recovery: bool = False) -> dict:
    try:
        limit = max(1, min(20, int(limit)))
    except (ValueError, TypeError):
        limit = 10
    text = ' '.join((query or '').split())
    if not text or len(text) > MAX_QUERY:
        return {'results': [], 'status': 'invalid_query', 'paid_api_used': False}
    domains = []
    for raw in (sites or [])[:5]:
        try:
            value = str(raw).strip().lower().removeprefix('www.').encode('idna').decode('ascii')
        except UnicodeError:
            continue
        if re.fullmatch(r'[a-z0-9][a-z0-9.-]*\.[a-z0-9-]{2,63}', value) and value not in domains:
            domains.append(value)
    if sites and not domains:
        return {'results': [], 'status': 'invalid_sites', 'paid_api_used': False}
    from app.billing.quota import assert_search_allowed
    await assert_search_allowed()
    key = (text.casefold(), tuple(sorted(domains)))
    current = state()
    cached = current.cache.get(key)
    if cached and time.monotonic() - cached[0] < (TTL if cached[1]['results'] else 15):
        result = {**cached[1], 'results': [{**row, 'cached': True} for row in cached[1]['results'][:limit]], 'cached': True}
        result = await _recover_with_provider(result, text, domains, limit, recovery=recovery)
        observe_results(result)
        return result
    task = current.pending.get(key)
    if task is None:
        if len(current.pending) >= 32:
            return {'results': [], 'status': 'busy', 'paid_api_used': False}
        task = asyncio.create_task(_search_with_recovery(text, domains))
        current.pending[key] = task
        task.add_done_callback(lambda _: current.pending.pop(key, None))
    try:
        result = await asyncio.shield(task)
        current.cache[key] = (time.monotonic(), result)
        current.cache.move_to_end(key)
        while len(current.cache) > MAX_CACHE:
            current.cache.popitem(last=False)
        result = {**result, 'results': [{**row, 'cached': False} for row in result['results'][:limit]], 'cached': False}
        result = await _recover_with_provider(result, text, domains, limit, recovery=recovery)
        observe_results(result)
        return result
    finally:
        if task.done():
            current.pending.pop(key, None)


def observe_results(result: dict) -> None:
    from app.services.run_protocol import current_run
    record = current_run.get()
    if record:
        record.observe_search(result.get('results', []), result.get('retrieved_at', ''), cached=result.get('cached', False))
