"""Read-only imports. The index stores extracted text, never the original bytes."""
import asyncio
import base64
import hashlib
import io
import subprocess
import zipfile
from pathlib import PurePosixPath

from app.services import connectors, project_memory as memory

MAX_BYTES = 12 * 1024 * 1024
TEXT = set('txt md rst csv tsv py js ts tsx jsx java cpp c h hpp cs rs go sql html css xml kt swift php rb vue'.split())
IMAGES = {'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff'}
_slots = asyncio.Semaphore(2)


def extension(name):
    parts = name.replace('\\', '/').split('/')
    if any(not p or p.startswith(('.', '~')) or p.casefold() in {'node_modules', 'vendor', 'dist', 'build'} for p in parts):
        raise ValueError('Скрытые и служебные пути пропущены.')
    ext = PurePosixPath(name).suffix.lower()[1:]
    if ext not in TEXT | IMAGES | {'pdf', 'docx', 'xlsx'}:
        raise ValueError('Формат не поддерживается.')
    return ext


def ocr(data):
    from PIL import Image
    with Image.open(io.BytesIO(data)) as image:
        if image.width * image.height > 24000000:
            raise ValueError('Слишком большое изображение.')
        image.thumbnail((3600, 3600))
        out = io.BytesIO()
        image.convert('RGB').save(out, 'PNG')
    try:
        return subprocess.run(['tesseract', 'stdin', 'stdout', '-l', 'rus+eng'], input=out.getvalue(),
                              capture_output=True, timeout=30, check=True).stdout.decode().strip()
    except (OSError, subprocess.SubprocessError) as exc:
        raise ValueError('Не удалось распознать изображение.') from exc


def sections(ext, data):
    if ext in TEXT:
        yield data.decode('utf-8-sig')
    elif ext in IMAGES:
        yield ocr(data)
    elif ext == 'pdf':
        import fitz
        with fitz.open(stream=data, filetype='pdf') as pdf:
            if pdf.needs_pass or len(pdf) > 300:
                raise ValueError('PDF защищён или содержит больше 300 страниц.')
            scans = 0
            for i, page in enumerate(pdf, 1):
                text = page.get_text().strip()
                if not text and page.get_images():
                    scans += 1
                    if scans > 12:
                        raise ValueError('Разделите скан на части до 12 страниц.')
                    scale = min(2, 2600 / max(page.rect.width, page.rect.height, 1))
                    text = ocr(page.get_pixmap(matrix=fitz.Matrix(scale, scale)).tobytes('png'))
                if text:
                    yield f'--- Страница {i} ---\n{text}'
    else:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            if sum(z.file_size for z in archive.infolist()) > 48000000:
                raise ValueError('Слишком большой документ после распаковки.')
        if ext == 'docx':
            from docx import Document
            doc = Document(io.BytesIO(data))
            for p in doc.paragraphs:
                if p.text.strip():
                    yield p.text
            for table in doc.tables:
                for row in table.rows:
                    yield '\t'.join(c.text for c in row.cells)
        else:
            from openpyxl import load_workbook
            book = load_workbook(io.BytesIO(data), read_only=True, keep_links=False)
            try:
                for sheet in book:
                    if (sheet.max_column or 1) * (sheet.max_row or 1) > 1000000:
                        raise ValueError('Слишком большая таблица.')
                    for n, row in enumerate(sheet.values, 1):
                        line = '\t'.join('' if v is None else str(v) for v in row).strip()
                        if line:
                            yield f'{sheet.title} · строка {n} | {line}'
            finally:
                book.close()


def extract(name, data):
    if not data or len(data) > MAX_BYTES:
        raise ValueError('Нужен непустой файл до 12 МБ.')
    parts, total = [], 0
    for part in sections(extension(name), data):
        total += len(part) + 1
        if total > memory.MAX_DOCUMENT or '\0' in part:
            raise ValueError('Слишком длинный или бинарный документ.')
        parts.append(part)
    body = '\n'.join(parts)
    if not body.strip():
        raise ValueError('Не найден читаемый текст.')
    return body


async def drive(uid, item):
    from google_tools import DRIVE, _EXPORTS, api
    pair = await asyncio.to_thread(connectors.get_secret, uid, item.connector)
    if not pair or pair[0].type != 'google':
        raise ValueError('Подключите Google Диск.')
    payload = pair[1]
    url = f'{DRIVE}/{item.file_id}'
    meta = await api(payload, 'GET', url, params={'fields':'name,mimeType,version,trashed','supportsAllDrives':'true'})
    if meta.get('trashed'):
        raise ValueError('Файл в корзине Google Диска.')
    name = meta['name']
    if meta['mimeType'] in _EXPORTS:
        mime, suffix = _EXPORTS[meta['mimeType']]
        name += suffix
        url += '/export'
        params = {'mimeType': mime}
    else:
        params = {'alt':'media', 'supportsAllDrives':'true'}
    extension(name)
    version = str(meta.get('version') or '')
    if version and item.version == version:
        return name, None, version
    return name, await api(payload, 'GET', url, params=params, raw=True, max_bytes=MAX_BYTES), version


def check_project(uid, pid):
    with memory.SyncSessionLocal() as session:
        memory._owned(session, uid, pid)


def fingerprint(uid, pid, item):
    key = f'drive:{item.connector}:{item.file_id}' if item.file_id else f'local:{item.folder}:{item.name}'
    return hashlib.sha256(f'{uid}:{pid}:{key}'.encode()).hexdigest()[:20]


def preview(uid, pid, items):
    from app.db.project_models import ProjectEntry, ProjectRevision
    from sqlalchemy import select, func
    with memory.SyncSessionLocal() as session:
        memory._owned(session, uid, pid)
        rows = session.execute(select(ProjectEntry.id, func.max(ProjectRevision.number))
            .join(ProjectRevision, ProjectRevision.entry_id == ProjectEntry.id)
            .where(ProjectEntry.project_id == pid).group_by(ProjectEntry.id))
        versions = {eid[-20:]: revision for eid, revision in rows}
        return [versions.get(fingerprint(uid, pid, item), 0) for item in items]


async def index(uid, pid, item):
    await asyncio.to_thread(check_project, uid, pid)
    async with _slots:
        version = source = ''
        if item.file_id:
            name, data, version = await drive(uid, item)
            if data is None:
                return {'unchanged': True}
            source = 'https://drive.google.com/open?id=' + item.file_id
        else:
            name = item.name
            data = await asyncio.to_thread(base64.b64decode, item.content, validate=True)
        eid = fingerprint(uid, pid, item)
        body = await asyncio.to_thread(extract, name, data)
        result = await asyncio.to_thread(memory.save, uid, pid, name[:255], body, 'file', source,
                                         expected_revision=item.revision, import_id=eid)
        return {**result, 'version': version}

