from io import BytesIO

from docx import Document

from app.services.reply_cleanup import clean_reply, has_placeholder_link
from app.services.simple_docx import recover_ready_docx, request
from app.services.source_quality import evidence_issues
from app.services.subject_guidance import subject_for_query, subject_note


def test_removes_ui_disclaimer_and_incomplete_links_from_prose():
    answer = (
        'Уточните допуск на чертеже.\n\n'
        'Это отвечает нейросеть, стоит перепроверять ответы.\n'
        'См. [пункт 5](#) и [публикацию](https://www.iso.org/standard/).\n'
        '```text\nЭто отвечает нейросеть, стоит перепроверять ответы.\n```'
    )
    assert 'placeholder_citation' in evidence_issues(answer, [])
    cleaned = clean_reply(answer)
    assert cleaned.count('стоит перепроверять ответы') == 1
    assert 'Уточните допуск на чертеже.' in cleaned
    assert 'См. пункт 5 и [публикацию](https://www.iso.org/standard/).' in cleaned


def test_drawing_and_parallel_diodes_need_verified_inputs():
    task = 'Достаточен ли тепловой запас у параллельных диодов по этому чертежу?'
    assert subject_for_query(task) == 'engineering'
    guidance = subject_note(task)
    assert 'неравномерность тока' in guidance
    assert 'размеры, допуски и единицы' in guidance


def test_link_examples_in_code_and_json_do_not_trigger_citation_repair():
    assert not has_placeholder_link('Пример Markdown: `[Ссылка](#)`.')
    assert not has_placeholder_link('```md\n[Ссылка](https://example.com)\n```')
    assert not has_placeholder_link('{"markdown": "[Ссылка](#)"}')
    assert has_placeholder_link('См. [источник](#). Пример: `[раздел](#)`.')


def test_recovers_a_complete_docx_draft_but_not_an_outline_or_duplicate():
    task = 'Подготовь раздел ПМИ в DOCX'
    draft = (
        '# Порядок испытаний\n\n'
        'Подключите образец к испытательному стенду. Дождитесь перехода стенда в готовность. '
        'Запустите три контрольных цикла и внесите длительность каждого цикла в журнал. '
        'Выключите стенд после завершения проверки.'
    )
    file = recover_ready_docx(task, draft, [])
    assert file['filename'].endswith('.docx')
    assert Document(BytesIO(file['bytes'])).paragraphs[0].text == 'Порядок испытаний'
    assert recover_ready_docx(task, draft, [file]) is None
    assert recover_ready_docx(task, draft + '\n\n[Вставить данные]', []) is None
    assert recover_ready_docx('Подготовь два документа в DOCX', draft, []) is None
    assert not request('Подготовь раздел ПМИ в DOCX по приложенному чертежу')
