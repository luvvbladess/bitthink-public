from studio.design_review import repeated_labels
from studio.design_skills import visual_build


def test_static_site_reports_advisory_without_failing_build(tmp_path):
    from app.services.product_factory import _static_build
    (tmp_path / 'index.html').write_text(
        '<p><span>01</span> / Облик</p><h2>Портрет</h2>'
        '<p><span>02</span> / Легенда</p><h2>История</h2>', encoding='utf8')
    check = _static_build(tmp_path)
    assert check['passed'] and 'нумерация' in check['output']


def test_labels_not_navigation():
    html = ''.join(f'<p class="kicker"><span>0{i}</span> / {title}</p><h2>Текст</h2>'
                   for i, title in enumerate(['Портрет', 'Легенда'], 1))
    assert repeated_labels('Сайт про героя', html=html)
    assert not repeated_labels('Нужна нумерация разделов', html=html)
    assert not repeated_labels('', html='<nav>' + html + '</nav>')
    assert not repeated_labels('', html=html.replace(' / ', ' кг '))
    assert visual_build('напиши сайт про героя')


def test_labels_on_slides():
    slides = [{'elements':[{'type':'text', 'y':6, 'text':s}]} for s in ('01 / Глава', '02 / Итог')]
    assert repeated_labels('', slides=slides)
    assert not repeated_labels('Оформи по образцу', slides=slides)
    assert not repeated_labels('', slides=slides[:1])


def test_pptx_preserves_supplied_numbers_without_adding_its_own():
    from io import BytesIO
    from pptx import Presentation
    from studio.build import build_studio_artifact
    from studio.schema import normalize_spec
    spec = normalize_spec({'kind':'deck', 'theme_id':'noir', 'title':'Программа', 'slides':[
        {'layout_id':'title','title':'Программа'},
        {'layout_id':'stack','title':'Темы','items':['01 / Введение', 'Обсуждение', 'Вопросы']},
        {'layout_id':'closing','title':'Конец'}]})
    pptx = next(f for f in build_studio_artifact(spec, with_previews=False) if f['filename'].endswith('.pptx'))
    slide = Presentation(BytesIO(pptx['bytes'])).slides[1]
    texts = [s.text for s in slide.shapes if s.has_text_frame]
    assert '01 / Введение' in texts and 'Обсуждение' in texts
    assert not {'01', '02', '03'}.intersection(texts)
