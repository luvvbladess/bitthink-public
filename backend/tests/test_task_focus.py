from app.config import get_settings
from app.services.task_focus import focus, PLAN
from app.services.autonomy import product_employee
from app.services.product_factory import _static_build
from studio.design_review import site_review, SITE_DIRECTION
from studio.design_skills import visual_build


def test_source_excerpt():
    text = "Сделай сервис. " + "Описание. " * 400 + "Не меняй логотип. " + "Описание. " * 400 + "Только HTML."
    short = focus(text)
    assert len(short) <= 1800 and short.startswith("Сделай сервис")
    assert short.endswith("Только HTML.") and "Не меняй логотип." in short
    assert focus("Оставь сетку") == "Оставь сетку"


def test_intent_and_handoff():
    assert not visual_build("Открой сайт и найди номер")
    for task in ["Напиши сайт для записи", "Build a website for bookings", "Собери интернет-магазин"]:
        assert visual_build(task)
        brief = product_employee(task, {"gates": {}}, [])["task"]
        assert PLAN in brief and SITE_DIRECTION in brief and "#d9f16d" not in brief
        stage = product_employee(task, dict(product_id="x", path="test", stack="static"), [])["task"]
        assert task in stage and SITE_DIRECTION in stage and "Последняя правка" in stage


def test_repetition_and_requested_style():
    row = "<section>" + "<article><h3>Название</h3><p>Описание</p></article>" * 3 + "</section>"
    assert site_review("Сайт студии", row * 2)
    assert not site_review("Каталог", row * 2)
    assert not site_review("Сайт", row)
    labels = "<small>01 / Введение</small><h2>A</h2><small>02 / О нас</small><h2>B</h2>"
    assert site_review("Сайт", labels)


def test_build_feedback(tmp_path):
    page = tmp_path / "index.html"
    page.write_text('<a href="#missing">Заказ</a>')
    assert "без цели" in _static_build(tmp_path)["output"]
    page.write_text('<a href="#order">Заказ</a><div id="order"></div>')
    assert "без цели" not in _static_build(tmp_path)["output"]
    assert not site_review("", '<script>start()</script><a href="#route">App</a>')
