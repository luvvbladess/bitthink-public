import asyncio
import base64
import json
from unittest.mock import AsyncMock

from app.services import pdf_translation as translation
from app.services.desktop_context import desktop_capabilities, desktop_executor


def test_named_pdf_translation_request():
    assert translation.request('Выполни перевод файла JBD_BMS_Tools_instructions.pdf на русский язык, результат сохрани в файле с разметкой Markdown') == 'JBD_BMS_Tools_instructions.pdf'
    assert translation.request('Как перевести sample.pdf на русский в Markdown?') is None
    assert translation.request('Переведи страницы 2–3 sample.pdf на русский и сохрани в Markdown') is None


def test_desktop_translation_delivers_one_complete_markdown(monkeypatch):
    import openai_client

    calls = []

    async def call(tool, args):
        calls.append(tool)
        if tool == 'workspace_read':
            n = args['start_line']
            return f'[PDF: 2 страниц; показаны {n}–{n}. Текстовый слой.]\nСтраница {n}:\nPage {n}\n'
        return json.dumps({'page': args['page'], 'mime': 'image/png',
                           'image_base64': base64.b64encode(b'image').decode()})

    async def generate(messages, **kwargs):
        assert kwargs['image_base64'] and not kwargs['use_tools']
        return 'Шаг ' + messages[-1]['content'][-1] + '\n' + translation._MARK, [], '', []

    monkeypatch.setattr(openai_client, 'get_chat_response', generate)
    executor = desktop_executor.set(call)
    caps = desktop_capabilities.set(frozenset({'pdf_visual_v1'}))
    try:
        _, files, *_ = asyncio.run(translation.respond('source.pdf', 1, 'gpt-6-sol', AsyncMock()))
    finally:
        desktop_executor.reset(executor)
        desktop_capabilities.reset(caps)
    assert len(files) == 1 and files[0]['filename'] == 'source-ru.md'
    assert files[0]['bytes'].decode() == '## Страница 1\n\nШаг 1\n\n## Страница 2\n\nШаг 2\n'
    assert calls.count('desktop_image_read') == 2
    assert set(calls) == {'workspace_read', 'desktop_image_read'}


def test_incomplete_fragment_is_retried_and_not_delivered(monkeypatch):
    import openai_client
    from app.services import file_exchange

    provider = AsyncMock(return_value=('Оборванный текст', [], '', []))
    monkeypatch.setattr(openai_client, 'get_chat_response', provider)
    monkeypatch.setattr(file_exchange, 'original_file', lambda *_: 'source.pdf')
    monkeypatch.setattr(translation, '_cloud_page', lambda path, page: ('Page 1', None, 'image/png') if page else 1)
    answer, files, *_ = asyncio.run(translation.respond('source.pdf', 1, 'gpt-6-sol', AsyncMock()))
    assert not files and 'страницы 1' in answer
    assert provider.await_count == 2
