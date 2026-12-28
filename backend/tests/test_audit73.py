import asyncio,io
import pytest
from app.services.turn_checks import video_job, checks
from app.services.request_intent import reverse_image_requested
from app.services.reply_cleanup import clean_reply
from app.services.deliverable_contract import plausible_document,requested_formats,missing_formats

@pytest.mark.parametrize('task',['Сделай видео из фото','создай короткий ролик','Сгенерируй видео с пульсацией'])
def test_video(task):
    assert video_job(task)
    import studio_router
    assert asyncio.run(studio_router.get_image_response([],task,1,None)) is None

@pytest.mark.parametrize('task',['создай обложку для видео','не делай видео','сделай сценарий ролика','сделай превью видео'])
def test_not_video(task):
    assert not video_job(task)

@pytest.mark.parametrize('task',['из какого патента взята картинка?', 'Откуда это фото?', 'Кто автор этой картинки?'])
def test_source(task):
    assert reverse_image_requested(task)

def test_standard():
    assert '[NUMBER]' not in clean_reply('ГОСТ [NUMBER] [URL]')
    assert clean_reply('' + chr(96)+'ГОСТ [NUMBER]'+chr(96)).strip()==chr(96)+'ГОСТ [NUMBER]'+chr(96)

def test_step():
    assert not plausible_document('a.stp',b'')
    assert not plausible_document('a.step',b'ISO-10303-21;DATA;ENDSEC;END-ISO-10303-21;')
    assert plausible_document('a.stp',b'ISO-10303-21;DATA;#1 = ADVANCED_FACE();ENDSEC;END-ISO-10303-21;')
    assert missing_formats(requested_formats('сохрани модель в STEP'),['part.brep'])

def test_docx():
    from docx import Document
    doc=Document()
    for expected in [False,True]:
        if expected:doc.add_paragraph('Текст')
        b=io.BytesIO()
        doc.save(b)
        assert plausible_document('x.docx',b.getvalue()) == expected

def test_image():
    from PIL import Image
    b=io.BytesIO()
    Image.new('RGB',(16,16)).save(b,'PNG')
    assert plausible_document('test.png',b.getvalue())
    assert not plausible_document('test.jpg',b.getvalue())

def test_early_disconnect():
    from app.api.chat import chat_websocket,WebSocketDisconnect
    class Socket:
        async def accept(self):pass
        async def receive_text(self):raise WebSocketDisconnect()
    asyncio.run(chat_websocket(Socket()))

@pytest.mark.parametrize('task,expected',[('Сократи доклад до 5 минут','600'),('ошибка открытия','гипотез'),('конспект по PDF','OCR'),('расчёт трения','размерности'),('продолжай','пропуска')])
def test_review(task,expected):
    assert expected in checks(task)


def test_no_dummy_source():
    from app.services.reply_cleanup import has_placeholder_link
    assert has_placeholder_link('[данные](https://example.com/plans)')

def test_remove_caption(monkeypatch):
    import studio_router as sr
    import canvas_intent as ci
    async def render(*args,source_images):
        assert source_images==[b'image']
        return 'edited'
    monkeypatch.setattr(ci,'target_for_turn',lambda uid:None)
    monkeypatch.setattr(sr,'_chat_image_bytes',lambda *a,**kw:[])
    monkeypatch.setattr(sr,'_last_reply_image',lambda uid:b'image')
    monkeypatch.setattr(sr,'_run_image_studio',render)
    assert asyncio.run(sr.get_image_response([], 'Убери надпись с обложки',1,None)) == 'edited'
