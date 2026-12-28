import asyncio
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
BOT_CORE = BACKEND / "app" / "bot_core"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
if str(BOT_CORE) not in sys.path:
    sys.path.insert(0, str(BOT_CORE))


def test_system_prompt_has_no_link_or_year_contradiction_and_strips_for_chat():
    from config import SYSTEM_PROMPT
    from app.services.response_policy import strip_computer_manual

    assert "В текст ответа не ставь ссылки" not in SYSTEM_PROMPT
    assert "указывай реальный текущий год, не прошлый" not in SYSTEM_PROMPT
    assert "Ключевые внешние факты подтверждай прямой ссылкой" in SYSTEM_PROMPT
    assert "не добавляя текущий год там, где он сузит выдачу" in SYSTEM_PROMPT
    assert "### КАК ДУМАТЬ О ФАКТАХ" in SYSTEM_PROMPT
    assert "### COMPUTER" in SYSTEM_PROMPT
    assert "### ОГРАНИЧЕНИЯ" in SYSTEM_PROMPT

    original = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": "Объясни разницу между REST и GraphQL"},
    ]
    stripped = strip_computer_manual(original)
    assert "### COMPUTER" not in stripped[0]["content"]
    assert "### ОГРАНИЧЕНИЯ" in stripped[0]["content"]
    assert "ssh_exec" not in stripped[0]["content"]
    # Caller's original SYSTEM_PROMPT message must remain untouched.
    assert original[0]["content"] == SYSTEM_PROMPT


def test_routing_detects_bilingual_hard_queries_and_honors_reasoning_effort():
    from routing import best_route, route_for_turn

    # Simple prompts keep cheap/fast routing
    assert best_route("Привет, как приготовить омлет?", "none", True, True) == ("deepseek-v4-flash", False)
    assert best_route("Что такое Python?", "none", False, False) == ("gpt-6-luna", False)

    # Bilingual RU/EN hard & reasoning markers route strongly
    assert best_route("Why is there a deadlock in Postgres and how to refactor it?", "none", True, True)[0] == "gpt-6-sol"
    assert best_route("Разбери код: почему не работает очередь и есть гонка?", "none", True, True)[0] == "gpt-6-sol"
    assert best_route("Derive and prove the invariant with a counterexample", "none", True, False) == ("deepseek-v4-pro", True)

    # Explicit user reasoning toggle is honored in route_for_turn
    route, deep = route_for_turn("Объясни подробнее этот механизм", "", True, True, reasoning_effort="high")
    assert deep is True and route == "gpt-6-sol"

    # Legacy 4-arg call stays backwards-compatible
    assert route_for_turn("Привет", "", False, False) == ("gpt-6-luna", False)


def test_dialogue_style_adds_debugging_and_architecture_guidance():
    from app.services.dialogue_style import dialogue_style
    from app.services.answer_quality import answer_quality_note

    dbg = dialogue_style("Почему падает сервис с Traceback ConnectionResetError?")
    assert "первопричины" in dbg
    assert "подтвердить фикс" in dbg

    arch = dialogue_style("Как лучше организовать систему очередей и бэкенд?")
    assert "компромиссы" in arch

    # Must not fire on plain/code-only/translation requests
    assert not dialogue_style("Переведи: почему падает сервис")
    assert not dialogue_style("Только JSON: архитектура")
    assert "первопричины" in answer_quality_note("Почему выдаёт ошибку при импорте?")


def test_orchestrator_composer_employee_and_direct_reasoning_effort(monkeypatch):
    import config
    import conversations
    import director_router as dr
    import openai_client
    import openrouter_client
    from app.services.model_result import ModelResult

    monkeypatch.setattr(conversations.conversation_manager, "get_subscription", lambda _uid: {"tier": "ultra"})

    # 1. _compose_answer uses medium effort for QUALITY_COMPOSER_MODEL even without document_context,
    #    and medium effort for ROUTINE_MODEL on 3+ ok entries.
    compose_calls = []

    async def fake_compose_chat(messages, **kwargs):
        compose_calls.append((kwargs["model"], kwargs["reasoning_effort"]))
        return "Единый ответ.", [], "", []

    monkeypatch.setattr(openai_client, "get_chat_response", fake_compose_chat)
    monkeypatch.setattr(dr, "_preference_context", lambda _uid: "")
    monkeypatch.setattr(dr, "_select_composer_model", lambda *_args, **_kwargs: dr.QUALITY_COMPOSER_MODEL)
    monkeypatch.setattr(dr, "_desktop_work_instructions", lambda: "")

    journal_one = [{"round": 1, "role": "Аналитик", "model": "gpt-6-sol", "status": "ok", "result": "Вывод"}]
    asyncio.run(dr._compose_answer("Оцени архитектуру", journal_one, 1))
    assert compose_calls[-1] == (dr.QUALITY_COMPOSER_MODEL, "medium")

    monkeypatch.setattr(dr, "_select_composer_model", lambda *_args, **_kwargs: dr.ROUTINE_MODEL)
    journal_three = [
        {"round": 1, "role": "A", "model": "gpt-6-luna", "status": "ok", "result": "A"},
        {"round": 1, "role": "B", "model": "gpt-6-luna", "status": "ok", "result": "B"},
        {"round": 1, "role": "C", "model": "gpt-6-luna", "status": "ok", "result": "C"},
    ]
    asyncio.run(dr._compose_answer("Сравнение", journal_three, 1))
    assert compose_calls[-1] == (dr.ROUTINE_MODEL, "medium")

    # 2. _execute_employee passes reasoning_effort='medium' for SONNET_MODEL on build/project_patch/expert
    or_efforts = []

    async def fake_or(messages, **kwargs):
        or_efforts.append((kwargs["model"], kwargs.get("reasoning_effort")))
        return ModelResult("Исправлено")

    monkeypatch.setattr(config, "OPENROUTER_API_KEY", "or-key")
    monkeypatch.setattr(openrouter_client, "get_openrouter_response", fake_or)
    asyncio.run(dr._execute_employee(
        {"role": "Правка в проекте", "task": "Исправь баг", "model": dr.SONNET_MODEL, "project_patch": True},
        1, [], 1,
    ))
    assert or_efforts[-1] == (dr.SONNET_MODEL, "medium")

    # 3. _answer_directly uses medium effort when routed to PLANNER_MODEL
    direct_efforts = []

    async def fake_direct(messages, **kwargs):
        direct_efforts.append((kwargs["model"], kwargs.get("reasoning_effort")))
        return ModelResult("Прямой ответ")

    monkeypatch.setattr(openai_client, "get_chat_response", fake_direct)
    monkeypatch.setattr(dr, "_direct_answer_model", lambda _uid, _task="": dr.PLANNER_MODEL)
    asyncio.run(dr._answer_directly([{"role": "user", "content": "Сравни варианты архитектуры"}], 1))
    assert direct_efforts[-1] == (dr.PLANNER_MODEL, "medium")
