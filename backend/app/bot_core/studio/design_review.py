"""Brief-led design guidance and conservative review of repeated decorative labels."""
import re

DESIGN_DIRECTION = (
    'Сначала определи, кто будет смотреть результат, ради чего и что важнее всего показать. '
    'Когда стиль свободный, сопоставь несколько разных концепций по композиции, работе с материалом '
    'и характеру взаимодействия. Выбери ту, которая лучше раскрывает именно эту тему. '
    'Смена цвета или шрифта сама по себе не новая концепция. '
    'Прямое пожелание, бренд и образец заказчика приоритетны. При точечной правке сохрани одобренное. '
    'При просьбе сменить дизайн пересмотри саму композицию. '
    'Перед сдачей сравни разделы рядом: у каждого элемента должна быть роль. '
    'Убери повторяющиеся декоративные номера над заголовками, печати, фоновые цифры и рубрики, '
    'если они ничего не объясняют и не запрошены. Не дублируй навигацию в декоре. '
    'Сохрани значимые данные, порядок действий, номера страниц и нужные подписи. '
    'Проверь читаемость, контраст, переносы, выравнивание и отсутствие случайных перекрытий.'
)

SITE_DIRECTION = (
    'Определи главную задачу посетителя. Что он увидит первым и каким действием достигнет цели? '
    'Строй страницу вокруг реальных данных, материалов и функций. Если после замены названия и пары '
    'слов её можно отдать другому бизнесу, переработай композицию и содержание. Не добавляй '
    'продающие блоки, вымышленные отзывы, цифры и призывы ради заполнения места. '
    'Не навязывай стиль, число секций или эффекты. Явные пожелания и приложенный образец важнее.'
)

_LABEL = re.compile(r'^\s*\d{2,3}\s*[/|·—]\s*[^\W\d_][^\n]{1,42}\s*$')
_STUB_COPY_RE = re.compile(r'(?i)\b(?:lorem\s+ipsum|dolor\s+sit\s+amet|todo:|fixme:|coming\s+soon)\b|раздел\s+в\s+разработке|скоро\s+здесь\s+появится|демо[- ]?заглушка')
_REVIEW = ('Повторяется декоративная нумерация над заголовками. Проверь её назначение. '
           'Убери дубли и перераспредели место под содержание. Сохрани навигацию и значимые номера.')


def repeated_labels(brief, *, html='', slides=()):
    """Request one revision, never delete arbitrary markup or change source data."""
    if re.search(r'(?i)нумерац|пронумер|номер\w* (?:глав|раздел|секци|слайд)|по образцу|референс|'
                 r'numbered|numbering|\b01\s*[/|·—]', brief or ''):
        return ''
    if html:
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(html[:500000], 'html.parser')
        for node in soup.select('nav, footer, table, ol, pre, code, [role=navigation]'):
            node.decompose()
        labels = []
        for title in soup.select('h1,h2,h3,h4'):
            tag = title.find_previous_sibling()
            if tag and tag.name in {'p', 'div', 'span', 'small'} and not tag.find(['a', 'button']):
                labels.append(tag.get_text(' ', strip=True))
    else:
        labels = [str(el.get('text', '')) for page in slides for el in page.get('elements', [])
                  if el.get('type') == 'text' and el.get('y', 100) < 30]
    return _REVIEW if len({s for s in labels if _LABEL.fullmatch(s)}) >= 2 else ''


def site_review(brief, markup):
    """Flag concrete HTML issues once. Never modify user content or run page scripts."""
    from bs4 import BeautifulSoup
    from urllib.parse import unquote
    brief = (brief or '').casefold()
    problems = []
    if labels := repeated_labels(brief, html=markup):
        problems.append(labels)
    dom = BeautifulSoup(markup[:500000], 'html.parser')
    if not re.search(r'lorem|заглушк|coming\s+soon|в\s+разработке|todo', brief):
        visible = BeautifulSoup(markup[:500000], 'html.parser')
        for node in visible.select('script, style, noscript'):
            node.decompose()
        if _STUB_COPY_RE.search(visible.get_text(' ', strip=True)):
            problems.append('На странице найден текст-заглушка (Lorem ipsum / TODO / «в разработке»). Замени на реальное осмысленное содержание.')
    if not re.search(r'внешн\w*\s+(?:url|ссылк|картинк|изображен)|cdn', brief):
        has_ext_img = any(
            re.match(r'^https?://', (img.get('src') or '').strip(), re.I)
            for img in dom.select('img[src]')
        )
        if has_ext_img:
            problems.append('Обнаружены внешние ссылки в <img src>: скачай изображения в локальную папку assets/ или замени на SVG, чтобы архив работал офлайн без битых картинок.')
    if not dom.find('script') and len(markup) <= 500000:
        ids = {tag.get('id') for tag in dom.select('[id]')}
        ids.update(tag.get('name') for tag in dom.select('a[name]'))
        broken = sum(1 for a in dom.select('a[href^="#"]') if unquote(a['href'][1:]) not in ids and a['href'].lower() != '#top' and not a.has_attr('onclick'))
        if broken:
            problems.append(f'Ссылки без цели на странице ({broken}). Привяжи их к реальным разделам или действиям.')
    if re.search(r'каталог|витрин|портфолио|галере|карточ|плитк|по образцу|референс|сетк|grid|catalog|gallery', brief):
        return ' '.join(problems)
    # Detect a page dominated by interchangeable promotional blocks.
    groups = 0
    for section in dom.find_all(['section','main'],limit=80):
        for parent in [section, *section.find_all('div', recursive=False, limit=12)]:
            children = parent.find_all(['article','div','li'], recursive=False, limit=12)
            if len(children) < 3 or len({tuple(c.get('class', [])) for c in children}) != 1:
                continue
            if all(c.find(['h2','h3','h4']) and c.find('p') and not c.find(
                    ['img','video','picture','canvas','input','button','a','table','figure']) for c in children):
                groups += 1
                break
    if groups >= 2:
        problems.append('Несколько секций повторяют одинаковые группы заголовков и абзацев. '
                        'Перестрой их под реальные материалы и действия посетителя. Сохрани явно заданное оформление.')
    return ' '.join(problems)
