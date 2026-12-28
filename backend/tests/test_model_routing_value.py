import asyncio
import inspect

import director_router as dr
from app.services.conversation_context import workspaces
from app.services.desktop_context import desktop_executor


def test_bounded_code_change_uses_haiku_then_escalates_to_terra(monkeypatch):
    hired = []

    async def worker(item, *args, **kw):
        hired.append(item["model"])
        failed = len(hired) == 1
        return {
            "role": item["role"],
            "task": item["task"],
            "round": len(hired),
            "status": "error" if failed else "ok",
            "result": "ok",
            "model": item["model"],
            "code_written": True,
            "code_change_checked": not failed,
            "validation_failed": failed,
        }

    async def no_files(*args, **kw):
        return []

    monkeypatch.setattr(dr, "_execute_employee", worker)
    monkeypatch.setattr(dr, "_new_file_names", no_files)
    monkeypatch.setattr(dr, "_is_shopping_task", lambda *a: False)
    monkeypatch.setattr(dr, "_turn_has_images", lambda *a: False)
    monkeypatch.setattr(dr, "_employee_models", lambda uid: ["claude-haiku-5.5", "gpt-6-luna", "gpt-6.1-terra", "gpt-6-sol"])

    t = desktop_executor.set(None)
    w = workspaces.set([])
    try:
        answer = asyncio.run(dr._run_director([], "Исправь скидку в pricing.py: она увеличивает сумму.", 99, None))
    finally:
        desktop_executor.reset(t)
        workspaces.reset(w)

    assert answer[0] == "ok"
    assert hired == ["claude-haiku-5.5", "gpt-6.1-terra"]


def test_local_fix_prefers_sonnet_and_alternates_to_sol_on_retry(monkeypatch):
    hired = []

    async def worker(item, *args, **kw):
        hired.append(item["model"])
        failed = len(hired) == 1
        return {
            "role": item["role"],
            "task": item["task"],
            "round": len(hired),
            "status": "error" if failed else "ok",
            "result": "Исправлено",
            "model": item["model"],
            "project_patch": True,
            "code_written": True,
            "code_change_checked": not failed,
            "validation_failed": failed,
        }

    async def no_files(*args, **kw):
        return []

    monkeypatch.setattr(dr, "_execute_employee", worker)
    monkeypatch.setattr(dr, "_new_file_names", no_files)
    monkeypatch.setattr(dr, "_is_shopping_task", lambda *a: False)
    monkeypatch.setattr(dr, "_turn_has_images", lambda *a: False)
    monkeypatch.setattr(dr, "_employee_models", lambda uid: ["claude-sonnet-5.6", "gpt-6-sol", "gpt-6-luna"])

    token = desktop_executor.set(lambda *a: None)
    try:
        answer = asyncio.run(dr._run_director([], "Ну исправь эту проблему", 99, None))
    finally:
        desktop_executor.reset(token)

    assert answer[0] == "Исправлено"
    assert hired == ["claude-sonnet-5.6", "gpt-6-sol"]


def test_build_retry_prefers_sonnet_before_pricier_kimi(monkeypatch):
    import config

    monkeypatch.setattr(config, "OPENROUTER_API_KEY", "test-or-key")
    monkeypatch.setattr(
        dr,
        "_employee_models",
        lambda uid: ["gpt-6-luna", "gpt-6-sol", "claude-sonnet-5.6", "kimi-k3.1-pro"],
    )
    plan = {"status": "continue", "new_employees": [{"role": "Сборка", "task": "Собери проект", "model": "gpt-6-sol", "product_phase": "build"}]}
    first_retry_journal = [{"product_phase": "build", "model": "gpt-6-sol"}]
    second_retry_journal = [*first_retry_journal, {"product_phase": "build", "model": "claude-sonnet-5.6"}]

    r1 = dr._clamp_employee_plan(plan, 1, original_task="Собери веб-сервис учёта", journal=first_retry_journal)
    r2 = dr._clamp_employee_plan(
        plan, 1, original_task="Собери веб-сервис учёта", document_context="ТЗ проекта", journal=second_retry_journal,
    )
    assert r1["new_employees"][0]["model"] == "claude-sonnet-5.6"
    assert r2["new_employees"][0]["model"] == "kimi-k3.1-pro"


def test_haiku_avoids_100k_price_cliff_on_large_context(monkeypatch):
    monkeypatch.setattr(
        dr,
        "_employee_models",
        lambda uid: ["gpt-6-luna", "claude-haiku-5.5", "gpt-6.1-terra", "gpt-6-sol"],
    )
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-or-key")
    large_doc = "Строка данных анализа. " * 5000  # ~105k chars (> 90k threshold)
    plan = {
        "status": "continue",
        "new_employees": [
            {"role": "Разбор", "task": "Извлеки факты", "model": "claude-haiku-5.5", "work_kind": "extract_text"},
        ],
    }
    clamped = dr._clamp_employee_plan(plan, 1, original_task="Извлеки факты из файла", document_context=large_doc)
    assert clamped["new_employees"][0]["model"] == "gpt-6-luna"


def test_composer_uses_terra_middle_tier_and_keeps_extremes():
    # Simple 1-worker Luna stays on Luna
    assert dr._select_composer_model("Перечисли файлы", [{"status": "ok", "model": "gpt-6-luna", "result": "a.txt"}], tier="proplus") == "gpt-6-luna"
    # Multi-employee synthesis (3+ ok) or Sol worker (non-critical prose) upgrades from Luna to Terra on paid tiers
    three_ok = [{"status": "ok", "model": "gpt-6-luna", "result": "пункт"} for _ in range(3)]
    assert dr._select_composer_model("Собери список вариантов", three_ok, tier="proplus") == "gpt-6.1-terra"
    assert dr._select_composer_model("Собери краткую сводку", [{"status": "ok", "model": "gpt-6-sol", "result": "Итог"}], tier="ultra") == "gpt-6.1-terra"
    # Free/trial stays on Luna
    assert dr._select_composer_model("Собери список вариантов", three_ok, tier="free") == "gpt-6-luna"
    # Critical/hard audit or Opus/Sonnet/Astra keeps Sol
    assert dr._select_composer_model("Проверь договор", three_ok, "Текст договора", tier="proplus") == "gpt-6-sol"
    assert dr._select_composer_model("Собери сводку", [{"status": "ok", "model": "claude-opus-5.6", "result": "Итог"}], tier="proplus") == "gpt-6-sol"


def test_flash_rank_and_deepseek_max_tool_loops():
    import deepseek_client

    assert dr._SPEND_RANK["minimax-m3.1-flash"] == dr._SPEND_RANK["glm-5.3-flash"] == 0.5
    sig = inspect.signature(deepseek_client.get_deepseek_response)
    assert "max_tool_loops" in sig.parameters
