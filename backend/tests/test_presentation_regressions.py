import asyncio
from io import BytesIO


def test_powerpoint_photo_keeps_aspect_ratio_and_composed_boxes_stay_inside_canvas():
    from PIL import Image
    from pptx import Presentation
    from studio.render_pptx import render_deck_pptx

    image = BytesIO()
    Image.new('RGB', (1000, 500), '#708994').save(image, 'PNG')
    deck = Presentation(BytesIO(render_deck_pptx({'kind': 'deck', 'slides': [
        {'layout_id': 'split_visual', 'title': 'Новый процесс', 'image_bytes': image.getvalue()},
        {'layout_id': 'composed', 'elements': [
            {'type': 'rect', 'x': 99, 'y': 99, 'w': 18, 'h': 11},
        ]},
    ]})))
    picture = next(shape for shape in deck.slides[0].shapes if hasattr(shape, 'crop_left'))
    assert picture.crop_left > 0 and picture.crop_left == picture.crop_right
    visible_ratio = 1000 * (1 - picture.crop_left - picture.crop_right) / 500
    assert abs(visible_ratio - picture.width / picture.height) < .001
    for shape in deck.slides[1].shapes:
        assert shape.left + shape.width <= deck.slide_width
        assert shape.top + shape.height <= deck.slide_height


def test_presentation_uses_requested_length_and_image_slot_orientation():
    from studio.quality import target_slide_count
    from studio.images import _image_frame, collect_image_jobs

    assert target_slide_count('Сделай презентацию на 5 слайдов') == (5, 5)
    assert target_slide_count('Нужна презентация на 4 – 6 слайдов') == (4, 6)
    spec = {'kind': 'deck', 'slides': [
        {'layout_id': 'split_visual', 'image_prompt': 'Sample on a laboratory bench'},
        {'layout_id': 'metric_row', 'image_prompt': 'Unseen art'},
        {'layout_id': 'poster', 'anchor': 'bottom-left', 'image_prompt': 'A clean laboratory'},
    ]}
    assert [job for job, _ in collect_image_jobs(spec)] == ['slide-0', 'slide-2']
    assert _image_frame(spec, 'slide-0')[0] == '1024x1536'
    assert _image_frame(spec, 'slide-2')[0] == '1536x1024'
    assert 'upper right' in _image_frame(spec, 'slide-2')[1]


def test_all_mosaic_captions_are_editable_and_separate_from_photos():
    from PIL import Image
    from pptx import Presentation
    from pptx.enum.shapes import MSO_SHAPE_TYPE
    from studio.render_pptx import render_deck_pptx

    data = BytesIO()
    Image.new('RGB', (300, 180), '#67564A').save(data, 'JPEG')
    labels = ['До изменения', 'Возврат тары', 'Мойка']
    deck = Presentation(BytesIO(render_deck_pptx({'kind': 'deck', 'slides': [
        {'layout_id': 'mosaic', 'title': 'Цикл', 'tiles': [
            {'caption': label, 'image_bytes': data.getvalue()} for label in labels
        ]},
    ]})))
    shapes = deck.slides[0].shapes
    pictures = [shape for shape in shapes if shape.shape_type == MSO_SHAPE_TYPE.PICTURE]
    captions = [shape for shape in shapes if shape.has_text_frame and shape.text in labels]
    assert [caption.text for caption in captions] == labels
    assert all(caption.top > picture.top + picture.height for caption, picture in zip(captions, pictures))


def test_short_canvas_deck_accepts_its_requested_count_and_a_simple_cover():
    from studio.html_canvas import assert_slide_density
    import pytest

    html = ('<section class="slide"><h1>Кофейня без лишней упаковки</h1></section>'
            '<div class="slide-caption">Это подпись холста, а не отдельный слайд.</div>'
            '<section class="slide"><h2>Первый шаг</h2>'
            '<p>Сравните оборотную тару и бумажные стаканы по затратам на мойку и возврату.</p></section>')
    assert_slide_density(html, kind='slides', expected_count=2)
    with pytest.raises(ValueError, match='ровно 3'):
        assert_slide_density(html, kind='slides', expected_count=3)


def test_work_uses_the_specialized_route_only_for_a_single_new_deck():
    from canvas_intent import single_presentation_request

    assert single_presentation_request('Собери презентацию о кофейне в PowerPoint, приложи PPTX.')
    assert not single_presentation_request('Собери презентацию в PPTX и сохрани отчёт в PDF.')
    assert not single_presentation_request('Сделай две презентации в PowerPoint.')
    assert not single_presentation_request('Собери презентацию в PowerPoint и отправь директору.')
    assert not single_presentation_request('Проверь презентацию и поправь заголовок на слайде 2.')


def test_visual_rules_stay_thin_and_editorial_direction_respects_explicit_brief():
    from pptx import Presentation
    from studio.direction import pick_direction
    from studio.render_pptx import render_deck_pptx
    from studio.research import needs_current_web

    brief = 'Стиль журнальный. Не добавляй выдуманных цифр и статистики.'
    assert pick_direction(brief)['theme_id'] == 'editorial'
    assert not needs_current_web(brief)
    assert needs_current_web(brief + ' Найди актуальную статистику.')
    deck = Presentation(BytesIO(render_deck_pptx({'kind': 'deck', 'slides': [{
        'layout_id': 'composed', 'elements': [{'type': 'rule', 'x': 4, 'y': 6, 'w': 50, 'h': 1}],
    }]})))
    separator = deck.slides[0].shapes[0]
    assert separator.height < deck.slide_height * .006
    assert not separator.shadow.inherit


def test_legacy_search_checkpoint_respects_explicit_offline_mode(monkeypatch):
    import director_router
    import openai_client

    calls = []

    async def offline_response(*_args, **kwargs):
        calls.append(kwargs)
        return "Ответ по материалам проекта", [], "", []

    monkeypatch.setattr(openai_client, "get_chat_response", offline_response)
    result = asyncio.run(director_router._execute_employee(
        {"role": "analyst", "task": "Обобщи материалы проекта", "model": "kimi-k2.6", "web": False},
        1, [], 96303,
    ))

    assert result["status"] == "ok"
    assert calls[0]["model"] == director_router.FALLBACK_EMPLOYEE_MODEL
    assert calls[0]["force_web_search"] is False
