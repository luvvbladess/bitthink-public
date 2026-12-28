import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from app.services.answer_presentation import ANSWER_PRESENTATION_RULES, RICH_BLOCK_RULES
from app.services.answer_quality import ANSWER_QUALITY_RULES, interactive_note
from app.services.dialogue_style import dialogue_style


def test_interactive_note_suggests_rich_widgets_for_matching_queries():
    assert "chart:" in interactive_note("Сделай график продаж по годам")
    assert "chart:" in interactive_note("Покажи рынок наглядно в цифрах")
    assert "metrics:" in interactive_note("Сделай инфографику с ключевыми KPI показателями")
    assert "metrics:" in interactive_note("Покажи рынок в цифрах")
    assert "timeline:" in interactive_note("Покажи дорожную карту проекта по месяцам")
    assert "timeline:" in interactive_note("Сделай таймлайн развития AI")
    assert "compare:" in interactive_note("Сравни React vs Vue, плюсы и минусы")
    assert "compare:" in interactive_note("Чем отличается Go от Rust?")
    assert "diagram:" in interactive_note("Объясни, как работает архитектура HTTP")
    assert "mermaid" in interactive_note("Нарисуй схему архитектуры микросервисов")
    assert "quiz:" in interactive_note("Сделай квиз на знание Python, проверь меня")
    assert "calculator:" in interactive_note("Посчитай калькулятор скидки 20%")
    assert "map:" in interactive_note("Покажи достопримечательности Казани на карте")
    assert "bitthink-card" in interactive_note("Подбери ноутбук, где заказать")
    ali_note = interactive_note("напиши топ компактных телефонов с алика до 50к рублей сейчас (включая пошлину)")
    assert "bitthink-card" in ali_note
    assert "price" in ali_note and "pros" in ali_note and "cons" in ali_note
    assert "ориентир" in ali_note
    assert "aliexpress.ru" in ali_note
    assert "[!GALLERY]" in interactive_note("Покажи фото как выглядит интерьер")


def test_interactive_note_stays_silent_for_plain_text_code_and_exports():
    assert interactive_note("Ответь только текстом без оформления") == ""
    assert interactive_note("Напиши код сортировки на Python") == ""
    assert interactive_note("Выдай результат в формате json") == ""
    assert interactive_note("Собери отчёт report.docx") == ""


def test_rich_block_rules_document_all_widget_types():
    for kind in ("chart", "metrics", "timeline", "compare", "diagram", "calculator", "quiz", "map", "mermaid"):
        assert kind in RICH_BLOCK_RULES, kind


def test_answer_clarity_and_dialogue_style_rules():
    assert "Отвечай именно на заданный вопрос" in ANSWER_QUALITY_RULES
    assert "без канцелярита" in ANSWER_QUALITY_RULES
    assert "без канцелярита" in ANSWER_PRESENTATION_RULES
    assert "читался по диагонали" in ANSWER_PRESENTATION_RULES

    howto = dialogue_style("Как настроить Nginx для проксирования API?")
    assert "короткого рабочего пути" in howto

    multi = dialogue_style("Почему падает сборка? И как правильно настроить кэш?")
    assert "несколько вопросов" in multi
    assert "не пропуская" in multi


def test_human_conversation_persona_and_everyday_style():
    BOT_CORE = BACKEND / "app" / "bot_core"
    if str(BOT_CORE) not in sys.path:
        sys.path.insert(0, str(BOT_CORE))
    from config import SYSTEM_PROMPT
    from app.services.answer_quality import CHAT_CONVERSATION_RULES

    assert "живой, тёплый собеседник" in SYSTEM_PROMPT
    assert "как умный человек, а не как сухая машина" in SYSTEM_PROMPT
    assert "твои чувства валидны" in SYSTEM_PROMPT
    assert "как умный и внимательный друг" in CHAT_CONVERSATION_RULES
    assert "живым человеческим мнением" in CHAT_CONVERSATION_RULES

    vent = dialogue_style("Тяжёлый день сегодня, просто поговори со мной")
    assert "внимательный близкий друг" in vent
    assert "без списков" in vent

    advice = dialogue_style("Подскажи, как быть с выходными — ехать к друзьям или отдохнуть?")
    assert "как умный друг за кофе" in advice

    chat = dialogue_style("Давай поболтаем, что-то скучно")
    assert "живо и по-человечески" in chat
