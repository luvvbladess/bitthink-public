import asyncio

import pytest

from app.services.deliverable_contract import format_names, keep_requested, missing_formats, requested_formats


@pytest.mark.parametrize(('task', 'expected'), [
    ('Переведи руководство.pdf и сохрани результат в файле с разметкой Markdown.', 'MD'),
    ('Подготовь отчёт в Word и PDF.', 'DOCX, PDF'),
    ('Создай спецификацию в Excel и чертёж в DXF.', 'XLSX, DXF'),
    ('Создай DXF и XLSX.', 'DXF, XLSX'),
    ('Сделай PDF или DOCX.', 'DOCX или PDF'),
    ('Создай ZIP с PDF внутри.', 'ZIP'),
    ('Сохрани PDF как DOCX.', 'DOCX'),
    ('Переведи PDF на английский.', ''),
    ('Сравни форматы PDF и DOCX.', ''),
    ('Не создавай PDF. Дай только текст.', ''),
    ('Прочитай orders.csv, посчитай суммы, создай summary.csv и приложи файл.', 'CSV'),
    ('Прочитай orders.csv и выведи суммы в чате.', ''),
])
def test_distinguishes_output_formats_from_inputs(task, expected):
    assert format_names(requested_formats(task)) == expected


def test_requested_outputs_survive_model_file_selection():
    groups = requested_formats('Подготовь отчёт в Word и PDF.')
    assert format_names(missing_formats(groups, ['summary.docx', 'extracted.txt'])) == 'PDF'
    assert keep_requested(['summary.docx'], ['summary.docx', 'summary.pdf', 'helper.py'], groups) == ['summary.docx', 'summary.pdf']


@pytest.mark.parametrize('desktop', [False, True])
@pytest.mark.parametrize('recovery_succeeds', [False, True])
def test_director_recovers_when_only_intermediate_files_exist(monkeypatch, desktop, recovery_succeeds):
    from unittest.mock import AsyncMock

    import director_router as director
    from app.services.desktop_context import desktop_executor
    from app.services.conversation_context import workspaces

    task = 'Переведи руководство.pdf и сохрани результат в файле с разметкой Markdown.'
    workers = []

    async def plan(_, journal, *args, **kwargs):
        stage = {'model': 'gpt-6-luna', 'role': 'Чтение', 'task': 'Извлеки текст PDF'}
        return {'status': 'done', 'new_employees': []} if journal else {'status': 'continue', 'new_employees': [stage]}

    async def names(*args):
        return ['translated.md', 'extracted.txt'] if len(workers) > 1 and recovery_succeeds else ['extracted.txt']

    async def employee(item, round_num, *args, **kwargs):
        workers.append(item)
        return {**item, 'round': round_num, 'status': 'ok', 'result': 'Промежуточный текст извлечён', 'search': []}

    monkeypatch.setattr(director, '_plan_round', plan)
    monkeypatch.setattr(director, '_new_file_names', names)
    monkeypatch.setattr(director, '_execute_employee', employee)
    monkeypatch.setattr(director, '_compose_answer', AsyncMock(return_value=('Сохранил перевод.', '')))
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
    assert len(workers) == 2
    assert 'в формате MD' in workers[1]['task']
    if recovery_succeeds:
        assert answer == 'Сохранил перевод.'
    else:
        assert 'В этом ходе не получен результат в формате MD' in answer


@pytest.mark.parametrize(('query','files','expected'), [
    ('Создай a.csv и b.csv', ['a.csv'], 'с именем b.csv'),
    ('Создай a.csv и b.csv', ['output/A.csv', 'b.csv'], ''),
    ('Сохрани input.pdf как output.docx', ['input.pdf'], 'с именем output.docx'),
    ('Сохрани input.pdf как DOCX', ['file.docx'], ''),
    ('Создай отчёт в Word и PDF', ['~$report.docx', 'report.pdf'], 'в формате DOCX'),
    ('Создай отчёт в Word и PDF', ['report.docx', 'report.tmp.pdf'], 'в формате PDF'),
    ('Сохрани draft.pdf', ['draft.pdf'], ''),
    ('Объясни, как создать report.pdf', [], ''),
    ('Создай PDF или DOCX', ['result.docx'], ''),
    ('Создай PDF', None, ''),
])
def test_output_gap(query, files, expected):
    from app.services.deliverable_contract import requested_names, output_gap
    assert output_gap(requested_formats(query), requested_names(query), files) == expected


def test_second_named_output_kept():
    from app.services.deliverable_contract import requested_names
    task = 'Создай a.csv и b.csv'
    assert keep_requested(['a.csv'], ['a.csv','b.csv','b.tmp.csv'], requested_formats(task),
                          requested_names(task)) == ['a.csv','b.csv']


def test_structural_checks_on_cloud_files():
    from app.services.sandbox_client import _parse_deliverables
    import base64
    import io
    import json
    import zipfile

    def accepted(name, payload):
        return bool(_parse_deliverables(json.dumps([{'name': name, 'data_b64': base64.b64encode(payload).decode()}])))

    assert not accepted('manual.md', b' \n')
    assert not accepted('manual.pdf', b'%PDF-1.7\n')
    assert not accepted('report.xlsx', b'not an archive')
    for ext, main, part in [('pptx','ppt/presentation.xml','ppt/slides/slide1.xml'),
                             ('xlsx','xl/workbook.xml','xl/worksheets/sheet1.xml')]:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as archive:
            archive.writestr('[Content_Types].xml', '<Types/>')
            archive.writestr(main, '<root/>')
        assert not accepted('demo.'+ext, buf.getvalue())
        with zipfile.ZipFile(buf, 'a') as archive:
            archive.writestr(part, '<root/>')
        assert accepted('demo.'+ext, buf.getvalue())
