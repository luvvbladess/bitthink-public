"""Positive and deliberately broken controls for the offline release gate."""
from app.services.deliverable_contract import requested_formats, requested_names, output_gap


def controls(score):
    results = []

    def check(key, passed, details):
        results.append(dict(id='delivery-' + key, passed=passed, errors=[] if passed else [details]))

    # Inputs, formats, acceptable alternatives, named outputs and temp-file lookalikes.
    requests = [
        ('manual', 'Переведи руководство.pdf и сохрани результат в Markdown', ['перевод.md'], ['extracted.txt']),
        ('drawing', 'Создай спецификацию в Excel и чертёж в DXF', ['лист.xlsx','план.dxf'], ['лист.xlsx']),
        ('report', 'Подготовь отчёт в Word и PDF', ['итог.docx','итог.pdf'], ['итог.docx','итог.tmp.pdf']),
        ('either', 'Сделай PDF или DOCX', ['plan.docx'], ['plan.txt']),
        ('mesh', 'Сохрани модель в GLB', ['ship.GLB'], ['ship.obj']),
        ('named', 'Создай a.csv и b.csv', ['a.csv','b.csv'], ['a.csv','old.csv']),
        ('image', 'Сохрани результат в JPEG', ['photo.jpg'], ['preview.png']),
        ('zip', 'Создай ZIP с PDF внутри', ['bundle.zip'], ['a.pdf']),
        ('conversion', 'Сохрани PDF как DOCX', ['out.docx'], ['in.pdf']),
        ('schedule', 'Создай план в MPP', ['project.mpp'], ['project.xml']),
        ('slides', 'Собери презентацию в PowerPoint', ['slides.pptx'], ['thumbnail.png']),
        ('cad', 'Создай STEP', ['part.stp'], ['part.stl']),
        ('table', 'Экспортируй данные в CSV', ['данные.csv'], ['~$данные.csv']),
        ('save-as', 'Сохрани plan.pdf как manual.docx', ['manual.docx'], ['plan.pdf','other.docx']),
        ('english', 'Create notes.md and table.csv', ['notes.md','table.csv'], ['table.csv']),
        ('pair', 'Сделай PDF и XLSX', ['план.pdf','расходы.xlsx'], ['план.pdf']),
    ]
    for key, query, good, broken in requests:
        groups, names = requested_formats(query), requested_names(query)
        check(key+'-recognized', bool(groups), 'output_not_recognized')
        for variant, files, expected in [('ok',good,[]), ('partial',broken,['missing_deliverables']),
                                         ('absent',[],['files_unverified'])]:
            case = dict(id=key,query=query,answer=dict(check_files=True))
            result = score(case, 'Документы готовы.', [], files=files)
            check(key+'-'+variant, result['errors'] == expected and result['passed'] == (not expected),
                  str(result['errors']))
        selected = good[:1]
        from app.services.deliverable_contract import keep_requested
        check(key+'-selection', not output_gap(groups,names,keep_requested(selected,good,groups,names)),
              'required_file_dropped')
    for key, query, valid, broken in [
        ('json','Только JSON','{"n":1}','{"n":1,"n":2}'),
        ('words','Напиши ровно 3 слова','Уже пора домой','Пора домой'),
        ('list','Дай ровно 2 пункта','1. А\n2. Б','1. А\n   - деталь'),
    ]:
        for label, answer, expected in [('valid',valid,True), ('invalid',broken,False)]:
            row = score(dict(id=key,query=query,answer=dict(check_format=True)), answer, [])
            check(key+'-'+label, row['passed'] == expected, str(row['errors']))
    for name, outcome, cost, seconds, errors in [
        ('pass','returned',.02,3,[]), ('expensive','returned',.11,4,['cost_budget']),
        ('slow','returned',.01,12,['latency_budget']), ('failed','error',.01,2,['tool_not_completed:read']),
    ]:
        case = dict(id=name, max_usd=.1, max_seconds=10, answer=dict(required_tools=['read']))
        row = score(case, 'Получены данные.', [], seconds=seconds, usage=[dict(estimated_usd=cost)],
                    tools=[dict(tool='read',outcome=outcome)])
        check(name, row['errors'] == errors, str(row['errors']))
    return results
