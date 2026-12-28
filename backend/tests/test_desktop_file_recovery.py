import asyncio
from unittest.mock import AsyncMock

import pytest

from app.services.desktop_context import desktop_executor, desktop_mode
from app.services.desktop_file_recovery import needs_file_recovery
from app.services.direct_file_answer import named_file_reads
from app.services.read_batches import ToolReadMemory
from app.services.run_protocol import RunRecord, current_run


@pytest.fixture
def desktop():
    executor = desktop_executor.set(AsyncMock())
    mode = desktop_mode.set('director')
    try:
        yield
    finally:
        desktop_executor.reset(executor)
        desktop_mode.reset(mode)


def test_local_reads_are_live_for_each_employee(desktop, monkeypatch):
    import computer_tools as tools
    read = AsyncMock(side_effect=['version 1', 'version 2'])
    monkeypatch.setattr(tools, '_run_computer_tool', read)
    record = RunRecord()
    args = {'path': 'src/main.ts'}

    async def work():
        return await asyncio.gather(*(tools._run_cached_computer_tool(
            record, 'workspace_read', args, 1) for _ in range(2)))

    assert asyncio.run(work()) == ['version 1', 'version 2']
    memory = ToolReadMemory()
    for call in ('a', 'b'):
        assert memory.compact_or_record(call, 'workspace_read', args, 'x' * 900) == 'x' * 900


def test_direct_read_is_desktop_only():
    for path in ('src/main.ts', 'Power28BOM.csv', 'lib/math.py'):
        task = 'Прочитай ' + path
        assert named_file_reads(task, True)[0].args == {'path': path}
        assert not named_file_reads(task, False, set())
        assert not named_file_reads(task + ' и исправь ошибку', True)
    assert not named_file_reads('Прочитай ../other.py', True)


def test_no_replay_after_actions_or_denial():
    answer = 'Пришлите содержимое CSV текстом.'
    assert needs_file_recovery('заполни таблицу', answer, [])
    assert needs_file_recovery('Исправь main.py', 'Исправил main.py.', [])
    assert not needs_file_recovery('Что такое CSV?', 'CSV хранит строки данных.', [])
    assert not needs_file_recovery('не читай файл', answer, [])
    assert not needs_file_recovery('прочитай файл', 'Отказано в доступе. ' + answer, [])
    for name in ('workspace_write', 'workspace_edit', 'desktop_run_command', 'python_run'):
        assert not needs_file_recovery('заполни таблицу', answer, [{'tool':name}])


def test_director_continues_once_after_handoff(desktop, monkeypatch):
    import director_router as dr
    task = 'Исправь ошибку в src/math.py'
    monkeypatch.setattr(dr, '_run_director', AsyncMock(return_value=(
        'Не могу открыть файл. Пришлите его текст.', [], '', [])))
    monkeypatch.setattr(dr, '_update_status', AsyncMock())
    monkeypatch.setattr(dr, '_is_shopping_task', lambda *args: False)

    async def recover(messages, user_id, *, file_recovery):
        assert file_recovery
        current_run.get().observe('workspace_read', 'return a - b')
        current_run.get().observe('workspace_edit', 'Сохранён src/math.py')
        return 'Исправил знак.', '', []

    retry = AsyncMock(side_effect=recover)
    monkeypatch.setattr(dr, '_answer_directly', retry)
    result = asyncio.run(dr.get_director_response([{'role':'user','content':task}], task, 1, None))
    assert result[0] == 'Исправил знак.'
    retry.assert_awaited_once()


def test_local_schemas_do_not_change_cloud_tools(desktop):
    from app.services.desktop_context import localize_file_tools
    from computer_tools import COMPUTER_TOOLS_CHAT, COMPUTER_TOOLS_RESPONSES
    for tools in (COMPUTER_TOOLS_CHAT, COMPUTER_TOOLS_RESPONSES):
        def read_spec(items):
            return next(s for t in items if (s := t.get('function', t)).get('name') == 'workspace_read')
        local = read_spec(localize_file_tools(tools))
        assert 'attachment://' in local['description']
        assert 'Windows' in local['parameters']['properties']['path']['description']
        assert 'песочниц' in read_spec(tools)['description']


@pytest.mark.parametrize('kind', ['small_edit', 'file_operation'])
@pytest.mark.parametrize('model', ['glm-5.3-flash', 'minimax-m3.1-flash'])
def test_local_edits_have_write_capable_workers(desktop, monkeypatch, kind, model):
    import director_router as dr
    monkeypatch.setattr(dr, '_employee_models', lambda uid: list(dr.MODEL_POOL))
    item = {'role': 'Исполнитель', 'task': 'Замени значение', 'model': model, 'work_kind': kind}
    plan = dr._clamp_employee_plan({'new_employees': [item]}, 1, 'Обработай входные данные')
    assert plan['new_employees'][0]['model'] not in {'glm-5.3-flash', 'minimax-m3.1-flash'}


def test_recovery_requests_local_tools(desktop, monkeypatch):
    import director_router as dr
    import openai_client
    model = AsyncMock(return_value=('Проверено', [], '', []))
    monkeypatch.setattr(openai_client, 'get_chat_response', model)
    monkeypatch.setattr(dr, '_direct_answer_model', lambda *args: 'gpt-6-luna')
    asyncio.run(dr._answer_directly([{'role': 'user', 'content': 'Прочитай src/main.py'}], 1,
                                    file_recovery=True))
    options = model.call_args.kwargs
    assert options['use_tools'] and not options['chat_tools']
    assert options['max_tool_loops'] == 12
    assert 'workspace_read' in model.call_args.args[0][0]['content']
