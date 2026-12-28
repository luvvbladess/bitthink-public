import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.services.direct_file_answer import named_file_reads, answer_named_files


@pytest.mark.parametrize('task', [
    'Сравни a.txt и b.txt. Исправь b.txt.',
    'Сравни a.txt и b.txt и замени колонку.',
    'Сравни a.txt и b.txt через GPT-6.2 Astra.',
    'Проведи юридический аудит a.txt и b.txt.',
    'Прочитай ../a.txt.',
    'Прочитай «мой файл.txt».',
    'Прочитай a.txt.bak.',
    'Сравни a.txt и b.pdf.',
    'Прочитай a.txt, не используй b.txt.',
    'Прочитай a.txt из папки архива.',
    'Сравни a.txt и b.txt, кроме b.txt.',
    'Прочитай a.txt или b.txt.',
])
def test_uncertain_and_multistep_requests_keep_planning(task):
    assert not named_file_reads(task, True, set())


def test_pdf_range_uses_only_the_named_attachment():
    task = 'Прочитай страницы 55–58 из handbook.pdf и кратко перескажи.'
    assert not named_file_reads(task, False, {'other.pdf'})
    reads = named_file_reads(task, False, {'handbook.pdf'})
    assert reads[0].args == {'filename': 'handbook.pdf', 'start_page': 55, 'end_page': 58}
    assert not named_file_reads(task.replace('58', '64'), False, {'handbook.pdf'})
    assert not named_file_reads(task.replace('55–58', '55 и 58'), False, {'handbook.pdf'})
    reads = named_file_reads(task, True, set())
    assert reads[0].args == {'path': 'handbook.pdf', 'start_line': 55, 'end_line': 58}


def test_sheet_range_selects_an_explicit_tab():
    task = 'Прочитай строки 120–125 листа «Доход за год» в budget.xlsx.'
    reads = named_file_reads(task, False, {'budget.xlsx'})
    assert reads[0].args == {'filename': 'budget.xlsx', 'sheet': 'Доход за год', 'start_line': 120, 'end_line': 125}


def test_docx_fast_path_requires_complete_requested_paragraphs():
    from app.services.direct_file_answer import _complete

    reads = named_file_reads('Прочитай абзацы 4–5 из notes.docx.', False, {'notes.docx'})
    assert [read.args for read in reads] == [{'filename': 'notes.docx', 'start_line': 4, 'end_line': 5}]
    output = 'DOCX: диапазон абзацев основного текста.\n4 | Текст\n5 | Итог'
    assert _complete(reads[0], output)
    assert not _complete(reads[0], output.rsplit('\n', 1)[0])
    assert not named_file_reads('Прочитай таблицу из notes.docx.', False, {'notes.docx'})


def test_long_docx_uses_the_verified_range_in_one_model_call(monkeypatch):
    import computer_tools
    import openai_client

    task = 'Прочитай абзацы 4–5 из notes.docx.'
    reads = named_file_reads(task, False, {'notes.docx'})
    messages = [
        {'role': 'system', 'content': 'Пользователь предоставил документ для контекста: notes.docx\n' + 'ARCHIVE ' * 4000},
        {'role': 'user', 'content': task},
    ]
    monkeypatch.setattr(computer_tools, 'run_computer_tool', AsyncMock(
        return_value='DOCX: диапазон абзацев основного текста.\n4 | Текст\n5 | Итог'))
    model = AsyncMock(return_value=('Готовый пересказ.', [], '', []))
    monkeypatch.setattr(openai_client, 'get_chat_response', model)
    result = asyncio.run(answer_named_files(reads, messages, 1, model='gpt-6-luna'))
    assert result[0] == 'Готовый пересказ.\n\nПрочитано: notes.docx, абз. 4–5.'
    model.assert_awaited_once()
    sent = str(model.call_args.args[0])
    assert '5 | Итог' in sent and 'ARCHIVE' not in sent


def test_read_before_model_and_fallback_for_partial_results(monkeypatch):
    import computer_tools
    import openai_client

    reads = named_file_reads('Сравни a.txt и b.txt.', True, set())
    messages = [{'role': 'user', 'content': 'Сравни a.txt и b.txt.'}]

    async def scenario():
        started = set()
        all_started = asyncio.Event()

        async def tool(name, args, user_id):
            assert name == 'workspace_read'
            started.add(args['path'])
            if len(started) == 2:
                all_started.set()
            await asyncio.wait_for(all_started.wait(), 1)
            return f"[{args['path']}: 1 строк; 9 байт; utf-8; показаны 1–1]\n1: DATA-{args['path']}"

        async def model(messages, **kwargs):
            assert started == {'a.txt', 'b.txt'}
            assert 'DATA-a.txt' in messages[-1]['content'] and 'DATA-b.txt' in messages[-1]['content']
            assert not kwargs['use_tools']
            return 'Готовое сравнение', [], '', []

        calls = AsyncMock(side_effect=model)
        monkeypatch.setattr(computer_tools, 'run_computer_tool', tool)
        monkeypatch.setattr(openai_client, 'get_chat_response', calls)
        result = await answer_named_files(reads, messages, 1, model='gpt-6.1-terra')
        assert result[0] == 'Готовое сравнение'
        calls.assert_awaited_once()
        monkeypatch.setattr(computer_tools, 'run_computer_tool', AsyncMock(
            return_value='[a.txt: 999 строк; 9000 байт; utf-8; показаны 1–200]\n[Продолжение: start_line=201]'))
        assert await answer_named_files(reads, messages, 1, model='gpt-6.1-terra') is None
        calls.assert_awaited_once()

    asyncio.run(scenario())


@pytest.mark.parametrize('desktop', [False, True])
def test_director_uses_file_result_without_planning(monkeypatch, desktop):
    import director_router as dr
    from app.services import direct_file_answer
    from app.services.desktop_context import desktop_executor
    from conversations import conversation_manager

    monkeypatch.setenv('ORCHESTRATOR_ECONOMY', '1')
    attachment = SimpleNamespace(attachment={'files': [{'name': 'a.txt'}, {'name': 'b.txt'}]})
    monkeypatch.setattr(conversation_manager, 'conversation_for_turn', lambda uid: SimpleNamespace(messages=[attachment]))
    monkeypatch.setattr(dr, '_plan_round', AsyncMock(side_effect=AssertionError('extra model round')))
    monkeypatch.setattr(dr, '_turn_has_images', lambda uid: False)
    monkeypatch.setattr(direct_file_answer, 'answer_named_files', AsyncMock(return_value=('Compared.', [], '', [])))
    monkeypatch.setattr(dr, '_update_status', AsyncMock())
    token = desktop_executor.set(AsyncMock() if desktop else None)
    try:
        task = 'Сравни a.txt и b.txt.'
        answer = asyncio.run(dr._run_director([{'role': 'user', 'content': task}], task, 1, None))
        assert answer[0] == 'Compared.'
        direct_file_answer.answer_named_files.assert_awaited_once()
        reads = direct_file_answer.answer_named_files.call_args.args[0]
        assert [call.name for call in reads] == ['workspace_read' if desktop else 'read_chat_document'] * 2
        dr._plan_round.assert_not_awaited()
    finally:
        desktop_executor.reset(token)


def test_verified_pdf_range_is_shown_with_answer(monkeypatch):
    import computer_tools
    import openai_client

    task = 'Прочитай страницы 55–56 из handbook.pdf и кратко перескажи.'
    reads = named_file_reads(task, False, {'handbook.pdf'})
    messages = [{'role': 'user', 'content': task}]
    monkeypatch.setattr(computer_tools, 'run_computer_tool', AsyncMock(
        return_value='PDF: handbook.pdf\nСтраница 55 из 210:\nОписание.\nСтраница 56 из 210:\nДанные.'))
    monkeypatch.setattr(openai_client, 'get_chat_response', AsyncMock(return_value=('Кратко о документе.', [], '', [])))
    result = asyncio.run(answer_named_files(reads, messages, 1, model='gpt-6.1-terra'))
    assert result[0].endswith('Прочитано: handbook.pdf, стр. 55–56.')
