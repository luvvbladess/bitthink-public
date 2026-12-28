import asyncio

import pytest

from app.services.deliverable_contract import requested_formats, requested_names, output_gap

TASK = 'Подготовь файлы:\n1. Отчёт в PDF\n2. Смету в Excel'


def test_list_contract():
    task = TASK + '\n3. notes.md\n4. Не создавай backup.zip'
    assert requested_names(task) == ('notes.md',)
    assert set(requested_formats(task)) == {frozenset([x]) for x in ('pdf','xlsx','md')}
    assert not requested_formats('Прочитай файлы:\n1. data.pdf\n2. list.xlsx')
    assert not requested_formats('Объясни пример:\n' + chr(96)*3 + TASK + chr(96)*3)
    assert output_gap(requested_formats(TASK), (), ['report.pdf','tmp.xlsx']) == 'в формате XLSX'


def test_history(monkeypatch):
    import model_context as ctx
    def user(text):
        return dict(role='user',content=text)
    rows = [user('Исходное задание про выставку')] + [user('описание ' * 60)] * 27
    rows += [user('Поправка: срок 25 мая'), dict(role='assistant', content='Поправка: срок 66 мая')]
    rows += [user('пример ' * 80)] * 55 + [user('Какой срок в итоге?')]
    digest = ctx._history_digest(rows, 400)
    assert 'выставку' in digest and '25 мая' in digest and '66 мая' not in digest
    history = ctx.format_chat_history_for_prompt(rows, max_chars=390, tail_messages=4)
    assert len(history) <= 390
    assert history.index('выставку') < history.index('25 мая') < history.index('в итоге')
    monkeypatch.setattr(ctx,'DIALOGUE_SOFT_LIMIT_TOKENS',100)
    async def summary(*args):
        return 'старая дата 10 мая'
    fitted = asyncio.run(ctx.fit_for_mode(rows,'auto',summarizer=summary))
    assert any('старая дата' in m['content'] and '25 мая' in m['content'] for m in fitted)
    assert fitted[-1] == rows[-1]


@pytest.mark.parametrize('desktop', [False, True])
@pytest.mark.parametrize('progress', [False, True])
def test_partial_set_repair(monkeypatch, desktop, progress):
    from unittest.mock import AsyncMock

    import director_router as director
    from app.services.desktop_context import desktop_executor
    from app.services.conversation_context import workspaces

    task = TASK
    workers = []

    async def plan(_, journal, *args, **kwargs):
        stage = {'model': 'gpt-6-luna', 'role': 'Чтение', 'task': 'Извлеки текст PDF'}
        return {'status': 'done', 'new_employees': []} if journal else {'status': 'continue', 'new_employees': [stage]}

    async def names(*args):
        if len(workers) >= 3:
            return ['report.pdf', 'costs.xlsx']
        if progress and len(workers) == 2:
            return ['report.pdf']
        return ['scratch.txt']

    async def employee(item, round_num, *args, **kwargs):
        workers.append(item)
        return {**item, 'round': round_num, 'status': 'ok', 'result': 'Промежуточный текст извлечён', 'search': []}

    monkeypatch.setattr(director, '_plan_round', plan)
    monkeypatch.setattr(director, '_new_file_names', names)
    monkeypatch.setattr(director, '_execute_employee', employee)
    monkeypatch.setattr(director, '_compose_answer', AsyncMock(return_value=('Собрал комплект.', '')))
    monkeypatch.setattr(director, '_turn_has_images', lambda _uid: False)
    monkeypatch.setattr(director, '_update_status', AsyncMock())
    monkeypatch.setattr(director, '_employee_models', lambda _uid: ['gpt-6-luna', 'gpt-6-sol'])
    scope = desktop_executor.set(AsyncMock() if desktop else None)
    project_scope = workspaces.set([])
    try:
        answer, *_ = asyncio.run(director.get_director_response([{'role': 'user', 'content': task}], task, 1, None))
    finally:
        workspaces.reset(project_scope)
        desktop_executor.reset(scope)
    assert len(workers) == (3 if progress else 2)
    if progress:
        assert 'в формате XLSX' in workers[-1]['task']
        assert answer == 'Собрал комплект.'
    else:
        assert 'не получен результат' in answer
