"""Original chat assets, not text substitutes. No format conversion or execution."""
import hashlib
import json
import mimetypes
import os
from pathlib import Path
import shutil
import tempfile

MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024
MAX_AGENT_ATTACHMENT_BYTES = 256 * 1024 * 1024
AGENT_FILE_MODES = frozenset({'director', 'turbo-smart', 'scientist'})
LARGE_DATA_GUIDANCE = (
    'Если вложение помечено как большой исходник, найди точное имя через list_chat_files, '
    'для PDF используй read_chat_document со страницами, для XLSX/CSV/TXT — диапазоны строк, для ZIP — список элементов. '
    'Для полного расчёта импортируй через workspace_import_file и обработай оригинал в песочнице. '
    'Для просмотра используй диапазоны workspace_read. Для итогов по всему файлу читай потоково '
    '(CSV/JSONL построчно, XLSX в режиме read_only, PDF по страницам). Для больших объединений используй '
    'временную базу SQLite на диске. Проверяй число обработанных строк или страниц и ошибки. '
    'В контекст возвращай агрегаты и короткие выборки. Частичный результат явно отмечай; '
    'выгружай готовый результат через workspace_export_files.'
)
AUDIO_SUFFIXES = {'.mp3', '.wav', '.ogg', '.oga', '.m4a', '.aac', '.flac', '.opus', '.aiff', '.wma'}
VIDEO_SUFFIXES = {'.mp4', '.webm', '.mov', '.m4v', '.mkv', '.avi', '.mpeg', '.mpg', '.3gp'}


def safe_filename(name):
    name = str(name).replace('\\', '/').rsplit('/', 1)[-1]
    return ''.join(char for char in name if ord(char) >= 32)[:255] or 'attachment'


def file_kind(name, mime=''):
    suffix = Path(name).suffix.lower()
    if suffix in AUDIO_SUFFIXES or mime.startswith('audio/'):
        return 'audio'
    if suffix in VIDEO_SUFFIXES or mime.startswith('video/'):
        return 'video'
    return 'file'


def mime_type(name):
    return mimetypes.guess_type(name)[0] or 'application/octet-stream'


def original_file(user_id, filename):
    from conversations import conversation_manager
    conv = conversation_manager.conversation_for_turn(int(user_id))
    for message in reversed(getattr(conv, 'messages', []) if conv else []):
        attachment = getattr(message, 'attachment', None) or {}
        for item in attachment.get('files') or [attachment]:
            if item.get('name') == filename or item.get('filename') == filename:
                source = {**item, 'url': item.get('original_url') or item.get('url')}
                path = conversation_manager._attachment_disk_path(source)
                if path and path.is_file():
                    if path.stat().st_size > MAX_AGENT_ATTACHMENT_BYTES:
                        raise ValueError('Файл больше 256 МБ.')
                    return path
    raise ValueError('Оригинал не найден в текущей беседе. Проверь точное имя через list_chat_files.')


def import_attachment(user_id, filename, destination=None):
    from app.services.workspace_fs import resolve_in_jail, workspace_size, reclaim_stale_space, user_root, QUOTA_BYTES
    source = original_file(user_id, filename)
    digest = hashlib.sha256()
    with source.open('rb') as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(block)
    checksum = digest.hexdigest()
    name = safe_filename(filename)
    relative = str(destination or f'inputs/{checksum[:12]}/{name.lstrip(".") or "attachment"}')
    target = resolve_in_jail(int(user_id), relative)
    if target.exists():
        if not target.is_file():
            raise ValueError('Путь занят каталогом.')
        with target.open('rb') as handle:
            existing = hashlib.file_digest(handle, 'sha256').hexdigest()
        if existing != checksum:
            raise ValueError('Файл назначения уже существует с другим содержимым. Выбери новое имя.')
    else:
        needed = source.stat().st_size
        if workspace_size(int(user_id)) + needed > QUOTA_BYTES:
            reclaim_stale_space(int(user_id), needed)
            if workspace_size(int(user_id)) + needed > QUOTA_BYTES:
                raise ValueError('Превышен объём рабочей папки.')
        root = user_root(int(user_id))
        target.parent.mkdir(parents=True, exist_ok=True)
        # Backend and sandbox share this private workspace under different UIDs.
        if hasattr(os, 'geteuid') and os.geteuid() == 0:
            for directory in (target.parent, *target.parent.parents):
                if not directory.is_relative_to(root):
                    break
                if directory.stat().st_uid == 0:
                    os.chown(directory, 10001, 10001)
        fd, temporary = tempfile.mkstemp(prefix='asset-', suffix='.part', dir=target.parent)
        try:
            with os.fdopen(fd, 'wb') as output, source.open('rb') as handle:
                shutil.copyfileobj(handle, output, 1024 * 1024)
                if hasattr(os, 'geteuid') and os.geteuid() == 0:
                    os.fchown(output.fileno(), 10001, 10001)
            os.replace(temporary, target)
        finally:
            Path(temporary).unlink(missing_ok=True)
    return json.dumps({'status': 'ok', 'path': relative, 'filename': name, 'size': target.stat().st_size,
                       'sha256': checksum, 'mime_type': mime_type(name),
                       'note': 'Оригинальные байты файла сохранены. Используй этот путь для копирования в assets проекта; не подменяй вложение заглушкой.'}, ensure_ascii=False)


def _normalize_glb_check(glb_check):
    if glb_check is None:
        return None
    if isinstance(glb_check, str) and glb_check.strip().lower() in {'', '{}', 'null', 'none'}:
        return None
    return glb_check


def _normalize_export_path(user_id: int, raw_path: str, root: Path) -> str:
    text = raw_path.replace('\\', '/').strip()
    if text.startswith('/workspace/'):
        text = text[len('/workspace/'):]
    elif text == '/workspace':
        text = '.'
    root_posix = root.resolve().as_posix().rstrip('/')
    if text.startswith(root_posix + '/'):
        text = text[len(root_posix) + 1:]
    while text.startswith('./'):
        text = text[2:]
    if text.startswith('workspace/') and not (root / text).is_file() and (root / text[len('workspace/'):]).is_file():
        text = text[len('workspace/'):]
    return text


def export_files(user_id, paths, glb_check=None):
    return register_exports(validate_exports(user_id, paths, glb_check))


def validate_exports(user_id, paths, glb_check=None):
    from app.services.workspace_fs import media_export_error, resolve_in_jail, user_root
    if not isinstance(paths, list) or not paths or len(paths) > 200 or any(not isinstance(path, str) for path in paths):
        raise ValueError('Укажи список от 1 до 200 путей файлов.')
    glb_check = _normalize_glb_check(glb_check)
    spec = None
    if glb_check is not None:
        if not isinstance(glb_check, str) or len(glb_check)>16000:
            raise ValueError('glb_check должен быть строкой JSON до 16000 символов')
        try:
            spec = json.loads(glb_check)
        except (ValueError, RecursionError):
            raise ValueError('Неверный JSON glb_check') from None
        if not isinstance(spec, dict) or not spec or sum(p.lower().endswith('.glb') for p in paths)!=1:
            raise ValueError('Для glb_check укажи непустой объект и один GLB')
    root = user_root(int(user_id), create=False)
    files, total, seen = [], 0, set()
    for relative in dict.fromkeys(paths):
        if not isinstance(relative, str):
            raise ValueError('Путь должен быть строкой.')
        normalized = _normalize_export_path(int(user_id), relative, root)
        path = resolve_in_jail(int(user_id), normalized)
        if not path.is_file():
            raise ValueError('Файл не найден: ' + relative)
        canonical = path.relative_to(root).as_posix()
        if canonical in seen:
            continue
        seen.add(canonical)
        if problem := media_export_error(path):
            raise ValueError(f'{path.name}: {problem}')
        stat = path.stat()
        total += stat.st_size
        if stat.st_size > MAX_ATTACHMENT_BYTES or total > MAX_ATTACHMENT_BYTES:
            raise ValueError('За один ответ можно выдать до 100 МБ файлов. Раздели выдачу на части.')
        files.append({'path': canonical, 'name': path.name, 'size': stat.st_size})
        if path.suffix.casefold() == '.stl':
            from app.services.mesh_quality import measure_binary_stl
            if report := measure_binary_stl(path):
                files[-1]['stl_check'] = report
        if path.suffix.casefold() == '.glb':
            from app.services.mesh_quality import glb_issue
            from app.services.mesh_assembly import check_export, contact_names
            report = {}
            if issue := glb_issue(path.read_bytes(), report=report, wanted=contact_names(spec)):
                raise ValueError(f'{path.name}: {issue}. Исправь геометрию, пересобери и повтори экспорт.')
            check_export(report, spec)
            files[-1]['glb_measurement'] = report or {'unmeasured':'анимация'}
    return files


def register_exports(files):
    from turn_scope import request_file_export
    # Register only after the complete selection has been validated.
    for item in files:
        request_file_export(item['path'])
    return json.dumps({'status': 'ok', 'files': files, 'note': 'Файлы выбраны для выдачи в текущем ответе.'}, ensure_ascii=False)
