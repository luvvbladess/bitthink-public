import asyncio
from unittest.mock import AsyncMock

from app.billing.plans import allowed_models, clamp_model
from app.services.chat_modes import normalize_chat_mode, public_chat_modes
from app.services.file_exchange import AGENT_FILE_MODES


def test_scientist_is_available_from_proplus_and_uses_cloud_uploads():
    assert 'scientist' not in allowed_models('pro')
    assert 'scientist' in allowed_models('proplus')
    assert clamp_model('pro', 'scientist') == 'auto'
    assert normalize_chat_mode('scientist') == 'scientist'
    assert normalize_chat_mode('gpt-6.2-astra') == 'auto'
    assert 'scientist' in AGENT_FILE_MODES
    assert {'id': 'scientist', 'label': 'Учёный', 'available': True} in public_chat_modes('proplus')


def test_scientist_uses_one_astra_executor_and_respects_project_scope(monkeypatch):
    import director_router as dr
    import openai_client
    from app.billing.quota import billing_pool
    from app.services.project_policy import active_policy
    from conversations import conversation_manager

    task = 'Проверь размерность расчёта и рассчитай значение.'

    async def provider(messages, **kwargs):
        assert 'баланс атомов и заряда' in messages[0]['content']
        instruction = messages[0]['content']
        assert 'По умолчанию давай развёрнутый ответ' in instruction
        assert 'формулу, подстановку с единицами' in instruction
        assert 'Даже на короткое уточнение' in instruction
        assert 'Если пользователь просит кратко' in instruction
        assert kwargs['model'] == 'gpt-6.2-astra'
        assert kwargs['use_tools'] and kwargs['reasoning_effort'] == 'medium'
        assert billing_pool.get() == 'computer'
        return 'Расчёт готов.', [], '', []

    monkeypatch.setattr(conversation_manager, 'list_chat_files', lambda _: 'Записка расчёта')
    monkeypatch.setattr(dr, '_update_status', AsyncMock())
    monkeypatch.setattr(dr, '_run_director', AsyncMock(side_effect=AssertionError('Unexpected planning')))
    call = AsyncMock(side_effect=provider)
    monkeypatch.setattr(openai_client, 'get_chat_response', call)
    messages = [{'role': 'user', 'content': task}]
    result = asyncio.run(dr.get_director_response(messages, task, 1, None, scientist=True))
    assert result[0] == 'Расчёт готов.'
    call.assert_awaited_once()
    assert call.call_args.kwargs['allowed_tools'] is None
    prepared = call.call_args.args[0]
    from openai_client import _build_responses_input
    instructions, payload = _build_responses_input(prepared)
    assert 'Записка расчёта' not in instructions
    assert 'Записка расчёта' in payload[-2]['content']
    assert payload[-1]['content'] == task

    token = active_policy.set({'web': False})
    try:
        result = asyncio.run(dr.get_director_response(messages, task, 1, None, scientist=True))
    finally:
        active_policy.reset(token)
    assert result[0] == 'Расчёт готов.'
    assert 'read_chat_document' in call.call_args.kwargs['allowed_tools']
    assert 'web_search' not in call.call_args.kwargs['allowed_tools']
