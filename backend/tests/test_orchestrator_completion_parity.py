import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
BOT_CORE = BACKEND / "app" / "bot_core"
if str(BOT_CORE) not in sys.path:
    sys.path.insert(0, str(BOT_CORE))

from app.services.model_registry import ASTRA_62, ASTRA_63, model_spec
from model_context import LEAF_OUTPUT, MODE_WINDOWS


def test_output_caps_raised_across_all_tiers_and_modes():
    assert model_spec("gpt-6-luna").output_cap == 32_000
    assert model_spec("gpt-6.1-terra").output_cap == 32_000
    assert model_spec("gpt-6-sol").output_cap == 48_000
    assert model_spec("claude-sonnet-5.6").output_cap == 48_000
    assert model_spec("claude-opus-5.6").output_cap == 48_000
    assert model_spec("claude-fable-5.2").output_cap == 48_000
    assert model_spec(ASTRA_63).output_cap == 48_000
    assert model_spec(ASTRA_62).output_cap == 48_000
    assert model_spec("gpt-6-astra").output_cap == 48_000

    assert MODE_WINDOWS["turbo-smart"].max_output == 48_000
    assert MODE_WINDOWS["scientist"].max_output == 48_000
    assert LEAF_OUTPUT["gpt-6.3-astra"] == 48_000
    assert LEAF_OUTPUT["gpt-6.2-astra"] == 48_000


def test_director_router_finish_to_done_rules_and_pro_tier_parity():
    src = (BACKEND / "app" / "bot_core" / "director_router.py").read_text(encoding="utf-8")
    # Default employee loop ceiling raised from 6 (None) to 10
    assert "PACKAGE_EMPLOYEE_TOOL_LOOPS if builds_file else 10" in src
    # Pro tier gpt-6-sol gets medium reasoning parity for build/patch/expert work
    assert "model == PLANNER_MODEL and (employee.get('product_phase') == 'build'" in src
    # Anti-laziness & finish-to-done across employee, planner, turbo-smart, scientist
    assert "полуфабрикатов и отписок «дальше доделайте сами»" in src
    assert "ЗАПРЕЩЕНО ставить status=done, если хоть один пункт исходного запроса пропущен" in src
    assert "Не халтурь: доводи каждый пункт запроса до конца" in src
    assert "не пропускай шаги и не сокращай ответ фразами «аналогично для остальных»" in src


def test_openai_client_has_two_length_recoveries_and_closing_retry():
    src = (BACKEND / "app" / "bot_core" / "openai_client.py").read_text(encoding="utf-8")
    assert "active_tools = [] if step == 'close'" in src
    assert "length_recoveries = 0" in src
    assert "length_recoveries < 2" in src
    assert "close_retried = False" in src
    assert "Уже сохранённые файлы:" in src
    assert "Только текст, без вызовов инструментов." in src
