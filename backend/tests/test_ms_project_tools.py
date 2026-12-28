import asyncio

from app.api.desktop import LOCAL_TOOLS
from app.services.desktop_apps import offered_desktop_apps, run_desktop_app
from app.services.desktop_context import desktop_capabilities, desktop_executor, desktop_mode


def test_project_tools_respect_client_capabilities_and_mode():
    read = 'desktop_ms_project_read'
    write = 'desktop_ms_project_write'
    assert {read, write} <= LOCAL_TOOLS
    caps = desktop_capabilities.set(frozenset({read}))
    mode = desktop_mode.set('director')
    forwarded = []

    async def execute(name, args):
        forwarded.append((name, args))
        return '{"rows":[]}'

    executor = desktop_executor.set(execute)
    try:
        assert asyncio.run(run_desktop_app(read, {'path': 'project.mpp'}, 1)) == '{"rows":[]}'
        assert 'недоступна' in asyncio.run(run_desktop_app(write, {'path': 'modified.mpp'}, 1))
        assert forwarded == [(read, {'path': 'project.mpp'})]
        desktop_mode.set('chat')
        assert not offered_desktop_apps()
    finally:
        desktop_executor.reset(executor)
        desktop_mode.reset(mode)
        desktop_capabilities.reset(caps)


def test_project_insertion_requires_matching_client_support():
    from app.services.ms_project_tools import MS_PROJECT_SPECS

    write = 'desktop_ms_project_write'
    supported = 'desktop_ms_project_insert_v1'
    args = {'path': 'modified.mpp', 'operations': [{'op': 'task_add', 'name': 'Проверка', 'before_task': 44}]}
    schema = next(spec[2] for spec in MS_PROJECT_SPECS if spec[0] == write)
    assert 'before_task' in schema['operations']['items']['properties']
    forwarded = []

    async def execute(name, payload):
        forwarded.append((name, payload))
        return '{"reopened":true}'

    caps = desktop_capabilities.set(frozenset({write}))
    mode = desktop_mode.set('director')
    executor = desktop_executor.set(execute)
    try:
        assert 'План не изменён' in asyncio.run(run_desktop_app(write, args, 1))
        assert not forwarded
        desktop_capabilities.set(frozenset({write, supported}))
        assert asyncio.run(run_desktop_app(write, args, 1)) == '{"reopened":true}'
        assert forwarded == [(write, args)]
    finally:
        desktop_executor.reset(executor)
        desktop_mode.reset(mode)
        desktop_capabilities.reset(caps)


def test_director_file_recovery_uses_the_project_tools():
    from director_router import _file_builder_employee, _wants_file

    caps = desktop_capabilities.set(frozenset({'desktop_ms_project_read', 'desktop_ms_project_write'}))
    executor = desktop_executor.set(object())
    try:
        task = 'Сохрани обновлённый план в result.mpp'
        assert _wants_file(task)
        recovery = _file_builder_employee(task)
        assert 'desktop_ms_project_read' in recovery['task']
        assert 'desktop_ms_project_write' in recovery['task']
        assert 'before_task' in recovery['task']
    finally:
        desktop_executor.reset(executor)
        desktop_capabilities.reset(caps)


def test_project_highlight_cannot_run_on_old_clients():
    write = 'desktop_ms_project_write'
    args = {'source_path': 'plan.mpp', 'path': 'filtered.mpp',
            'operations': [{'op': 'task_highlight_add', 'name': 'ТКП', 'contains': 'ТКП'}]}
    forwarded = []

    async def execute(name, payload):
        forwarded.append((name, payload))
        return '{"highlights":[{"reopened":true}]}'

    caps = desktop_capabilities.set(frozenset({write}))
    mode = desktop_mode.set('director')
    executor = desktop_executor.set(execute)
    try:
        assert 'План не изменён' in asyncio.run(run_desktop_app(write, args, 1))
        assert not forwarded
        desktop_capabilities.set(frozenset({write, 'desktop_ms_project_highlight_v1'}))
        assert 'reopened' in asyncio.run(run_desktop_app(write, args, 1))
        assert forwarded == [(write, args)]
    finally:
        desktop_executor.reset(executor)
        desktop_mode.reset(mode)
        desktop_capabilities.reset(caps)


def test_project_open_plan_ignores_placeholder_path():
    read = 'desktop_ms_project_read'
    calls = []

    async def execute(name, payload):
        calls.append((name, payload))
        return '{"rows":[]}'

    caps = desktop_capabilities.set(frozenset({read}))
    mode = desktop_mode.set('director')
    executor = desktop_executor.set(execute)
    try:
        for value in (None, '', '  '):
            asyncio.run(run_desktop_app(read, {'active': True, 'path': value}, 1))
        assert calls == [(read, {'active': True})] * 3
    finally:
        desktop_executor.reset(executor)
        desktop_mode.reset(mode)
        desktop_capabilities.reset(caps)


def test_project_edit_and_download_followup_expect_the_native_file():
    from app.services.ms_project_tools import has_project_output, project_output_request

    task = 'В MS Проджект настрой фильтр ТКП и выдели задачи синим'
    assert project_output_request(task, []) == (task, '.mpp')
    history = [{'role': 'user', 'content': task},
               {'role': 'assistant', 'content': 'Можно настроить параметры фильтра.'}]
    assert project_output_request('А где кнопка? Я хочу скачать.', history) == (task, '.mpp')
    assert project_output_request('Как настроить фильтр в Microsoft Project?', history) is None
    assert project_output_request('Сделай отчёт по plan.mpp', []) is None
    pdf = 'Экспортируй plan.mpp в PDF'
    assert project_output_request(pdf, []) == (pdf, '.pdf')
    assert not has_project_output(['answer.txt', 'preview.pdf'], '.mpp')
    assert has_project_output([r'C:\Projects\График.MPP'], '.mpp')
