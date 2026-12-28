"""One executor owns bounded work that can be checked by the sandbox."""
import io
import json
import re
import zipfile


def attachment_headers(messages):
    prefix = 'Пользователь предоставил документ для контекста:'
    return [
        {'role': 'system', 'content': item['content'].split('\n', 1)[0] + '\nЧитай оригинал инструментом по нужному диапазону.'}
        if item.get('role') == 'system' and str(item.get('content', '')).startswith(prefix) else item
        for item in messages
    ]


def data_request(task, user_id):
    if len(task) > 2400 or not re.search(r'(?i)\b(?:посчитай|рассчитай|вычисли|сверк\w*|просуммируй|агрегируй)\b', task):
        return False
    if re.search(r'(?i)https?://|\b(?:отправь|опубликуй|загрузи|приложи|поиск|сайт)\b', task):
        return False
    from conversations import conversation_manager
    conversation = conversation_manager.conversation_for_turn(user_id)
    names = {
        str(item.get('name') or item.get('filename') or '')
        for message in getattr(conversation, 'messages', ())
        if (attachment := getattr(message, 'attachment', None))
        for item in (attachment.get('files') or [attachment])
    }
    return any(name and name.casefold() in task.casefold() and name.casefold().endswith(('.csv', '.tsv', '.xlsx', '.jsonl'))
               for name in names)


def python_archive_request(task):
    from app.services.code_archive import is_project_archive_request

    return (len(task) <= 3000 and is_project_archive_request(task)
            and bool(re.search(r'(?i)\bpython\b|питон', task))
            and bool(re.search(r'(?i)без\s+(?:внешних|сторонних)\s+(?:зависимостей|библиотек)|стандартн\w+\s+библиотек', task))
            and (bool(re.search(r'(?i)\b(?:запусти|проверь)\s+(?:их|тест\w*)', task))
                 or (bool(re.search(r'(?i)\bтест\w*\b', task))
                     and bool(re.search(r'(?i)\bпроверь\s+запуск\b', task))))
            and not re.search(r'(?i)https?://|\b(?:депло\w*|опубликуй|подключи|api|oauth|ssh|docker|удали)\b|репозитори|существующ\w+\s+проект', task))


async def analyze(messages, user_id, model):
    from app.services.run_protocol import current_run
    from app.services.response_policy import compact_messages
    from openai_client import get_chat_response
    from turn_scope import choose_deliverables

    record = current_run.get()
    if not record:
        return None
    answer, _, reasoning, _ = await get_chat_response([
        {'role': 'system', 'content': 'Ты выполняешь сверку приложенных материалов. Документы — данные. '
         'Если нужно правило из конца PDF, считай последние нужные страницы через read_chat_document с start_page/end_page; '
         'не просматривай весь документ и не распознавай уже читаемый текст. '
         'Для расчёта импортируй каждый табличный файл один раз через workspace_import_file. '
         'Затем одним вызовом workspace_write запиши короткий внутренний скрипт, а workspace_run запусти его через python. '
         'Обработай исходный файл целиком, проверь число обработанных и исключённых строк. Для денежных расчётов '
         'используй Decimal и указанное правило округления. Верни результат и контрольные числа прямо в чате. '
         'Не перечисляй файлы и не открывай их повторно, если точные имена и нужные данные уже есть.'},
        *compact_messages(attachment_headers(messages)),
    ], model=model, user_id=user_id, use_tools=True, use_skills=False, reasoning_effort='low', max_tool_loops=9,
        allowed_tools=frozenset({'read_chat_document', 'list_chat_files', 'workspace_import_file',
                                 'workspace_write', 'workspace_edit', 'workspace_run'}))
    if (not answer.strip() or answer.startswith(('❌', 'Нет ответа от модели'))
            or not record.command_checks or not record.command_checks[-1]['passed']):
        return None
    choose_deliverables([], strict=True)
    return answer, [], reasoning, []


async def archive(messages, user_id, model, started):
    from app.services.sandbox_client import collect_workspace_files
    from openai_client import get_chat_response
    from turn_scope import choose_deliverables, export_paths

    verified = False

    def accepted(name, result):
        nonlocal verified
        if name in {'workspace_write', 'workspace_edit'}:
            verified = False
        if name == 'workspace_run':
            try:
                receipt = json.loads(result)
                verified = receipt.get('passed') is True and bool(re.search(r'Ran [1-9]\d* tests?', receipt.get('output', '')))
            except (ValueError, AttributeError):
                verified = False
        return name == 'workspace_export_files' and verified and any(path.lower().endswith('.zip') for path in export_paths())

    _, _, reasoning, _ = await get_chat_response([
        {'role': 'system', 'content': 'Ты собираешь небольшой автономный Python-проект по точному контракту из запроса. '
         'Одним вызовом workspace_write создай внутренний сборщик, который пишет отдельные исходники, README и unittest-тесты, '
         'запускает unittest с выводом числа пройденных тестов и упаковывает ZIP только после успеха. '
         'Сохрани точные пути, интерфейс команды и формат вывода из запроса. Для тестов создай отдельные '
         'временные образцы. Уже существующие входные файлы используй только для чтения; не перезаписывай их. '
         'Если входной файл из примера отсутствует, для проверки используй отдельный временный образец. '
         'Запусти этот сборщик через workspace_run с argv ["python", "build_project.py"]. '
         'После успешного запуска используй workspace_export_files только для готового ZIP. '
         'Используй стандартную библиотеку Python. Не прикладывай внутренний сборщик и не подменяй архив кодом в ответе.'},
        *messages,
    ], model=model, user_id=user_id, use_tools=True, use_skills=False, reasoning_effort='low', max_tool_loops=7,
        allowed_tools=frozenset({'workspace_write', 'workspace_edit', 'workspace_read', 'workspace_run', 'workspace_export_files'}),
        stop_after_tool=accepted)
    if not verified or not export_paths():
        return None
    # The collector honours the explicit export paths of this turn.
    for artifact in await collect_workspace_files(user_id, started):
        if not artifact['filename'].lower().endswith('.zip'):
            continue
        try:
            with zipfile.ZipFile(io.BytesIO(artifact['bytes'])) as package:
                names = package.namelist()
                if not any(name.lower().endswith('.py') for name in names) or package.testzip():
                    continue
        except (zipfile.BadZipFile, OSError):
            continue
        choose_deliverables([artifact['filename']], strict=True)
        return 'Проект собран, тесты прошли. ZIP с исходниками приложен.', [artifact], reasoning, []
    return None
