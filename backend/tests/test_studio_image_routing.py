import asyncio

import pytest
from app.config import get_settings  # noqa: F401
from studio.html_canvas import detect_kind_explicit, resolve_studio_job, image_canvas_html, requested_image_size


def test_colloquial_presentation_creation_and_download_intent():
    from canvas_intent import canvas_request

    assert canvas_request(0, 'Сделай презу про онбординг.') == 'create'
    assert canvas_request(0, 'Сделай презу про онбординг без генерации фотографий.') == 'create'
    assert detect_kind_explicit('Сделай презу про онбординг. Дай скачиваемый результат.') == 'pptx'
    assert detect_kind_explicit('Сделай HTML-презу. Дай скачиваемый результат.') == 'slides'
    assert canvas_request(0, 'Сделай план презентации про онбординг. Только текст в чате.') is None
    assert canvas_request(0, 'Объясни, как сделать презу.') is None
    assert canvas_request(0, 'Сделай презу про онбординг, без создания файлов.') is None


KANEKI_POSTER = '''Стильный современный аниме-постер с Канеки Кеном из «Токийского гуля». Канеки в центре, портрет по пояс, слегка повёрнут к зрителю. Белые растрёпанные волосы, спокойное, но напряжённое выражение лица, чёрная одежда. Одна сторона лица освещена холодным светом, другая скрыта в глубокой тени. За спиной изгибаются алые щупальца-кагуне, добавляя композиции движения, но не закрывая лицо. Глубокий чёрный фон с лёгкой дымкой и редкими красными частицами. Контрастные чёрные, белые и кроваво-красные тона, драматичный боковой свет, выразительные тени, тонкий красный контровой свет, лёгкое плёночное зерно. Асимметричная композиция, чёткий силуэт, высокая детализация, кинематографичная атмосфера, вертикальный формат 2:3. Без текста и логотипов.
Негативный промпт:
Текст, буквы, цифры, подписи, логотипы, водяные знаки, рамка, лишние персонажи, лишние конечности или пальцы, деформированные кисти, неправильная анатомия, размытое лицо, низкая детализация, плоское освещение, блеклые цвета, перегруженный фон, обрезанная голова, лицо закрыто щупальцами, комичная улыбка, детский стиль, фотореализм.'''


@pytest.mark.parametrize('previous', ['', '<html><body>Старый сайт</body></html>', image_canvas_html('data:image/png;base64,QQ==', 'Старое фото')])
def test_pasted_descriptive_poster_starts_a_new_image_even_after_a_site_or_image(previous):
    assert detect_kind_explicit(KANEKI_POSTER) == 'image'
    assert resolve_studio_job(KANEKI_POSTER, previous) == ('image', '', False)
    assert requested_image_size(KANEKI_POSTER) == '1024x1536'


@pytest.mark.parametrize('prompt,kind', [
    ('Стильный минималистичный логотип кофейни', 'image'),
    ('Современный постер для сайта и презентации. Без текста.', 'image'),
    ('Создай сайт с аниме-постером на главной', 'landing'),
    ('Презентация с иллюстрацией аниме', 'slides'),
    ('Расскажи про современные аниме-постеры', None),
    ('Опиши картинку и её композицию', None),
    ('Стильный постер с героем.\nNegative prompt: сайт, приложение, PowerPoint', 'image'),
])
def test_output_kind_follows_the_requested_artifact_not_incidental_or_negative_words(prompt, kind):
    assert detect_kind_explicit(prompt) == kind


@pytest.mark.parametrize('prompt,size', [('Постер, 2:3', '1024x1536'), ('Картинка 3:2', '1536x1024'),
    ('Вертикальный постер', '1024x1536'), ('Квадратный портрет', '1024x1024'),
    ('Постер\nНегативный промпт: горизонтальный формат 16:9', '1024x1024')])
def test_image_dimensions_follow_positive_brief(prompt, size):
    assert requested_image_size(prompt) == size


@pytest.mark.parametrize('prompt', [KANEKI_POSTER, 'Современный постер для PowerPoint. Вертикальный формат 2:3.'])
def test_actual_studio_dispatch_uses_image_provider_preserves_negative_prompt_and_portrait_size(monkeypatch, prompt):
    import studio_router as sr
    import studio.html_canvas as hc
    import openai_client as oc
    from app.billing import quota
    calls = []
    monkeypatch.setattr(hc, 'load_previous_html', lambda uid: '<html><body>Старый сайт</body></html>')
    monkeypatch.setattr(sr, '_chat_image_bytes', lambda *args, **kwargs: [])
    monkeypatch.setattr(sr, '_image_quality', lambda uid: 'low')
    monkeypatch.setattr(quota, 'assert_can_generate_image', lambda uid: None)
    monkeypatch.setattr(quota, 'debit_images', lambda uid, count: None)
    async def forbidden(*args, **kwargs):
        raise AssertionError('A descriptive image prompt must never generate a website or run text composition')
    async def image(prompt, **kwargs):
        calls.append((prompt, kwargs))
        return 'data:image/png;base64,QQ==', None
    monkeypatch.setattr(oc, 'generate_image', image)
    monkeypatch.setattr(sr, '_run_html_studio', forbidden)
    monkeypatch.setattr(sr, '_run_pptx_studio', forbidden)
    monkeypatch.setattr(oc, 'get_chat_response', forbidden)
    result = asyncio.run(sr.get_studio_response([{'role': 'user', 'content': prompt}], prompt, 1, None))
    assert calls[0][0] == prompt and calls[0][1]['size'] == '1024x1536'
    assert len(calls) == 1
    picture = next(item for item in result[1] if str(item.get('mime_type', '')).startswith('image/'))
    page = next(item for item in result[1] if item.get('canvas'))
    assert picture['bytes'] == b'A' and picture['filename'].endswith('.png')
    assert 'data-studio-image' in page['bytes'].decode() and 'createObjectURL' in page['bytes'].decode()
    assert 'подтвердить не удалось' not in result[0]


def test_short_image_and_site_edits_keep_the_existing_artifact():
    site = '<html><body>Сайт</body></html>'
    picture = image_canvas_html('data:image/png;base64,QQ==', 'Фото')
    assert resolve_studio_job('Сделай шапку темнее', site) == ('landing', site, True)
    assert resolve_studio_job('Сделай картинку темнее', picture) == ('image', picture, True)


def test_multi_image_chat_returns_lossless_collage_and_canvas(monkeypatch):
    import studio_router as sr
    from io import BytesIO
    from PIL import Image
    from studio.multi_image import intent

    def png(color):
        out = BytesIO()
        Image.new('RGB', (48, 32), color).save(out, 'PNG')
        return out.getvalue()

    monkeypatch.setattr(sr, '_chat_image_bytes', lambda *args, **kwargs: [png('red'), png('blue')])
    prompt = 'Собери коллаж из этих фото в один ряд без перерисовки'
    answer, files, _, _ = asyncio.run(sr.get_image_response([], prompt, 1, None))
    assert 'из 2 изображений' in answer
    image = Image.open(BytesIO(files[0]['bytes']))
    colors = image.getcolors()
    assert (1536, (255, 0, 0)) in colors and (1536, (0, 0, 255)) in colors
    assert files[1]['canvas']
    assert intent('Совмести несколько изображений в одну композицию') == 'blend'
    assert intent('Сделай презентацию с коллажем на первом слайде') is None
    assert intent('Объясни, как сделать коллаж') is None


def test_composition_passes_all_current_references_in_order(monkeypatch):
    import studio_router as sr
    from unittest.mock import AsyncMock

    sources = [b'first', b'second', b'third', b'fourth', b'fifth']
    monkeypatch.setattr(sr, '_chat_image_bytes', lambda *args, **kwargs: sources)
    studio = AsyncMock(return_value=('готово', [], '', []))
    monkeypatch.setattr(sr, '_run_image_studio', studio)
    prompt = 'Совмести эти изображения в одну сцену'
    asyncio.run(sr.get_image_response([], prompt, 1, None))
    assert studio.await_args.kwargs['source_images'] == sources
    prompt = 'Собери художественный коллаж из этих фотографий'
    asyncio.run(sr.get_image_response([], prompt, 1, None))
    assert studio.await_args.kwargs['creative_collage'] is True
    assert studio.await_args.kwargs['source_images'] == sources


def test_reference_batch_outputs_separate_files_and_does_not_count_inputs(monkeypatch):
    import openai_client
    import studio_router as sr
    from app.billing import quota
    from studio.multi_image import selected_variant, variant_count

    charges, calls = [], []
    monkeypatch.setattr(quota, 'assert_can_generate_image', lambda uid: charges.append(uid))
    monkeypatch.setattr(sr, '_image_quality', lambda uid: 'low')

    async def image(images, prompt, **kwargs):
        calls.append((images, prompt))
        return 'data:image/png;base64,QQ==', None

    monkeypatch.setattr(openai_client, 'edit_image', image)
    refs = [b'first', b'second']
    prompt = 'Сгенерируй 2 варианта по референсам'
    _, files, _, _ = asyncio.run(sr._run_image_studio([], prompt, 1, None, source_images=refs))
    assert [file['filename'] for file in files] == [
        'Вариант-1.png', 'Вариант-1.html', 'Вариант-2.png', 'Вариант-2.html']
    assert len(charges) == 2
    assert all(call[0] == refs for call in calls)
    assert 'вариант №1' in calls[0][1] and 'вариант №2' in calls[1][1]
    assert variant_count('Совмести 2 изображения в одном кадре') == 1
    assert selected_variant('Добавь контраст второму варианту') == 2


def test_numbered_followup_edits_the_requested_image(monkeypatch):
    import studio_router as sr
    from unittest.mock import Mock, AsyncMock

    pick = Mock(return_value=b'second variant')
    studio = AsyncMock(return_value=('готово', [], '', []))
    monkeypatch.setattr(sr, '_last_reply_image', pick)
    monkeypatch.setattr(sr, '_run_image_studio', studio)
    asyncio.run(sr.get_image_response([], 'Сделай вариант 2 более контрастным', 1, None))
    pick.assert_called_once_with(1, 2)
    assert studio.await_args.kwargs['source_images'] == [b'second variant']


def test_small_reference_uses_supported_output_dimensions(monkeypatch):
    import openai_client as oc
    from io import BytesIO
    from PIL import Image
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    buffer = BytesIO()
    Image.new('RGB', (320, 240)).save(buffer, 'PNG')
    provider = AsyncMock(return_value=SimpleNamespace(data=[SimpleNamespace(b64_json='QQ==')]))
    monkeypatch.setattr(oc, 'client', SimpleNamespace(images=SimpleNamespace(edit=provider)))
    image, _ = asyncio.run(oc.edit_image(buffer.getvalue(), 'Добавь рамку'))
    assert image.startswith('data:image/png')
    assert provider.await_args.kwargs['size'] == '1536x1024'
