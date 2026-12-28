import asyncio
from unittest.mock import AsyncMock

from app.billing.plans import allowed_models


def test_turbo_smart_is_included_in_creator_and_proplus():
    assert 'turbo-smart' not in allowed_models('pro')
    assert 'turbo-smart' in allowed_models('proplus')
    assert 'turbo-smart' in allowed_models('creator')


def test_turbo_fallback_does_not_repeat_tool_actions(monkeypatch):
    import director_router as dr
    import openrouter_client as client

    get = AsyncMock(side_effect=[
        client.ModelResult('Provider failed', error_kind='provider', retryable=True),
        client.ModelResult('Result'),
        client.ModelResult('Partial result', error_kind='provider', retryable=True, actions_executed=1),
    ])
    monkeypatch.setattr(client, 'get_openrouter_response', get)
    monkeypatch.setattr(dr, '_update_status', AsyncMock())
    task = 'Сравни два подхода.'
    messages = [{'role': 'user', 'content': task}]
    assert asyncio.run(dr._run_turbo(messages, task, None, None))[0] == 'Result'
    assert asyncio.run(dr._run_turbo(messages, task, None, None))[0] == 'Partial result'
    assert [(call.kwargs['model'], call.kwargs['allow_data_collection']) for call in get.call_args_list] == [
        ('claude-opus-5.6', False), ('claude-fable-5.2', True), ('claude-opus-5.6', False),
    ]


def test_code_uses_high_effort_and_asks_for_a_real_check(monkeypatch):
    import director_router as dr
    import openrouter_client as client

    get = AsyncMock(return_value=client.ModelResult('Готово'))
    monkeypatch.setattr(client, 'get_openrouter_response', get)
    monkeypatch.setattr(dr, '_update_status', AsyncMock())
    task = 'Исправь баг импорта в Python.'
    asyncio.run(dr._run_turbo([{'role': 'user', 'content': task}], task, None, None))
    assert get.call_args.kwargs['reasoning_effort'] == 'high'
    assert 'проверь изменённый путь' in str(get.call_args.args[0]).lower()
