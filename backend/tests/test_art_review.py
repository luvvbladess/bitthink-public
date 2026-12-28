import asyncio
from io import BytesIO

import pytest
from pptx import Presentation
from studio import art_review
from studio.render_pptx import render_deck_pptx
from studio.schema import normalize_spec, StudioSpecError


def _spec():
    return {'kind': 'deck', 'title': 'Миниатюра', 'slides': [{
        'layout_id': 'composed', 'background': '#FFFAF1',
        'elements': [
            {'type':'polygon', 'x':10,'y':20,'w':30,'h':50,'points':[[0,0],[100,0],[50,100]],'fill':'#A11111'},
            {'type':'text','x':42,'y':16,'w':50,'h':40,'size':34,'bold':False,
             'font':'Times New Roman','align':'right','color':'#133333','text':'Слово'},
        ],
    }]}


def test_native_typography_and_vector():
    slide = Presentation(BytesIO(render_deck_pptx(normalize_spec(_spec())))).slides[0]
    assert str(slide.background.fill.fore_color.rgb) == 'FFFAF1'
    assert str(slide.shapes[0].fill.fore_color.rgb) == 'A11111'
    p = slide.shapes[1].text_frame.paragraphs[0]
    assert p.runs[0].font.name == 'Times New Roman'
    assert p.runs[0].font.size.pt == 34
    assert str(p.runs[0].font.color.rgb) == '133333'
    assert p.alignment == 3


def test_bad_points_are_rejected():
    spec = _spec()
    spec['slides'][0]['elements'][0]['points'][1] = [101,0]
    with pytest.raises(StudioSpecError):
        normalize_spec(spec)


def test_second_pass_reviews_changed_pixels_without_mutating_sources(monkeypatch):
    spec = normalize_spec(_spec())
    seen = []
    def render(input_spec):
        copy = input_spec['slides'][0]['elements'][1]
        assert copy['text'] == 'Слово'
        seen.append(copy['x'])
        return [copy['x']], [b'test']
    monkeypatch.setattr(art_review, '_render', render)
    monkeypatch.setattr(art_review, '_sheet', lambda pages: 'image')
    async def critique(*args):
        return {'ok':len(seen)>1, 'changes':[] if len(seen)>1 else [
            {'page':0, 'element':1, 'x':46, 'text':'replace'}]}
    monkeypatch.setattr(art_review, '_critique', critique)
    assert asyncio.run(art_review.review_artifact(spec,'brief',1)) == ([46],True)
    assert seen == [42,46]
    assert spec['slides'][0]['elements'][1]['x'] == 42


def test_bad_geometry_cannot_pass():
    with pytest.raises(ValueError):
        art_review._apply(_spec()['slides'],[{'page':0,'element':1,'x':59}])


def test_browser_html_isolated(monkeypatch):
    from app.services import page_shot
    from pathlib import Path
    from urllib.parse import urlparse
    from urllib.request import url2pathname
    def inspect(url):
        wrapper = Path(url2pathname(urlparse(url).path)).read_text(encoding='utf8')
        assert 'sandbox=""' in wrapper
        assert 'default-src' in wrapper
        assert '<script>' not in wrapper
        assert wrapper.count('</iframe>') == 1
        return 'ok'
    monkeypatch.setattr(page_shot,'_frames',inspect)
    assert page_shot.static_preview('"></iframe><script>alert()</script>') == 'ok'


def test_html_review_preserves_large_embedded_assets(monkeypatch):
    html='<html><head></head><body><img src="data:image/png;base64,'+'A'*250000+'"></body></html>'
    async def review(*args):
        assert len(args[2]) < 200
        return {'ok':True,'css':''} if '<style>' in args[2] else {'ok':False,'css':'body{color:red}'}
    monkeypatch.setattr(art_review,'_critique',review)
    revised, checked = asyncio.run(art_review.review_css(html,'brief','slides',1))
    assert checked and revised.replace('<style>body{color:red}</style>','') == html


def test_board_and_deck_are_distinct():
    from studio_router import _wants_infographic
    assert _wants_infographic("Собери инфографику PNG")
    assert _wants_infographic("Нужна инфографика")
    assert not _wants_infographic("Сделай презентацию в PPTX с инфографикой")


def test_complex_drawing_is_not_silently_truncated():
    spec = _spec()
    spec['slides'][0]['elements'] *= 14
    assert len(normalize_spec(spec)['slides'][0]['elements']) == 28
    spec['slides'][0]['elements'] *= 2
    with pytest.raises(StudioSpecError):
        normalize_spec(spec)


def test_thin_data_ticks_in_board_and_deck():
    from PIL import Image
    from studio.render_board import render_board_png
    ticks = [{'type': 'rect', 'x': x, 'y': 10, 'w': .25, 'h': 3, 'fill': '#000000'} for x in [20, 22]]
    board = normalize_spec(dict(kind='infographic', layout_id='composed', theme={'bg':'#FFFFFF'}, elements=ticks))
    image = Image.open(BytesIO(render_board_png(board)))
    assert image.getpixel((385,112)) == (0,0,0)
    assert image.getpixel((402,112)) == (255,255,255)
    spec = _spec()
    spec['slides'][0]['elements'] = ticks
    deck = Presentation(BytesIO(render_deck_pptx(normalize_spec(spec))))
    assert deck.slides[0].shapes[0].width / deck.slide_width == pytest.approx(.0025, abs=.000001)
