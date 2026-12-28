import json
import re
import sys
from types import SimpleNamespace

import pytest

from app.services import acrobat_edit
from app.services.desktop_context import desktop_capabilities, desktop_executor, desktop_work_context


def test_acrobat_intent_and_attachment_selection():
    command = 'Открой файл (.pdf) в AdobeAcrobat и замени через Acrobat.'
    assert not acrobat_edit.requested(command)
    assert acrobat_edit.requested(command + ' Замени в тексте СУБВ на УОБВ')
    assert acrobat_edit.requested('Открой файл (.pdf) в AdobeAcrobat и замени через функцию "Редактирование PDF" в тексте СУБВ на УОБВ')
    assert not acrobat_edit.requested('Как в Акробате заменить СУБВ на УОБВ?')
    ref = 'attachment://pdf-id'
    meta = {'name': 'Тестовый PDF.pdf', 'path': ref}
    cache = r'C:\Cache\receipt.pdf'
    context = '\n' + json.dumps([{**meta, 'local_cache_path': cache}]) + '\nРесурсы ПК'
    assert acrobat_edit._source(command, json.dumps(meta), context) == (ref, cache)
    assert acrobat_edit._source(command, json.dumps(meta), '') == (ref, '')


@pytest.mark.asyncio
@pytest.mark.parametrize('saved, expected', [('УОБВ, далее', True), ('СУБВ, далее', False),
                                            ('УОБВ, изменено', False)])
async def test_acrobat_publishes_only_verified_pdf(monkeypatch, saved, expected):
    calls = []
    stem = ''
    original_path = 'sample.pdf'
    screenshot = r'C:\Temp\crop.png'
    attachment = r'C:\Project\result.pdf'

    async def call(name, args):
        nonlocal stem, attachment
        calls.append((name, args))
        if name == 'workspace_read':
            body = 'СУБВ, далее' if args['path'] == original_path else saved
            return f'[PDF: 1 страниц; показаны 1–1.]\nСтраница 1:\n{body}\n'
        if name == 'desktop_run_command':
            if 'Start-Process' in args['command']:
                stem = re.search(r'Acrobat-[a-f0-9]+', args['command'])[0]
                return json.dumps({'path': rf'C:\Temp\{stem}.pdf', 'title': stem, 'window': 42})
            attachment = rf'C:\Project\Исправлено-{stem}.pdf'
            return json.dumps({'path': attachment})
        if name == 'desktop_capture':
            return json.dumps({'path': screenshot, 'title': stem})
        if name == 'desktop_register_result':
            assert args['path'] == attachment
            return json.dumps({'path': attachment, 'verification': 'file_exists_only'})
        return 'ok'

    async def model(*args, **kwargs):
        scoped = desktop_executor.get()
        assert await scoped('desktop_capture', {'window': 17}) != 'ok'
        assert 'path' in json.loads(await scoped('desktop_capture', {'window': 42}))
        assert await scoped('desktop_image_read', {'path': r'C:\Secret\other.png'}) != 'ok'
        assert await scoped('desktop_image_read', {'path': screenshot}) == 'ok'
        assert await scoped('desktop_pointer', {'window': 42, 'action': 'type_text', 'value': 'УОБВ'}) == 'ok'

    async def status(label):
        assert label

    monkeypatch.setitem(sys.modules, 'openai_client', SimpleNamespace(get_chat_response=model))
    token = desktop_executor.set(call)
    caps = desktop_capabilities.set(acrobat_edit._TOOLS | {'desktop_register_result'})
    context = desktop_work_context.set('')
    try:
        result, *_ = await acrobat_edit.edit('В Adobe Acrobat замени СУБВ на УОБВ в sample.pdf', 1, 'sol', status)
        assert ('В Acrobat заменил' in result) is expected
        assert sum(name == 'desktop_register_result' for name, _ in calls) == int(expected)
        assert sum(name == 'desktop_run_command' for name, _ in calls) == (2 if expected else 1)
    finally:
        desktop_executor.reset(token)
        desktop_capabilities.reset(caps)
        desktop_work_context.reset(context)
