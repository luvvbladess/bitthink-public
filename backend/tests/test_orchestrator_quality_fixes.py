import asyncio
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
BOT_CORE = BACKEND / "app" / "bot_core"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
if str(BOT_CORE) not in sys.path:
    sys.path.insert(0, str(BOT_CORE))


def test_configure_orchestrator_search_budget_scales_without_lowering_existing():
    import director_router as dr
    from app.services.search_budget import SearchBudget, current_search_budget

    assert (SearchBudget().searches, SearchBudget().reads) == (2, 3)

    budget_multi = SearchBudget()
    tok = current_search_budget.set(budget_multi)
    try:
        dr._configure_orchestrator_search_budget("Найди и сравни 4 модели", 1, hired_count=3)
        assert budget_multi.searches >= 8
        assert budget_multi.reads >= 12
    finally:
        current_search_budget.reset(tok)

    budget_two = SearchBudget()
    tok = current_search_budget.set(budget_two)
    try:
        dr._configure_orchestrator_search_budget("Проверь сайт и цену", 1, hired_count=2)
        assert budget_two.searches >= 6
        assert budget_two.reads >= 10
    finally:
        current_search_budget.reset(tok)

    # place_selection raises to (8, 18) — orchestrator scaling must never lower it.
    budget_places = SearchBudget(searches=8, reads=18)
    tok = current_search_budget.set(budget_places)
    try:
        dr._configure_orchestrator_search_budget("Найди кафе в Москве", 1, hired_count=2)
        assert (budget_places.searches, budget_places.reads) == (8, 18)
    finally:
        current_search_budget.reset(tok)


def test_clamp_result_preserves_head_and_tail_within_limit():
    import director_router as dr

    marker_start = "HEAD_CONTEXT_START "
    middle = "середина " * 800
    marker_end = "\nИтоговый файл: komplekt/01_ТЗ.docx\nURL: https://example.com/final"
    text = marker_start + middle + marker_end
    clamped = dr._clamp_result(text)

    assert len(clamped) <= dr.MAX_RESULT_CHARS_IN_PROMPT
    assert clamped.startswith(marker_start.strip())
    assert "komplekt/01_ТЗ.docx" in clamped
    assert "https://example.com/final" in clamped
    assert "пропущена середина" in clamped


def test_planner_places_static_rules_in_system_and_gates_niche_rules(monkeypatch):
    import director_router as dr
    import openai_client

    captured = []

    async def fake_chat(messages, **_kwargs):
        captured.append(messages)
        return '{"status": "done"}', [], "", []

    monkeypatch.setattr(openai_client, "get_chat_response", fake_chat)
    monkeypatch.setattr(dr, "_chat_image_names", lambda _uid: [])

    asyncio.run(dr._plan_round("Проверь договор аренды", [], 1, "Текст договора", "История: ранее обсуждали срок"))
    plain_msgs = captured.pop()
    assert plain_msgs[0]["role"] == "system"
    assert plain_msgs[1]["role"] == "user"
    assert "Как нанимать команду:" in plain_msgs[0]["content"]
    assert "ЧИП и ДИП" not in plain_msgs[0]["content"]
    assert "komplekt/00_Реестр.md" not in plain_msgs[0]["content"]
    assert plain_msgs[1]["content"].rstrip().endswith("(пока никто не привлекался)")

    asyncio.run(dr._plan_round("Подбери резистор STM32F103 BOM список компонентов", [], 1))
    bom_msgs = captured.pop()
    assert "ЧИП и ДИП" in bom_msgs[0]["content"]

    asyncio.run(dr._plan_round("Сделай комплект документов (18 документов) и реестр", [], 1))
    pkg_msgs = captured.pop()
    assert "komplekt/00_Реестр.md" in pkg_msgs[0]["content"]


def test_employee_system_prefix_and_selective_search_plan(monkeypatch):
    import director_router as dr
    import openai_client
    from app.services.search_budget import SEARCH_PLAN

    captured = []

    async def fake_chat(messages, **_kwargs):
        captured.append(messages)
        return "Готово", [], "", []

    monkeypatch.setattr(openai_client, "get_chat_response", fake_chat)
    monkeypatch.setattr(dr, "_preference_context", lambda _uid: "")

    asyncio.run(dr._execute_employee(
        {"role": "Поиск", "task": "Найди тариф", "model": "gpt-6-luna", "web": True, "work_kind": "research"},
        1, [], 1,
    ))
    research_msgs = captured.pop()
    assert SEARCH_PLAN in research_msgs[0]["content"]
    assert "Ты сотрудник Оркестратора." in research_msgs[0]["content"]
    assert "Ты сотрудник Оркестратора." not in research_msgs[-1]["content"]

    asyncio.run(dr._execute_employee(
        {"role": "Правка кода", "task": "Исправь строку", "model": "gpt-6-luna", "bounded_code_change": True},
        1, [], 1,
    ))
    patch_msgs = captured.pop()
    assert SEARCH_PLAN not in patch_msgs[0]["content"]


def test_execute_employee_symmetric_fallback_and_timeout(monkeypatch):
    import config
    import deepseek_client
    import director_router as dr
    import openai_client
    import openrouter_client
    from app.services.model_result import ModelResult

    monkeypatch.setattr(config, "OPENROUTER_API_KEY", "or-key")
    monkeypatch.setattr(dr, "_employee_models", lambda _uid: ["gpt-6-luna", "gpt-6-sol", dr.HAIKU_MODEL, dr.SONNET_MODEL])

    # 1. OpenAI 0-action retryable failure falls back to OpenRouter Haiku/Sonnet
    calls = []

    async def fail_openai(messages, **kwargs):
        calls.append(("openai", kwargs["model"]))
        return ModelResult("❌ Ошибка OpenAI: 503", error_kind="provider_error", retryable=True, actions_executed=0)

    async def ok_openrouter(messages, **kwargs):
        calls.append(("openrouter", kwargs["model"]))
        return ModelResult("Спасено через OpenRouter")

    monkeypatch.setattr(openai_client, "get_chat_response", fail_openai)
    monkeypatch.setattr(openrouter_client, "get_openrouter_response", ok_openrouter)

    res = asyncio.run(dr._execute_employee({"role": "Анализ", "task": "Проверь", "model": "gpt-6-sol"}, 1, [], 1))
    assert res["status"] == "ok"
    assert res["model"] == dr.SONNET_MODEL
    assert calls == [("openai", "gpt-6-sol"), ("openrouter", dr.SONNET_MODEL)]

    # 2. Must NOT fall back if tools already executed
    calls.clear()

    async def partial_openai(messages, **kwargs):
        calls.append(("openai", kwargs["model"]))
        return ModelResult("❌ Прервано после tool", error_kind="provider_error", retryable=True, actions_executed=2)

    monkeypatch.setattr(openai_client, "get_chat_response", partial_openai)
    res_partial = asyncio.run(dr._execute_employee({"role": "Анализ", "task": "Проверь", "model": "gpt-6-luna"}, 1, [], 1))
    assert res_partial["status"] == "error"
    assert calls == [("openai", "gpt-6-luna")]

    # 3. DeepSeek 0-action retryable failure falls back to gpt-6-luna
    calls.clear()

    async def fail_ds(messages, **kwargs):
        calls.append(("deepseek", kwargs["model"]))
        return ModelResult("❌ Таймаут DeepSeek", error_kind="provider_error", retryable=True, actions_executed=0)

    async def ok_openai(messages, **kwargs):
        calls.append(("openai", kwargs["model"]))
        return ModelResult("Спасено через Luna")

    monkeypatch.setattr(deepseek_client, "get_deepseek_response", fail_ds)
    monkeypatch.setattr(openai_client, "get_chat_response", ok_openai)
    res_ds = asyncio.run(dr._execute_employee({"role": "Код", "task": "Напиши", "model": "deepseek-v4-pro"}, 1, [], 1))
    assert res_ds["status"] == "ok"
    assert res_ds["model"] == "gpt-6-luna"
    assert calls == [("deepseek", "deepseek-v4-pro"), ("openai", "gpt-6-luna")]

    # 4. Per-employee timeout returns clean timeout error without hanging swarm
    monkeypatch.setenv("ORCHESTRATOR_EMPLOYEE_TIMEOUT_SEC", "0.05")

    async def slow_openai(messages, **kwargs):
        await asyncio.sleep(1.0)
        return ModelResult("Поздно")

    monkeypatch.setattr(openai_client, "get_chat_response", slow_openai)
    res_to = asyncio.run(dr._execute_employee({"role": "Долгий", "task": "Считай", "model": "gpt-6-luna"}, 1, [], 1))
    assert res_to["status"] == "error"
    assert res_to.get("error_kind") == "timeout"


def test_package_one_by_one_skips_redundant_before_rpc_and_escalates_retry(monkeypatch):
    import director_router as dr
    from app.services import sandbox_client
    import turn_scope

    monkeypatch.setattr(dr, "_employee_models", lambda _uid: ["gpt-6-luna", dr.ROUTINE_MODEL, dr.HAIKU_MODEL])

    async def fake_glob(_tool, _args, _uid):
        return ""  # Brand-new komplekt folder -> no pre-existing files

    checked_before_paths = []
    attempt_models = []

    async def fake_new_files(_uid, _since, *, only_path=None):
        checked_before_paths.append((len(attempt_models), only_path))
        if len(attempt_models) == 2:
            return [{"filename": "01_Doc.docx", "bytes": b"docx-bytes"}]
        return []

    async def fake_exec(emp, _idx, _journal, _uid, *_args):
        attempt_models.append(emp["model"])
        return {"round": 1, "role": emp["role"], "task": emp["task"], "model": emp["model"], "status": "ok", "result": "ok"}

    monkeypatch.setattr(sandbox_client, "run_workspace_tool", fake_glob)
    monkeypatch.setattr(dr, "_new_files", fake_new_files)
    monkeypatch.setattr(dr, "_execute_employee", fake_exec)
    monkeypatch.setattr(turn_scope, "deliver_now", lambda *_args, **_kwargs: asyncio.sleep(0, result=True))
    monkeypatch.setattr(turn_scope, "choose_deliverables", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(turn_scope, "export_paths", lambda: [])

    async def noop_status(*_args, **_kwargs):
        return None

    monkeypatch.setattr(dr, "_update_status", noop_status)

    summary, pending, _, _ = asyncio.run(dr._run_package_one_by_one(
        [{"title": "Документ 1", "filename": "01_Doc.docx", "brief": "Суть"}],
        "Сделай документ",
        1,
        None,
    ))
    assert "Готово документов: 1 из 1" in summary
    assert pending == []
    # Attempt 1 skipped initial `before` check because `01_Doc.docx` wasn't in `original_paths`.
    # Only post-attempt checks ran (once after attempt 1, once after attempt 2).
    assert checked_before_paths == [(1, "komplekt/01_Doc.docx"), (2, "komplekt/01_Doc.docx")]
    assert attempt_models == ["gpt-6-luna", dr.ROUTINE_MODEL]
