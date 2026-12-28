import sys
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import pytest

from app.services import autonomy, product_benchmark
from app.services.autonomy import _visual_design, product_employee
from app.services.product_strategy import is_product_request, select_stack


def test_product_benchmark_100_percent():
    report = product_benchmark.evaluate()
    assert report["passed"] == report["total"], report["cases"]


def test_anime_portal_is_product_and_selects_react():
    prompt = (
        "напиши сайт для просмотра аниме. полноценный портал. "
        "чтобы все было на русском, много озвучек и бесплатно. "
        "у сайта должен быть красивый дизайн и красивый плеер"
    )
    assert is_product_request(prompt) is True
    assert select_stack(prompt) == "react"


def test_standalone_portal_request_detected():
    assert is_product_request("сделай портал для учёта задач") is True
    assert select_stack("сделай портал для учёта задач") == "react"


@pytest.mark.parametrize(
    "prompt,expected_stack",
    [
        ("Сделай трекер привычек с календарём и статистикой", "react"),
        ("Создай канбан-доску для команды", "react"),
        ("Сделай онлайн-кинотеатр с фильтрами и избранным", "react"),
        ("Разработай сервис бронирования столиков в ресторане", "react"),
        ("Сделай сайт с рецептами, поиском, фильтрами и избранным", "react"),
        ("Создай музыкальный плеер с плейлистами", "react"),
        ("Сделай полноценный сайт для изучения английского с квизами", "react"),
        ("Сделай лендинг кофейни", "static"),
        ("Build a landing page in vanilla HTML", "static"),
        ("Создай сайт-портфолио без фреймворков", "static"),
        ("Сделай промо-страницу с фильтром цен", "static"),
        ("Сделай сайт-визитку стоматолога", "static"),
        # Python backend / bots / scrapers / CLI
        ("Сделай REST API на FastAPI", "python"),
        ("Напиши Flask-бэкенд для уведомлений", "python"),
        ("Создай Telegram бота на aiogram", "python"),
        ("Сделай парсер цен с сайтов", "python"),
        ("Напиши CLI-утилиту для сжатия фото", "python"),
        # Node.js / TS backends / realtime / Discord bots
        ("Сделай API на Express", "node"),
        ("Создай сервис на Fastify", "node"),
        ("Разработай бэкенд на NestJS", "node"),
        ("Создай WebSocket-сервер для чата", "node"),
        ("Напиши Discord-бота для модерации", "node"),
        # Astro content / docs / wiki
        ("Создай сайт документации", "astro"),
        ("Сделай базу знаний команды", "astro"),
        ("Создай вики по внутренним процессам", "astro"),
        # Next.js SEO / store / marketplace / SaaS
        ("Создай интернет-магазин с SEO и каталогом", "next"),
        ("Сделай маркетплейс цифровых товаров", "next"),
        ("Разработай SaaS платформу", "next"),
        # React rich interactive apps / games / configurators
        ("Создай 2D браузерную игру-платформер", "react"),
        ("Сделай конфигуратор кухни с расчётом цены", "react"),
        ("Разработай LMS платформу с квизами", "react"),
        ("Сделай аналитический дашборд продаж", "react"),
    ],
)
def test_diverse_intent_stack_selection(prompt, expected_stack):
    assert select_stack(prompt) == expected_stack


def test_stack_architecture_knowledge_base_exists_and_is_linked():
    skills_root = BACKEND_ROOT / "app" / "bot_core" / "computer_skills"
    ref = skills_root / "code" / "references" / "stack-architecture.md"
    assert ref.is_file()
    ref_text = ref.read_text(encoding="utf-8")
    for stack in ("`react`", "`next`", "`astro`", "`static`", "`python`", "`node`"):
        assert stack in ref_text, stack
    for lang in ("Go", "Rust", "C++", "C#", "Java", "Kotlin", "Swift", "Flutter", "PHP", "Ruby", "Vue", "Svelte"):
        assert lang in ref_text, lang
    assert "отсутствия компилятора" in ref_text
    for compiler in ("`g++`", "`go`", "`rustc`/`cargo`", "`javac`/`java`"):
        assert compiler in ref_text, compiler
    code_skill = (skills_root / "code" / "SKILL.md").read_text(encoding="utf-8")
    assert "Не ограничивайся 6 стеками" in code_skill
    assert "rustc`/`cargo`" in code_skill
    assert "stack-architecture.md" in code_skill
    assert "stack-architecture.md" in (skills_root / "wf_websites" / "SKILL.md").read_text(encoding="utf-8")


def test_visual_design_classifies_interactive_products_as_app_not_landing(monkeypatch):
    captured = []

    def fake_guidance(task, kind):
        captured.append(kind)
        return ""

    import studio.design_skills as ds

    monkeypatch.setattr(ds, "design_guidance", fake_guidance)
    monkeypatch.setattr(ds, "visual_build", lambda _task: True)

    for task in [
        "Сделай трекер привычек с календарём",
        "Создай канбан-доску для задач",
        "Сделай онлайн-кинотеатр",
        "Разработай сервис бронирования столиков",
        "Сделай полноценный сайт с рецептами, фильтрами и избранным",
        "Создай музыкальный плеер",
    ]:
        captured.clear()
        _visual_design(task, include_references=True)
        assert captured == ["app"], (task, captured)

    captured.clear()
    _visual_design("Сделай лендинг кофейни", include_references=True)
    assert captured == ["landing"]


def test_explicit_vanilla_html_still_selects_static():
    assert select_stack("сделай портал на чистом html без фреймворков") == "static"


def test_autonomy_rules_encourage_first_attempt_full_interactive_products():
    assert "Выбирай минимальный подходящий стек" not in autonomy.RULES
    assert "не ограничивайся 6 стеками" in autonomy.RULES
    assert "НЕ урезай продукт до пустого лендинга" in autonomy.RULES
    assert "localStorage" in autonomy.RULES


def test_product_employee_forbids_static_stub_and_requires_working_player():
    brief_job = product_employee("сделай полноценный портал с видео плеером", {}, [])
    assert brief_job is not None
    assert brief_job["model"] == "claude-haiku-5.5"
    assert "не упрощай приложение, портал или сервис" in brief_job["task"]
    assert "HTML5-плеер" in brief_job["task"]

    build_job = product_employee(
        "сделай полноценный портал с видео плеером",
        {"product_id": "a" * 24, "path": "products/demo", "stack": "react"},
        [brief_job],
    )
    assert build_job is not None
    assert "Не сдавай лендинг-заглушку" in build_job["task"]
    assert "проверку полноты глазами пользователя" in build_job["task"]
    assert "кастомный HTML5-плеер" in build_job["task"]
