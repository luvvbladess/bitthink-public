"""Select complementary source spans without a model call or invented content."""
import math
import re
from urllib.parse import unquote, urlsplit

_STOP = {'the', 'and', 'for', 'with', 'from', 'this', 'that', 'what', 'when',
         'documentation', 'docs', 'python', 'asyncio', 'документация', 'сравни',
         'объясни', 'почему', 'когда', 'какой', 'какая', 'между', 'разница', 'сколько', 'отличается', 'добраться', 'доехать'}


def page_excerpt(text, query='', url='', budget=8000):
    """Preserve offsets; repeated boilerplate cannot outweigh coverage."""
    text = text or ''
    if text.startswith('PDF — извлечённый текст'):
        # Resolve an explicit page before ranking windows. Never substitute a
        # nearby page silently when a scan was skipped or extraction was capped.
        requested = re.search(r'(?i)\b(?:страниц[аеуы]?|стр\.?|page)\s*№?\s*(\d{1,5})\b(?!\s*[-–—,]\s*\d)', query or '')
        anchor_page = re.fullmatch(r'page=(\d{1,5})', urlsplit(url).fragment)
        if requested or anchor_page:
            number = int((requested or anchor_page).group(1))
            page = re.search(rf'(?ms)^Страница {number}:\n(.*?)(?=^Страница \d+:\n|\Z)', text)
            if not page:
                return f'[Ошибка чтения PDF: страница {number} отсутствует в извлечённом тексте. Проверь номер, скан или ограничение объёма.]'[:budget]
            label = f'Страница {number}:\n'
            return label[:budget] + page_excerpt(page.group(1).strip(), query, '', max(0,budget-len(label)))
    if len(text) <= budget:
        return text
    if budget < 200:
        return text[:max(0, budget)]
    query = re.sub(r'https?://\S+', ' ', query or '')
    anchor = unquote(urlsplit(url).fragment)
    words = list(dict.fromkeys(re.findall(r'\w+(?:[.-]\w+)*', (query + ' ' + anchor).casefold())))
    terms = [w for w in words if len(w) >= 3 and w not in _STOP][:32]
    concepts = [english for russian, english in (
        (r'метадан|заголов', 'header fields'), (r'обнов|меня', 'update'),
        (r'тел[оа]\b', 'stored response'), (r'просроч', 'stale'),
        (r'приоритет\w*|порядок.{0,30}услов', 'precedence of preconditions'),
        (r'\bпо умолчанию\b', 'default'), (r'\bметод\w*\s+запуск\w*', 'start method'),
    ) if re.search(russian, query, re.I)]
    terms = list(dict.fromkeys(terms + concepts))
    identifiers = [w for w in words if re.fullmatch(r'[a-z]+(?:-[a-z]+)+', w)]
    symbols = list(dict.fromkeys(identifiers + [w.rsplit('.', 1)[-1] for w in terms if '_' in w or '.' in w]))[:8]
    terms = list(dict.fromkeys(terms + [part for word in terms for part in word.split('_')
                                      if len(part) >= 4 and part not in _STOP]))[:64]
    def definition(symbol):
        # HTML API signatures often render as module. / name / arguments on
        # separate lines. A linked mention in navigation is not a definition.
        return r'(?m)^[a-z_][\w.]*\.[ \t]*\n[ \t]*' + re.escape(symbol) + r'[ \t]*\n'
    lower = text.casefold()
    definitions = {symbol: list(re.finditer(definition(symbol), lower))[:40] for symbol in symbols}
    defined = sum(bool(matches) for matches in definitions.values())
    width = min(3200, max(850, (budget - 300) // max(1, min(defined or len(symbols), 8))))
    windows = [(start, min(len(text), start + width)) for start in range(0, len(text), max(600, width - 250))]
    for symbol in symbols:
        for m in definitions[symbol]:
            start = max(0, m.start() - 80)
            windows.append((start, min(len(text), start + width)))
        for m in list(re.finditer(r'(?<!\w)' + re.escape(symbol) + r'(?!\w)', lower))[:160]:
            start = max(0, m.start() - 180)
            windows.append((start, min(len(text), start + width)))
    # Prefer a definition's heading over cross-references that repeat its terms.
    references = list(dict.fromkeys(re.findall(r'(?<!\w)(?:[1-5]\d{2}|\d+(?:\.\d+)+)\b', query + ' ' + anchor)))
    title_topics = [concept for concept in concepts if ' ' in concept]
    sections = {}
    if references or title_topics or identifiers:
        numbered = list(re.finditer(r'(?m)^(\d+(?:\.\d+)+)\.[ \t]*\n([^\n]{2,120})\n', text))
        for index, heading in enumerate(numbered):
            number, title = heading.groups()
            title = title.casefold()
            title = title.strip()
            keys = [key for key in (number, title.partition(' ')[0]) if key in references]
            keys.extend(topic for topic in title_topics if topic in title)
            if keys or title in identifiers:
                start = heading.start()
                end = numbered[index + 1].start() if index + 1 < len(numbered) else len(text)
                bounds = (start, min(max(end, start + 200), start + 2100, len(text)))
                for key in keys:
                    sections.setdefault(key, bounds)
                if title in identifiers:
                    sections[title] = bounds
    priority = list(dict.fromkeys(sections[key] for key in references + identifiers + title_topics if key in sections))[:8]
    windows.extend(priority)
    windows = list(dict.fromkeys(windows))
    bodies = [re.sub(r'https?://[^\s)]+', '', text[a:b]).casefold() for a, b in windows]
    weights = {term: 1 + math.log((len(bodies) + 1) / (1 + sum(term in b for b in bodies))) for term in terms}

    def score(index, focus=None):
        body = bodies[index]
        coverage = sum(weights[t] * min(body.count(t), 2) for t in terms)
        if focus:
            signature = bool(re.search(r'(?<!\w)' + re.escape(focus) + r'\s*\(', body))
            coverage += 30 * signature + 8 * bool(re.search(r'(?<!\w)' + re.escape(focus) + r'(?!\w)', body))
            coverage += 90 * bool(re.search(definition(focus), body))
            if '-' in focus:
                coverage += 30 * bool(re.search(r'(?m)^\s*' + re.escape(focus) + r'\s*$', body))
                coverage += 10 * bool(re.search(r'\b(?:must|should|indicates)\b', body))
        lines = [line.strip() for line in body.splitlines() if line.strip()]
        navigation = sum(len(line) < 45 and not re.search(r'[.!?]|\d', line) for line in lines)
        return coverage - 2 * navigation / max(1, len(lines)), -windows[index][0]

    chosen = [windows.index(bounds) for bounds in priority]
    for symbol in symbols:
        if symbol in sections:
            continue
        if definitions[symbol]:
            # Start at the definition, not a window whose last line happens
            # to mention it. The following conditions must fit in the excerpt.
            start = max(0, definitions[symbol][0].start() - 80)
            chosen.append(windows.index((start, min(len(text), start + width))))
            continue
        candidates = [i for i, body in enumerate(bodies) if symbol in body]
        if candidates:
            chosen.append(max(candidates, key=lambda i: score(i, symbol)))
    if len(concepts) >= 2:
        # Cover the mechanism asked about, not just every mention of its status code.
        grouped = [i for i, body in enumerate(bodies) if all(term in body for term in concepts[:2])]
        if grouped:
            chosen.append(max(grouped, key=lambda i: score(i)))
    ranked = sorted(range(len(windows)), key=score, reverse=True) if terms else list(range(len(windows)))
    spans = []
    used = 0
    for i in list(dict.fromkeys(chosen + ranked)):
        start, end = windows[i]
        if any(max(0, min(end, b) - max(start, a)) > .5 * (end-start) for a, b in spans):
            continue
        room = budget - used - 65
        if room < 200:
            break
        end = min(end, start + room)
        if start and text[start - 1] != '\n':
            boundary = re.search(r'\n|[.!?]\s+', text[start:min(end, start + 220)])
            if boundary:
                start += boundary.end()
        if end < len(text) and text[end:end + 1] != '\n':
            boundary = list(re.finditer(r'\n|[.!?](?=\s)', text[max(start, end - 220):end]))
            if boundary:
                end = max(start, end - 220) + boundary[-1].end()
        if end - start < 200:
            continue
        spans.append((start, end))
        used += end-start + 65
    return '\n\n'.join(f'[Фрагмент {a+1}–{b} из {len(text)}]\n{text[a:b]}' for a,b in sorted(spans))[:budget]
