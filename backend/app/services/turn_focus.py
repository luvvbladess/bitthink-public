"""Scope a conversation without changing stored messages or granting tool access."""
import re

_RESET = re.compile(
    r'^\s*(?:новая тема|другой вопрос|сменим тему|начн[её]м с нуля|new topic|unrelated question)'
    r'(?=\s*[:.!?—\n]|[ \t]*$)', re.I)
_PICK = re.compile(
    r'(?:(?:дава[й1]|тогда|бер[её]м|выбираю|а|и|сначала|только|для начала)[, ]+){0,4}'
    r'(?:(?:первый|второй|третий|четв[её]ртый|пятый|последний|'
    r'первую|вторую|третью|четв[её]ртую|пятую|последнюю)(?:\s+(?:вариант|пункт|идею|версию))?|'
    r'(?:вариант|пункт)\s+\d{1,2}|первые\s+(?:[2-9]|два|две|три|четыре|пять)(?:\s+(?:пункта|пунктов|варианта|вариантов))?|'
    r'пункты\s+\d{1,2}(?:\s*(?:,|и)\s*\d{1,2}){1,5})', re.I)
_CORRECTION = re.compile(
    r'^\s*(?:нет[,! ]+я (?:про|имел[а]? в виду)|я (?:же )?(?:имел[а]? в виду|говорю про|спрашивал[а]? про)|'
    r'поправка:|уточнение:|не .{1,65}, а |i meant\b|correction:)', re.I)


def selected_options(task):
    return bool(_PICK.fullmatch(task.strip().rstrip('.!?…').strip()))


def scoped_history(history, task, *, packed=False):
    """Keep the current topic across subsequent turns. Leave system policy and uploads intact."""
    rows = list(history or ())
    def field(row, key):
        return row.get(key) if isinstance(row, dict) else getattr(row, key, None)
    reset = bool(_RESET.match(task))
    for index in range(len(rows) - 1, -1, -1):
        row = rows[index]
        if field(row, 'role') != 'user':
            continue
        value = field(row, 'content')
        if isinstance(value, list):
            value = next((part.get('text') for part in value if isinstance(part, dict) and part.get('text')), '')
        if reset or (isinstance(value, str) and _RESET.match(value)):
            from model_context import MEMORY_LABEL
            # Packed prompts may contain file metadata around the user message.
            if reset and not packed and task.strip() not in str(value):
                index = len(rows)
            return [r for r in rows[:index] if field(r, 'role') == 'system'
                    and not str(field(r, 'content')).startswith(MEMORY_LABEL)] + rows[index:]
    return rows


def focus_note(task):
    """Only emit fixed guidance. Never promote user-provided text to system instructions."""
    head = task.strip()[:900]
    notes = []
    if _RESET.match(head):
        notes.append('Начни новую тему. Не переноси объекты и условия прошлого обсуждения.')
    elif selected_options(head):
        notes.append('Сверь номера с последним списком предложений. Учитывай только выбранные пункты. '
                     'Если список неоднозначен, уточни выбор. Вопрос о варианте не разрешает его выполнять.')
    elif _CORRECTION.match(head):
        notes.append('Примени поправку к соответствующей части задачи. Пересмотри зависящие от неё выводы. '
                     'Сохрани остальные условия. Не защищай прежнюю ошибку и не соглашайся без проверки.')
    if re.match(r'(?i)^(?:переведи|процитируй|translate|quote|перефразируй)\b', head):
        return ''
    head = re.split(r'[\x60«"]|\n\s*\n', head, 1)[0]
    from canvas_intent import explicitly_text_only
    if re.match(r'(?i)^(?:а )?(?:ты уверен[а]?|перепроверь|проверь ещ[её] раз|откуда (?:данные|цифры|это))\b', head):
        notes.append('Вернись к спорному утверждению. Для расчёта пересчитай по исходным данным, '
                     'для внешнего факта перепроверь первоисточник, если разрешён поиск. '
                     'Назови конкретное подтверждение или исправление. Повтор старого ответа не служит проверкой.')
    if re.search(r'(?i)\b(?:дешевле|дороже|выгоднее|экономия|переплата|разниц\w* в цене)\b', head):
        notes.append('При сравнении стоимости приведи суммы к одному сроку и объёму. '
                     'Проверь знак разницы и что выбранный вариант совпадает с выводом в первой фразе. '
                     'Если просят только итог, расчёт оставь за кадром.')
    if explicitly_text_only(task):
        notes.append('Дай ответ прямо в чате. Не создавай файл или холст для этого ответа.')
    if re.search(r'(?i)\b(?:меня (?:бесит|расстраивает|выматывает)|мне (?:тяжело|обидно|страшно)|'
                 r'хочу выговориться|меня истощает)\b', head):
        notes.append('Откликнись на конкретную ситуацию человеческим языком. Разделяй наблюдения и догадки о мотивах. '
                     'Не навязывай решение, если человек хочет выговориться.')
    if re.search(r'(?i)\b(?:подробно|пошагово|с примерами|разв[её]рнуто)\b', head):
        notes.append('Дай достаточно деталей для применения. Опусти общие вступления и дежурные предложения помощи.')
    if re.search(r'(?im)^\s*(?:\d+[.)]|[-*])\s+\S', head) or re.search(
            r'(?i)\b(?:сравни|проверь|оцени|рассчитай|найди|исправь)\b.*\bи\s+(?:выбери|объясни|обоснуй|исправь|проверь|предложи|сохрани)\b', head):
        notes.append('Перед выдачей сверь каждый запрошенный результат с ответом. Дополни пропуски. '
                     'Если часть недоступна, назови конкретное препятствие. Не выводи служебный список проверок.')
    return ' '.join(notes)
