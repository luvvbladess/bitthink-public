import asyncio
import base64
from io import BytesIO
from types import SimpleNamespace
from zipfile import ZipFile

import pytest
from PIL import Image
from pptx import Presentation
from pptx.util import Inches

from app.services.pptx_image_revision import image_revision_requested, revise_deck


def image(color):
    buffer = BytesIO()
    Image.new('RGB', (480, 320), color).save(buffer, 'PNG')
    return buffer.getvalue()


def deck():
    presentation = Presentation()
    for number in range(5):
        slide = presentation.slides.add_slide(presentation.slide_layouts[5])
        slide.shapes.title.text = f'Слайд {number + 1}'
        slide.shapes.add_picture(BytesIO(image((number, 20, 30))), Inches(1), Inches(2), Inches(4))
    buffer = BytesIO()
    presentation.save(buffer)
    return buffer.getvalue()


@pytest.mark.parametrize(('text', 'expected'), [
    ('Вот презентация, пять слайдов. Улучши её, доработай, улучши картинки.', True),
    ('Сделай картинки в PPTX более фотореалистичными', True),
    ('Как улучшить картинки в презентации?', False),
    ('Улучши текст слайдов, картинки оставь как есть', False),
    ('Улучши презентацию, но не меняй картинки', False),
])
def test_image_revision_intent(text, expected):
    assert image_revision_requested(text) is expected


@pytest.mark.parametrize('failed', [False, True])
def test_revises_reference_images_in_existing_deck_without_rewriting_slides(monkeypatch, failed):
    import openai_client
    from app.billing import quota

    calls = []
    refunds = []
    monkeypatch.setattr(quota, 'assert_can_generate_image', lambda _: None)
    monkeypatch.setattr(quota, 'refund_images', lambda _user, count: refunds.append(count))

    async def edit(reference, prompt, *, size, quality):
        assert b'PNG' in reference[:8]
        assert 'фотореалистичными' in prompt
        assert size == 'auto' and quality == 'high'
        calls.append(reference)
        if failed and len(calls) == 1:
            return None, 'fixture provider failure'
        return 'data:image/png;base64,' + base64.b64encode(image('blue')).decode(), None

    async def report(_text):
        pass

    monkeypatch.setattr(openai_client, 'edit_image', edit)
    original = deck()
    result, changed, total = asyncio.run(revise_deck(original, 'Сделай картинки фотореалистичными', 7, report))
    assert len(set(calls)) == total == 5
    assert changed == (4 if failed else 5)
    assert refunds == ([1] if failed else [])
    with ZipFile(BytesIO(original)) as start, ZipFile(BytesIO(result)) as end:
        assert start.namelist() == end.namelist()
        differences = [name for name in start.namelist() if start.read(name) != end.read(name)]
        assert len(differences) == changed
        assert all(name.startswith('ppt/media/') for name in differences)
    assert [slide.shapes.title.text for slide in Presentation(BytesIO(result)).slides] == [
        f'Слайд {number + 1}' for number in range(5)
    ]


def test_chat_uses_the_uploaded_deck_and_delivers_a_separate_pptx(monkeypatch, tmp_path):
    from handlers import core
    from app.services import pptx_image_revision

    original = tmp_path / 'plan.pptx'
    original.write_bytes(deck())
    task = 'Доработай презентацию, сделай картинки более фотореалистичными.'
    messages = [
        SimpleNamespace(role='user', attachment={'name': 'План.pptx', 'url': '/uploads/plan.pptx'}),
        SimpleNamespace(role='user', attachment=None),
    ]
    manager = core.conversation_manager
    monkeypatch.setattr(manager, 'get_user_model', lambda _: 'auto')
    monkeypatch.setattr(manager, 'get_user_reasoning_effort', lambda _: 'none')
    monkeypatch.setattr(manager, 'get_subscription', lambda _: {'tier': 'creator'})
    monkeypatch.setattr(manager, 'conversation_for_turn', lambda _: SimpleNamespace(messages=messages))
    monkeypatch.setattr(manager, '_attachment_disk_path', lambda attachment: original)

    async def revise(raw, prompt, user, report):
        assert raw == original.read_bytes()
        assert prompt == task and user == 7
        return raw, 5, 5

    monkeypatch.setattr(pptx_image_revision, 'revise_deck', revise)
    answer, files, _, _ = asyncio.run(core.get_smart_response(7, task, [], None))
    assert '5 из 5' in answer
    assert files[0]['filename'] == 'План — улучшенные иллюстрации.pptx'


def test_desktop_tool_returns_a_pptx_to_the_project(monkeypatch):
    import json
    from app.services import desktop_apps, pptx_image_revision
    from app.services.desktop_context import desktop_capabilities, desktop_mode

    raw = deck()
    encoded = base64.b64encode(raw).decode()

    async def local(name, args):
        if name == 'desktop_read_pptx_source':
            assert args == {'path': 'attachment://plan'}
            return json.dumps({'data': encoded})
        assert name == 'desktop_save_pptx_revision'
        assert args == {'path': 'revised.pptx', 'data': encoded}
        return json.dumps({'path': args['path'], 'bytes': len(raw)})

    async def revise(source, prompt, user, report):
        assert source == raw and 'картинки' in prompt
        return raw, 4, 5

    monkeypatch.setattr(desktop_apps, 'local_tool', local)
    monkeypatch.setattr(pptx_image_revision, 'revise_deck', revise)
    mode_token = desktop_mode.set('director')
    caps_token = desktop_capabilities.set(frozenset({'desktop_revise_pptx_images'}))
    try:
        result = json.loads(asyncio.run(desktop_apps.run_desktop_app('desktop_revise_pptx_images', {
            'source_path': 'attachment://plan', 'output_path': 'revised.pptx', 'prompt': 'Улучши картинки',
        }, 7)))
    finally:
        desktop_capabilities.reset(caps_token)
        desktop_mode.reset(mode_token)
    assert result == {'path': 'revised.pptx', 'bytes': len(raw), 'illustrations_updated': 4, 'illustrations_total': 5}
