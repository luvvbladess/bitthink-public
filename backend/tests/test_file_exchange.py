import asyncio
import base64
import io
import json
from pathlib import Path
from types import SimpleNamespace as NS

import pytest
from starlette.datastructures import UploadFile, Headers
from starlette.requests import Request
from app.config import get_settings  # noqa: F401
from app.api import documents
from app.services.file_exchange import import_attachment, export_files
from app.services.workspace_fs import collect_deliverables
from app.services.sandbox_client import _parse_deliverables
from conversations import conversation_manager as manager
from turn_scope import turn_conversation, export_paths
import director_router as dr


@pytest.mark.parametrize('name,mime,data', [
    ('music.mp3', 'audio/mpeg', b'ID3-original-audio'),
    ('clip.mp4', 'video/mp4', b'original-video'),
    ('part.blend', 'application/octet-stream', b'BLENDER-original'),
    ('archive.7z', 'application/x-7z-compressed', b'7z-original'),
    ('DATA', 'application/octet-stream', b'opaque'),
    ('empty.custom', 'application/octet-stream', b''),
])
def test_any_upload_preserves_original_and_registers_available_asset(tmp_path, monkeypatch, name, mime, data):
    stored, texts = [], []
    async def model(*args): return 'director'
    async def ensure(*args): return 88001
    async def add_doc(uid, filename, text, **kw): texts.append(text)
    async def add_message(*args, **kwargs):
        stored.append(kwargs['attachment']); return {'attachment': kwargs['attachment']}
    monkeypatch.setattr(documents.repo, 'get_user_model', model)
    monkeypatch.setattr(documents.repo, 'ensure_user', ensure)
    monkeypatch.setattr(documents.repo, 'add_document', add_doc)
    monkeypatch.setattr(documents.repo, 'add_message', add_message)
    monkeypatch.setattr(documents, 'get_settings', lambda: NS(UPLOAD_DIR=tmp_path))
    request = Request({'type': 'http', 'headers': []})
    file = UploadFile(io.BytesIO(data), filename=name, headers=Headers({'content-type': mime}))
    response = asyncio.run(documents.upload_document(request, file, 'chat-1', 'owner'))
    assert response['ok']
    assert (tmp_path / stored[0]['url'].removeprefix('/uploads/')).read_bytes() == data
    assert 'workspace_import_file' in texts[0]
    assert 'не расшифровка' in texts[0]


def test_audio_can_be_imported_into_real_project_assets_without_changing_bytes(tmp_path, monkeypatch):
    monkeypatch.setenv('WORKSPACES_DIR', str(tmp_path / 'workspaces'))
    original = tmp_path / 'original.mp3'; original.write_bytes(b'ID3-exact-binary-audio\x00\xff')
    conv = NS(messages=[NS(attachment={'name': 'track.mp3', 'url': '/uploads/source.mp3'})])
    monkeypatch.setattr(manager, 'conversation_for_turn', lambda uid: conv)
    monkeypatch.setattr(manager, '_attachment_disk_path', lambda item: original)
    result = json.loads(import_attachment(88001, 'track.mp3', 'products/site/assets/track.mp3'))
    target = tmp_path / 'workspaces/u88001/products/site/assets/track.mp3'
    assert result['status'] == 'ok' and target.read_bytes() == original.read_bytes()
    assert json.loads(import_attachment(88001, 'track.mp3', result['path']))['sha256'] == result['sha256']
    with pytest.raises(ValueError): import_attachment(88001, 'track.mp3', '../outside.mp3')
    with pytest.raises(ValueError): import_attachment(88001, 'different.mp3')


def test_exports_support_unknown_formats_source_and_empty_files(tmp_path, monkeypatch):
    monkeypatch.setenv('WORKSPACES_DIR', str(tmp_path))
    root = tmp_path / 'u88002'; root.mkdir()
    for name, data in [('model.blend', b'BLEND'), ('track.mp3', b'ID3'), ('requested.py', b'print(1)'), ('EMPTY', b'')]:
        (root / name).write_bytes(data)
    with turn_conversation('chat'):
        export_files(88002, ['model.blend', 'track.mp3', 'requested.py', 'EMPTY'])
        files = _parse_deliverables(collect_deliverables(88002, paths=export_paths()))
    assert {item['filename'] for item in files} == {'model.blend', 'track.mp3', 'requested.py', 'EMPTY'}
    assert next(item['bytes'] for item in files if item['filename'] == 'EMPTY') == b''
    assert export_paths() == []


def test_imported_assets_and_internal_files_are_not_auto_delivered(tmp_path, monkeypatch):
    monkeypatch.setenv('WORKSPACES_DIR', str(tmp_path))
    root = tmp_path / 'u88003'; (root / 'inputs').mkdir(parents=True)
    (root / 'inputs/original.mp3').write_bytes(b'ID3')
    (root / '.env').write_bytes(b'private')
    (root / 'scratch_helper.py').write_bytes(b'print(1)')
    assert json.loads(collect_deliverables(88003)) == []


def test_video_delivery_requires_a_completed_explicit_export(tmp_path, monkeypatch):
    monkeypatch.setenv('WORKSPACES_DIR', str(tmp_path))
    root = tmp_path / 'u88004'
    root.mkdir()
    def box(kind, data):
        return (8 + len(data)).to_bytes(4, 'big') + kind + data
    valid = box(b'ftyp', b'isom') + box(b'mdat', b'frames') + box(b'moov', b'index')
    (root / 'scene.tmp.mp4').write_bytes(valid)
    (root / 'pilot.wav').write_bytes(b'voice sample')
    (root / 'render.log').write_text('Renderer diagnostics')
    (root / 'empty.mp3').write_bytes(b'')
    (root / 'truncated.mp4').write_bytes(valid[:-5])
    (root / 'final.mp4').write_bytes(valid)

    assert json.loads(collect_deliverables(88004)) == []
    for rejected in ('scene.tmp.mp4', 'empty.mp3', 'truncated.mp4'):
        with turn_conversation('video'):
            with pytest.raises(ValueError):
                export_files(88004, ['final.mp4', rejected])
            assert export_paths() == []
        assert json.loads(collect_deliverables(88004, paths=[rejected])) == []
    with turn_conversation('video'):
        export_files(88004, ['final.mp4'])
        delivered = _parse_deliverables(collect_deliverables(88004, paths=export_paths()))
    assert delivered == [{'filename': 'final.mp4', 'bytes': valid}]


def test_read_only_chat_does_not_attach_concurrent_workspace_output(tmp_path, monkeypatch):
    from app.services.sandbox_client import collect_workspace_files, run_workspace_tool
    monkeypatch.setenv('WORKSPACES_DIR', str(tmp_path))
    monkeypatch.setenv('WORKSPACE_ALLOW_LOCAL_RUN', '1')
    monkeypatch.delenv('SANDBOX_URL', raising=False)

    async def run():
        with turn_conversation('writer'):
            await run_workspace_tool('workspace_write', {'path': 'memo.csv', 'content': 'writer\nA\n'}, 8765)
            with turn_conversation('reader'):
                assert await collect_workspace_files(8765, 0) == []
            assert [f['filename'] for f in await collect_workspace_files(8765, 0)] == ['memo.csv']

    asyncio.run(run())


def test_two_writing_chats_keep_same_named_outputs_separate(tmp_path, monkeypatch):
    from app.services.sandbox_client import collect_workspace_files, run_workspace_tool
    from app.services.workspace_fs import chat_workspace, scoped_workspace
    monkeypatch.setenv('WORKSPACES_DIR', str(tmp_path))
    monkeypatch.setenv('WORKSPACE_ALLOW_LOCAL_RUN', '1')
    monkeypatch.delenv('SANDBOX_URL', raising=False)

    async def reply(chat, marker):
        with turn_conversation(chat), scoped_workspace(chat_workspace(8765, chat)):
            await run_workspace_tool('workspace_write', {'path': 'result.csv', 'content': f'id\n{marker}\n'}, 8765)
            await asyncio.sleep(0)
            return [file['bytes'] for file in await collect_workspace_files(8765, 0)]

    async def run():
        assert await asyncio.gather(reply('a', 11), reply('b', 22)) == [[b'id\n11\n'], [b'id\n22\n']]

    asyncio.run(run())


def test_existing_product_keeps_legacy_workspace(tmp_path, monkeypatch):
    from app.services.workspace_fs import chat_workspace
    monkeypatch.setenv('WORKSPACES_DIR', str(tmp_path))
    product_id = 'a' * 24
    scope = chat_workspace(8765, 'a')
    control = tmp_path / '.product-control' / 'u8765'
    control.mkdir(parents=True)
    (control / f'{product_id}.json').write_text('{}', encoding='utf-8')
    assert chat_workspace(8765, 'a', [product_id]) is None
    assert chat_workspace(8765, 'b', []) != scope


@pytest.mark.parametrize('kind,expected', [('extract_text','glm-5.3-flash'), ('classify','glm-5.3-flash'), ('file_operation','glm-5.3-flash'), ('small_edit','glm-5.3-flash')])
def test_semantic_stage_uses_live_economy_workers(monkeypatch, kind, expected):
    monkeypatch.delenv('ORCHESTRATOR_ECONOMY_WORKERS', raising=False)
    monkeypatch.setattr(dr, '_employee_models', lambda uid: list(dr.MODEL_POOL))
    item = {'role': 'Исполнитель', 'task': 'Выполни ограниченный этап', 'model': 'gpt-6-luna', 'work_kind': kind}
    result = dr._clamp_employee_plan({'new_employees': [item]}, 1, 'Обработай входные данные')
    assert result['new_employees'][0]['model'] == expected


def test_glm_is_not_given_visual_or_expert_work(monkeypatch):
    monkeypatch.setattr(dr, '_employee_models', lambda uid: list(dr.MODEL_POOL))
    employee = {'role': 'Чтение', 'task': 'Извлеки поля', 'model': 'gpt-6-luna', 'work_kind': 'extract_text'}
    result = dr._clamp_employee_plan({'new_employees': [employee]}, 1, 'Посмотри фото', has_images=True)
    assert result['new_employees'][0]['model'] != 'glm-5.3-flash'
    employee['model'] = 'gpt-6-sol'
    result = dr._clamp_employee_plan({'new_employees': [employee]}, 1, 'Проверь архитектуру и безопасность сервера')
    assert result['new_employees'][0]['model'] == 'gpt-6-sol'


@pytest.mark.parametrize('mode,tier,expected', [
    ('director', 'pro', 200), ('turbo-smart', 'proplus', 200), ('turbo-smart', 'pro', 413),
])
def test_agent_upload_streams_original_and_enforces_tier(tmp_path, monkeypatch, mode, tier, expected):
    from fastapi import HTTPException
    from app.services.workspace_fs import read

    original = b'amount,currency\n' + b'10,USD\n' * 1_300_000 + b'42,EUR\n'
    stored = []

    class BoundedUpload(UploadFile):
        async def read(self, size=-1):
            assert size == 1024 * 1024
            return await super().read(size)

    async def subscription(_): return {'tier': tier}
    async def save_message(*args, **kwargs):
        stored.append(kwargs['attachment'])
        return {'attachment': stored[-1]}

    monkeypatch.setattr(documents.repo, 'get_subscription', subscription)
    monkeypatch.setattr(documents.repo, 'add_message', save_message)
    monkeypatch.setattr(documents, 'get_settings', lambda: NS(UPLOAD_DIR=tmp_path))
    request = Request({'type': 'http', 'headers': []})
    upload = BoundedUpload if expected == 200 else UploadFile
    file = upload(io.BytesIO(original), filename='big.csv', size=len(original))
    monkeypatch.setattr(documents, 'MAX_ATTACHMENT_BYTES', 32)
    if expected == 413:
        with pytest.raises(HTTPException) as caught:
            asyncio.run(documents.upload_document(request, file, 'chat', 'owner', agent_mode=mode))
        assert caught.value.status_code == expected and not stored
        return
    result = asyncio.run(documents.upload_document(request, file, 'chat', 'owner', agent_mode=mode))
    assert result['ok'] and stored[0]['large_source']
    path = tmp_path / stored[0]['url'].removeprefix('/uploads/')
    assert path.read_bytes() == original
    conv = NS(messages=[NS(attachment=stored[0])])
    monkeypatch.setattr(manager, 'conversation_for_turn', lambda uid: conv)
    monkeypatch.setattr(manager, '_attachment_disk_path', lambda item: path)
    monkeypatch.setenv('WORKSPACES_DIR', str(tmp_path / 'workspaces'))
    imported = json.loads(import_attachment(88001, 'big.csv'))
    assert imported['size'] == len(original)
    assert '1300002|42,EUR' in read(88001, imported['path'], 1300002, 1300002)



def test_read_original_pdf_end_and_scanned_page(tmp_path, monkeypatch):
    import fitz
    import document_parser
    from app.services import document_ranges

    path = tmp_path / 'large.pdf'
    with fitz.open() as doc:
        for _ in range(1240):
            doc.new_page()
        doc[1239].insert_text((40, 40), 'LAST-PAGE-1240')
        doc.save(path)
    monkeypatch.setattr(document_ranges, 'original_file', lambda *_: path)

    ocr_calls = []
    async def ocr(image, user_id):
        assert image.startswith(b'\x89PNG') and user_id == 1
        ocr_calls.append(user_id)
        return 'SCAN-RESULT'

    monkeypatch.setattr(document_parser, '_ocr_image_via_openai', ocr)
    result = asyncio.run(document_ranges.read_original_range(
        1, path.name, {'start_page': 1239, 'end_page': 1240}, indexed=True,
    ))
    assert '1239 из 1240 (OCR)' in result and 'SCAN-RESULT' in result
    assert '1240 из 1240' in result and 'LAST-PAGE-1240' in result
    assert asyncio.run(document_ranges.read_original_range(
        1, path.name, {'end_page': 1240, 'start_page': 1239}, indexed=True,
    )) == result
    assert ocr_calls == [1]
    assert asyncio.run(document_ranges.read_original_range(1, path.name, {'query': 'text'}, indexed=True)) is None


def test_read_original_workbook_sheet_and_zip_catalog(tmp_path, monkeypatch):
    import zipfile
    from openpyxl import Workbook
    from app.services import document_ranges

    monkeypatch.setattr(document_ranges, 'original_file', lambda _, name: tmp_path / name)
    book = Workbook(write_only=True)
    sheet = book.create_sheet('Data')
    for i in range(1200):
        sheet.append([i, 'end' if i == 1199 else None])
    book.save(tmp_path / 'workbook.xlsx')
    result = asyncio.run(document_ranges.read_original_range(
        1, 'workbook.xlsx', {'sheet': 'Data', 'start_line': 1200}, indexed=False,
    ))
    assert '1200 | 1199 | end' in result
    with zipfile.ZipFile(tmp_path / 'archive.zip', 'w') as archive:
        archive.writestr('nested/last.txt', 'hello')
    result = asyncio.run(document_ranges.read_original_range(1, 'archive.zip', {}, indexed=False))
    assert 'nested/last.txt (5' in result


def test_docx_reads_requested_paragraph(tmp_path, monkeypatch):
    from docx import Document
    from app.services import document_ranges

    path = tmp_path / 'document.docx'
    doc = Document()
    doc.add_paragraph('First paragraph')
    doc.add_paragraph('LAST-DOCX-PARAGRAPH')
    doc.save(path)
    monkeypatch.setattr(document_ranges, 'original_file', lambda *_: path)
    result = asyncio.run(document_ranges.read_original_range(
        1, path.name, {'start_line': 2, 'end_line': 2}, indexed=False,
    ))
    assert '2 | LAST-DOCX-PARAGRAPH' in result and 'First paragraph' not in result


def test_document_tool_reads_requested_range_without_loading_index(tmp_path, monkeypatch):
    from app.services import document_ranges
    from computer_tools import run_computer_tool

    path = tmp_path / 'report.txt'
    path.write_text('first line\noriginal second line', encoding='utf-8')
    index_reads = []

    def original(user, filename):
        assert filename == path.name
        if user != 1:
            raise ValueError('Недоступно')
        return path

    def indexed(user):
        index_reads.append(user)
        return [{'filename': path.name, 'content': 'indexed report'}]

    monkeypatch.setattr(document_ranges, 'original_file', original)
    monkeypatch.setattr(manager, 'get_documents', indexed)
    args = {'filename': path.name, 'start_line': 2, 'end_line': 2}
    assert asyncio.run(run_computer_tool('read_chat_document', args, 1)) == '2 | original second line'
    assert 'Недоступно' in asyncio.run(run_computer_tool('read_chat_document', args, 2))
    assert not index_reads
    assert 'indexed report' in asyncio.run(
        run_computer_tool('read_chat_document', {'filename': path.name, 'query': 'report'}, 1)
    )
    assert index_reads == [1]


def test_range_cache_checks_access_and_replaced_file(tmp_path, monkeypatch):
    from app.services import document_ranges

    path = tmp_path / 'note.txt'
    path.write_text('rev 1', encoding='utf-8')
    original = []

    def resolve(user_id, filename):
        original.append((user_id, filename))
        if user_id != 1:
            raise ValueError('Недоступно')
        return path

    monkeypatch.setattr(document_ranges, 'original_file', resolve)

    def read(user):
        return asyncio.run(document_ranges.read_original_range(user, path.name, {}, indexed=False))

    assert read(1) == '1 | rev 1'
    assert read(1) == '1 | rev 1'
    with pytest.raises(ValueError, match='Недоступно'):
        read(2)
    updated = tmp_path / 'new.txt'
    updated.write_text('rev 2', encoding='utf-8')
    updated.replace(path)
    assert read(1) == '1 | rev 2'
    assert len(original) == 4
