"""Bind a geometry edit to the original GLB and require a new export."""
import asyncio
import base64
import mimetypes
import hashlib
import json
import re
import struct
from uuid import uuid4

_EDIT = re.compile(r'(?i)\b(?:поправь|исправь|измени|доработай|доделай|переделай|детальнее|детализируй|(?:пере|по|рас)крась|(?:добавь|поменяй)\s+цвет\w*)\b')
_PAINT = re.compile(r'(?i)\b(?:(?:пере|по|рас)крась|(?:добавь|поменяй)\s+цвет\w*)\b')
_BUILD = re.compile(r'(?i)\b(?:построй|создай|сделай|собери|смоделируй|построить|создать|смоделировать|собрать|сделать|воссоздай|восстанови|спроектируй|начерти)\b')
_MESH = re.compile(r'(?i)\b(?:3[дd][ -]*(?:модел|сборк|детал|корпус)\w*|модел\w*\s+в\s+3[дd]|(?:cad|кад)[ -]*модел\w*|glb|gltf|stl|obj|step|stp|sldprt|sldasm|fcstd)\b')
MATERIAL_RULES = (
    'Для визуальной 3D-модели задай материалы деталям. Выполни палитру пользователя, а без неё '
    'различи функциональные группы сдержанными цветами, если пользователь не просил монохром. '
    'Запиши реальные материалы в GLB (индексы primitive.material и PBR baseColorFactor или текстуры). '
    'Перечитай экспорт и проверь, что ссылки на материалы действуют. Для холста передай те же материалы '
    'по деталям и проверь их после загрузки предпросмотра. Для STL или другого обязательного формата '
    'без цвета оставь запрошенный файл и дополни его цветным GLB, если пользователь разрешает дополнительные файлы. '
    'Для OBJ с материалами приложи также MTL. При перекраске сохрани геометрию, размеры и расположение деталей.'
)


_DRAWING = re.compile(r'(?i)\b(?:черт[её]ж\w*|эскиз\w*|референс\w*|фото\w*|картинк\w*|скрин\w*|изображени\w*|drawing|reference)\b')
_FROM_PLAN = re.compile(r'(?i)\b(?:модель|сборку|деталь|3[дd])\b')
_EXCLUDE = re.compile(r'(?i)\b(?:сделай|создай|собери|подготовь)\s+(?:фото|картинк\w*|изображени\w*|черт[её]ж\w*|описани\w*|иллюстраци\w*)\b|\b(?:языков\w*|финансов\w*|нейронн\w*|математическ\w*|бизнес)[ -]+модел\w*|\b(?:презентаци\w*|коллаж\w*|рендер\w*|постер\w*)\s+(?:из|по|с)\b')


def reference_parts(manager, user_id, task):
    """Only original user images in this conversation. Prefer the latest batch."""
    conv = manager.conversation_for_turn(user_id)
    if not conv or conv.owner_id != user_id:
        return []
    prior = bool(_DRAWING.search(task)) and not re.search(r'(?i)без\s+(?:фото|референс|картин|изображен)', task)
    selected, seen = [], set()
    for message in reversed(conv.messages):
        if message.role == 'assistant':
            if selected or not prior:
                break
            continue
        if message.role != 'user':
            continue
        att = message.attachment or {}
        for item in reversed([att, *(att.get('files') or [])]):
            if not isinstance(item, dict) or not manager._is_image_attachment(item):
                continue
            if item['url'] in seen:
                continue
            seen.add(item['url'])
            selected.append(item)
            if len(selected) == 8:
                break
        if len(selected) == 8:
            break
    parts, remaining = [], 16 * 1024 * 1024
    for item in reversed(selected):
        try:
            path = manager._attachment_disk_path(item)
            if not path or not path.is_file() or not 0 < path.stat().st_size <= remaining:
                continue
            mime = item.get('mime_type') or mimetypes.guess_type(str(path))[0]
            if mime not in ('image/png','image/jpeg','image/webp','image/gif'):
                continue
            data = path.read_bytes()
            remaining -= len(data)
            parts.append({'type':'image_url','image_url':{'url':f'data:{mime};base64,' + base64.b64encode(data).decode('ascii')}})
        except OSError:
            continue
    return parts


def _revision_content(user_id, task):
    from conversations import conversation_manager
    try:
        parts = reference_parts(conversation_manager, user_id, task)
    except (AttributeError, LookupError, OSError, RuntimeError):
        parts = []
    return [{'type': 'text', 'text': task}, *parts] if parts else task


def build_request(text):
    geometry = _MESH.search(text) or (_DRAWING.search(text) and _FROM_PLAN.search(text))
    return bool(_BUILD.search(text) and geometry and not _EXCLUDE.search(text) and not _TEXT_ONLY.search(text)
                and not re.search(r'(?i)\b(?:текстов\w*\s+)?промпт\w*\s+для\b', text))


def material_guidance(text):
    from app.services.mesh_quality import BUILD_RULES
    return BUILD_RULES + '\n' + MATERIAL_RULES if build_request(text) else ''
_GEOMETRY = re.compile(r'(?i)\b(?:модел\w*|геометри\w*|труб\w*|зазор\w*|опор\w*|glb|меш)\b')
_TEXT_ONLY = re.compile(r'(?i)^\s*(?:как|почему|объясни|опиши|расскажи|проверь|оцени)\b|'
                        r'\b(?:не\s+(?:меняй|исправляй|редактируй)|только\s+(?:текст|совет|план))\b')
_CONTINUE = re.compile(r'(?i)\s*(?:так\s+)?(?:сделай это|продолжай|доделай|внеси эти правки)[!.\s]*')
_TOOLS = frozenset({'list_chat_files', 'workspace_import_file', 'engineering_import', 'engineering_read_page', 'workspace_read', 'workspace_write', 'workspace_edit', 'workspace_run', 'workspace_export_files'})


def revision_request(user_id, text, conversation=None):
    from canvas_intent import target_for_turn

    continuation = _CONTINUE.fullmatch(text)
    if _TEXT_ONLY.search(text) or not (continuation or _EDIT.search(text)):
        return None
    target = target_for_turn(user_id)
    if not (continuation or target or _GEOMETRY.search(text)):
        return None
    if conversation is None:
        from conversations import conversation_manager
        conversation = conversation_manager.conversation_for_turn(user_id)
    if not conversation or conversation.owner_id != user_id:
        return None
    if continuation:
        previous = next((m.content for m in reversed(conversation.messages)
                         if m.role == 'user' and not m.attachment and m.content.strip() != text.strip()), '')
        if not _EDIT.search(previous) or not (target or _GEOMETRY.search(previous)):
            return None
        text = previous + '\nПродолжение: ' + text
    if _TEXT_ONLY.search(text):
        return None
    groups, names = [], []
    for message in reversed(conversation.messages):
        attachment = message.attachment or {}
        files = [item for item in (attachment.get('files') or [attachment]) if isinstance(item, dict)]
        names.extend(item.get('name') or item.get('filename') for item in files)
        if message.role == 'assistant':
            groups.append([item for item in files if item.get('name') and item.get('url')
                           and item.get('status') != 'error'])
    section_paint = _PAINT.search(text) and re.search(r'(?i)\b(?:секци\w*|групп\w*)\b', text)
    extensions = ('.glb', '.stl') if section_paint else ('.glb',)
    def candidates(files):
        options = [item for item in files if item['name'].lower().endswith(extensions)]
        return [item for item in options if item['name'].lower().endswith('.glb')] or options

    models = [item for files in groups for item in files if item['name'].lower().endswith(extensions)]
    named = [item for item in models if item['name'].casefold() in text.casefold()]
    if not named and target:
        selected = next((files for files in groups if any(item['url'] == target for item in files)), [])
        named = candidates(selected)
        if not named:
            return None
    if not named and not target:
        named = (next((options for files in groups if (options := candidates(files))), [])
                 if section_paint else candidates(next((files for files in groups if files), [])))
    if len(named) != 1 or names.count(named[0]['name']) != 1:
        return None
    return named[0]['name'], text


def valid_export(data, *, require_color=False):
    if not isinstance(data, bytes) or len(data) < 24 or data[:4] != b'glTF':
        return False
    version, total, length, chunk = struct.unpack_from('<III4s', data, 4)
    if version != 2 or total != len(data) or chunk != b'JSON' or length % 4 or not 0 < length <= min(total - 28, 16_000_000):
        return False
    binary_length, binary_tag = struct.unpack_from('<I4s', data, 20 + length)
    if binary_tag != b'BIN\0' or not binary_length or 28 + length + binary_length != total:
        return False
    try:
        doc = json.loads(data[20:20 + length])
        parts = [part for mesh in doc['meshes'] for part in mesh['primitives']
                 if doc['accessors'][part['attributes']['POSITION']]['count'] >= 3]
        if not require_color:
            return bool(parts)
        materials = doc.get('materials', [])
        for part in parts:
            index = part.get('material')
            if type(index) is not int or not 0 <= index < len(materials):
                continue
            pbr = materials[index].get('pbrMetallicRoughness', {})
            color = pbr.get('baseColorFactor', [1, 1, 1, 1])
            texture = pbr.get('baseColorTexture', {}).get('index')
            if (type(texture) is int and 0 <= texture < len(doc.get('textures', []))
                    or len(color) == 4 and all(type(channel) in (float, int) and 0 <= channel <= 1 for channel in color)
                    and color[:3] != [1, 1, 1]):
                return True
        return False
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, RecursionError):
        return False


async def execute_revision(source, task, user_id, model, collect, status):
    if source.lower().endswith('.stl'):
        from app.services.stl_colors import color_revision
        return await color_revision(source, task, user_id, status)

    from app.services.file_exchange import import_attachment
    from app.services.mesh_quality import BUILD_RULES, glb_issue
    from app.services.orchestrator_budget import RunBudgetExceeded
    from openai_client import get_chat_response
    from turn_scope import choose_deliverables

    key = 'mesh-edit-' + uuid4().hex[:10]
    output = key + '.glb'
    preview = key + '-3d.html'
    paint = bool(_PAINT.search(task))
    try:
        original = json.loads(await asyncio.to_thread(import_attachment, user_id, source, f'{key}/original.glb'))
    except (OSError, ValueError):
        return f'Не удалось открыть «{source}» для правки.', [], '', []
    instruction = (
        f'Отредактируй модель GLB, импортированную в {original["path"]}. '
        f'Напиши скрипт через workspace_write, запусти через workspace_run и экспортируй отдельный файл {key}/{output}. '
        'Сохрани нетронутые узлы и материалы. Проверь изменённую геометрию, включая стыки или зазоры из запроса, '
        'численно в скрипте. Открой экспорт повторно и проверь его. Если проверка не прошла, исправь причину '
        'и проверь снова до выдачи. Прикрепи через workspace_export_files проверенный GLB. '
        f'Если нужен холст, создай самодостаточный интерактивный HTML {key}/{preview} с цветами экспортированной модели. '
        'Приложи проверенный GLB сразу. После создания HTML приложи его отдельно через workspace_export_files. '
        'Только после проверки укажи, какие изменения подтверждены и какие ограничения остались.'
    )
    instruction += '\n' + BUILD_RULES
    if paint:
        instruction += '\n' + MATERIAL_RULES
    content = await asyncio.to_thread(_revision_content, user_id, task)
    diagnostic = ''
    for attempt in range(2):
        await status('Правлю геометрию и проверяю экспорт' if not attempt else 'Повторяю сборку исправленной модели')
        try:
            answer, _, reasoning, sources = await get_chat_response([
                {'role': 'system', 'content': instruction + (
                    ' Предыдущий проход не сдал изменённый GLB. Проверь сохранённый скрипт и заверши экспорт.'
                    + (' Проверка экспорта: ' + diagnostic + '.' if diagnostic else '') if attempt else '')},
                {'role': 'user', 'content': content},
            ], model=model, user_id=user_id, use_tools=True, use_skills=False,
                allowed_tools=_TOOLS, max_tool_loops=18 if paint else 12, reasoning_effort='medium')
        except RunBudgetExceeded:
            break
        files = await collect() or []
        for file in files:
            data = file.get('bytes')
            if file.get('filename') != output:
                continue
            diagnostic = await asyncio.to_thread(glb_issue, data)
            if (not diagnostic and valid_export(data, require_color=paint)
                    and hashlib.sha256(data).hexdigest() != original['sha256']):
                choose_deliverables([], strict=True)
                previews = [item for item in files if item.get('filename') == preview]
                if not answer.strip() or answer == 'Нет ответа от модели':
                    answer = 'Цветной GLB готов. Материалы записаны в файл модели.' if paint else 'Исправленный GLB готов.'
                    if not previews and 'холст' in task.casefold():
                        answer += ' Холст в этом запуске не приложен.'
                return answer, [file, *previews], reasoning, sources
    choose_deliverables([], strict=True)
    return 'Не удалось подтвердить изменённый GLB после сборки и повторной проверки. Исходную версию можно открыть в беседе.', [], '', []
