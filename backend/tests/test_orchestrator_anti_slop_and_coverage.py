import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
BOT_CORE = BACKEND / "app" / "bot_core"
if str(BOT_CORE) not in sys.path:
    sys.path.insert(0, str(BOT_CORE))

from app.services.answer_quality import ANSWER_QUALITY_RULES, COMPACT_ANSWER_RULES
from app.services.autonomy import _visual_design, product_employee
from studio.design_review import site_review


def test_site_review_flags_stub_copy_and_external_images():
    lorem = "<html><body><h1>Сервис</h1><p>Lorem ipsum dolor sit amet</p></body></html>"
    assert "текст-заглушка" in site_review("Сделай сайт сервиса", lorem)

    wip = "<html><body><h1>Каталог</h1><p>Раздел в разработке</p></body></html>"
    assert "текст-заглушка" in site_review("Сделай портал", wip)

    ext_img = '<html><body><h1>Студия</h1><img src="https://cdn.example.com/hero.jpg" alt="hero"></body></html>'
    assert "внешние ссылки" in site_review("Сделай сайт студии", ext_img)

    clean = '<html><body><h1>Пекарня</h1><img src="assets/bread.webp" alt="Хлеб"><p>Свежая выпечка каждое утро.</p></body></html>'
    assert site_review("Сделай сайт пекарни", clean) == ""


def test_site_review_respects_explicit_brief_exceptions():
    lorem = "<html><body><h1>Макет</h1><p>Lorem ipsum dolor sit amet</p></body></html>"
    assert "текст-заглушка" not in site_review("Сделай макет с текстом lorem ipsum", lorem)

    ext_img = '<html><body><h1>Витрина</h1><img src="https://cdn.example.com/photo.jpg" alt="photo"></body></html>'
    assert "внешние ссылки" not in site_review("Подключи внешние картинки с CDN", ext_img)


def test_autonomy_includes_anti_slop_and_strict_smoke_rules():
    design = _visual_design("Сделай полноценный портал с каталогом и поиском")
    assert "Анти-нейрослоп" in design
    assert "Lorem ipsum" in design

    build = product_employee(
        "Сделай интерактивный трекер задач",
        {"product_id": "abc123", "path": "products/abc123", "stack": "react"},
        [],
    )["task"]
    assert "console.error" in build
    assert "naturalWidth=0" in build
    assert "localStorage" in build


def test_answer_quality_enforces_complete_direct_coverage():
    assert "дальше доделайте сами" in ANSWER_QUALITY_RULES
    assert "подвопросы" in ANSWER_QUALITY_RULES
    assert "дальше доделайте сами" in COMPACT_ANSWER_RULES
    assert "подвопрос" in COMPACT_ANSWER_RULES
