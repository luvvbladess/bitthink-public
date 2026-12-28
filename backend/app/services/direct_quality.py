"""Shared direct-answer decisions. No model calls, history replay or tool permissions."""
import json
import re


def reasoning_focus(task, *, web=False):
    # Don't classify commands inside quoted material as analysis requests.
    head = re.split(r'```|\n\s*\n', (task or '')[:1800], 1)[0].casefold()
    if re.match(r'^\s*(?:переведи|сократи|перефразируй|translate|rewrite|summarize)\b', head):
        return ''
    if web:
        from app.services.request_intent import classify_request
        intent = classify_request(task)
        if intent.topic == 'story' or intent.task in {'comparison', 'overview'} or re.search(
            r'\b(?:первоисточник\w*|сверь|перепроверь|подтверди|опровергни|cross-check|verify)\b', head
        ):
            return ('Сверь точное название, версию и предмет вопроса с содержанием страниц. '
                    'Проверь спорный факт по первоисточнику. Если первая страница содержит только '
                    'список, открой профиль нужного объекта. При расхождениях укажи, чем различаются источники.')
    if re.search(r'\b(?:контрпример\w*|противореч\w*|докажи|равносильн\w*|counterexample|prove)\b', head):
        return ('Проверь, следует ли вывод из всех условий. Испытай его на граничном случае '
                'и проверь, что контрпример удовлетворяет исходным предпосылкам.')
    compare = re.search(r'\b(?:сравни\w*|сопостав\w*|выбер\w*|выбра\w*|compare|choose)\b', head)
    if compare and re.search(r'\b(?:риск\w*|обосну\w*|выгодн\w*|критери\w*|компромисс\w*|justify|trade-offs?|risks?)\b', head):
        return ('Сравни варианты по одинаковым критериям и условиям пользователя. '
                'Обоснуй выбор и укажи условие, при котором решение изменится, если оно существенно.')
    limits = re.findall(r'\b(?:не (?:больше|меньше|позже|раньше|более|менее)|минимум|максимум|'
                        r'не превышая|как минимум|at least|at most|no more than)\s+\d+', head)
    if len(limits) >= 2 or (limits and re.search(r'\b(?:зависимост\w*|ограничени\w*|уложи\w*|оптим\w*)\b', head)):
        return ('Проверь итог подстановкой в каждое ограничение, включая единицы и сроки. '
                'Если решения нет, покажи конфликт условий и не ослабляй их молча.')
    return ''


def _unique_pairs(pairs):
    if len(dict(pairs)) != len(pairs):
        raise ValueError('duplicate key')
    return dict(pairs)


def _invalid_constant(value):
    raise ValueError(value)


def price_contradiction(task, answer):
    """Retry only direct, conflicting price claims about the same named option."""
    if not re.search(r'(?i)\b(?:дешевле|дороже|выгоднее|сравни|разниц\w*)\b', task):
        return False
    if re.search(r'(?i)\b(?:если|при|раньше|теперь|зато|станет|был[аио]?|будет|бывает|иногда|'
                 r'в зависимости|с уч[её]том|после|до|со скидкой|без скидки|чем|по сравнению)\b', answer):
        return False
    claims = {}
    for match in re.finditer(
            r'(?i)(?:^|[.!?:,;—]\s+|\b(?:итого|значит|то есть|поэтому)\s+)'
            r'(?:(?:вариант|план|тариф|предложение)\s+)?([а-яёa-z0-9])\s+(?:—\s+)?(дешевле|дороже)\b',
            answer.replace('**', '')):
        label, relation = match[1].casefold(), match[2].casefold()
        if claims.setdefault(label, relation) != relation:
            return True
    return False


def format_issue(task, answer, *, checking_retry=False):
    """Only repair unambiguous output requirements on a short, text-only turn."""
    from app.services.answer_format import requested_json
    if not answer or not answer.strip() or len(answer) > 12000 or answer.lstrip().startswith('❌'):
        return 'Нет проверяемого результата' if checking_retry else ''
    if requested_json(task) and re.search(r'(?i)\b(?:только json|only json|json only)\b', task):
        if not re.match(r'\s*(?:\{|\[|```)', answer):
            return 'Нет JSON' if checking_retry else ''
        match = re.fullmatch(r'\s*```(?:json)?\s*([\s\S]*?)\s*```\s*', answer, re.I)
        try:
            json.loads(match[1] if match else answer, object_pairs_hook=_unique_pairs,
                       parse_constant=_invalid_constant)
        except (ValueError, RecursionError):
            return 'Верни только корректный JSON без повторяющихся ключей, комментариев и обрамления.'
        return ''
    if '```' in answer and checking_retry:
        return 'Неожиданный код'
    if re.match(r'(?i)^\s*(?:переведи|процитируй|translate|quote)\b', task) or '```' in answer:
        return ''
    if price_contradiction(task, answer):
        return ('Один вариант назван и дешевле, и дороже. Пересчитай обе суммы за одинаковый период '
                'по исходным данным и согласуй вывод с разницей.')
    # Only explicit top-level lists, never infer a quota from numbers inside examples.
    items = re.match(
        r'(?i)^\s*(?:дай|напиши|приведи|составь|перечисли|ответь|предложи|list|give|write)\s+'
        r'(?:(?:список из|в виде списка из|списком|мне)\s+)?(?:ровно|exactly)\s+'
        r'(\d{1,2})\s+(?:пункт(?:а|ов)?|вариант(?:а|ов)?|идеи|идей|примера|примеров|items?|options?|ideas?)\b',
        task)
    if items and 2 <= int(items[1]) <= 30 and not re.search(r'(?i)\b(?:таблиц\w*|одной строкой|без списка|через запятую)\b', task):
        rows = re.findall(r'(?m)^([ \t]*)(?:[-*+•]|\d{1,3}[.)])[ \t]+\S', answer)
        if rows:
            depth = min(map(len, rows))
            count = sum(len(indent) == depth for indent in rows)
            if count != int(items[1]):
                return f'В списке {count} пунктов верхнего уровня. Верни ровно {items[1]} разных пунктов.'
        elif checking_retry or re.search(r'(?i)\b(?:списком|список|списка|пункт\w*)\b', task):
            return f'Оформи ответ списком из {items[1]} разных пунктов.'
    target = re.match(r'(?i)^\s*(?:ответь|напиши|сформулируй|составь|сократи|write|answer)\b'
                      r'[^:«"\n.!?]{0,90}?\b(?:ровно|exactly)\s+(\d{1,3})\s+(слов(?:а|о)?|words?)\b', task)
    if target and 1 <= int(target[1]) <= 200:
        count = len(re.findall(r"\w+(?:[-’']\w+)*", answer))
        if count != int(target[1]):
            return f'В черновике {count} слов. Требуется ровно {target[1]}. Пересчитай перед выдачей.'
    return ''

def supplied_options(task):
    """Two labelled, quantified alternatives with a given deadline or budget."""
    if not task or len(task) > 1800 or not re.search(r'(?i)\b(?:сравни|выбери|какой|какая|какую|что лучше)\b', task):
        return False
    if re.search(r'(?i)https?://|источник|интернет|найди|поищи|ссылк|проверь|гугл|актуальн|сейчас|сегодня|'
                 r'реальн|отзыв|наличи|официальн|в сети|новост|курс валют|документаци|на сайте|онлайн|уточни|'
                 r'файл|вложени|прикрепл|создай|сохрани|отправь|сделай|запусти|презентаци|таблиц|код\b', task):
        return False
    labels = re.findall(r'(?i)(?<!\w)([абвabc123])\s*[:—–]\s*[^\d\n]{0,40}\d', task)
    return (len(set(x.casefold() for x in labels)) >= 2 and
            bool(re.search(r'(?i)\b(?:бюджет|лимит|дедлайн|уложиться|закончить|срок|не более|не больше)\b.{0,30}\d', task)))
