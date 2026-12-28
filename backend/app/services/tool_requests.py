"""Tool visibility and request checks shared across provider protocols."""
import json
import re
from contextvars import ContextVar


employee_tool_request: ContextVar[str | None] = ContextVar('employee_tool_request', default=None)

_OPTIONAL_TOOLS = (
    (frozenset({'gmail_list', 'gmail_read', 'gmail_attachments', 'gmail_send',
                'google_mail_search', 'google_mail_read', 'google_mail_send'}),
     re.compile(r'почт|письм|писем|вложени.{0,30}из.{0,12}письма|gmail|e-?mail|inbox|outlook|mailbox|@', re.I)),
    (frozenset({'google_calendar_events', 'google_calendar_create'}),
     re.compile(r'календар|встреч|мероприят|занятост|calendar|meeting|appointment', re.I)),
    (frozenset({'task_list', 'task_create', 'task_control'}),
     re.compile(r'поручен|фонова|напомн|по расписанию|ежеднев|еженед|запланир|отслежива|schedule|remind|background|monitor', re.I)),
    (frozenset({'save_skill', 'delete_skill'}),
     re.compile(r'скил|навык|\bskill\b', re.I)),
    (frozenset({'mcp_discover', 'mcp_call'}),
     re.compile(r'\bmcp\b|коннектор|connector|подключ[её]нн\w* сервис', re.I)),
    (frozenset({'forget_access'}),
     re.compile(r'забуд|отозв|удали.{0,30}доступ|forget|revoke', re.I)),
)


def employee_tools(names: set[str]) -> set[str]:
    request = employee_tool_request.get()
    if request is None:
        return names
    for family, intent in _OPTIONAL_TOOLS:
        if not intent.search(request):
            names -= family
    return names


def active_function_schemas(tools):
    schemas = {}
    for tool in tools:
        if tool.get('type') == 'function':
            function = tool.get('function', tool)
            schemas[function['name']] = function.get('parameters') or {}
    return schemas


def parse_tool_request(name, raw, schemas):
    if name not in schemas:
        return None, 'Инструмент недоступен на этом шаге. Действие не выполнялось. Выбери инструмент из текущего списка или заверши ответ.'
    try:
        args = json.loads(raw or '{}')
    except (TypeError, ValueError):
        args = None
    if not isinstance(args, dict):
        return None, 'Аргументы должны быть JSON-объектом. Действие не выполнялось.'
    missing = [key for key in schemas[name].get('required', ()) if key not in args or args[key] is None]
    if missing:
        return None, f"Заполни обязательные аргументы: {', '.join(missing)}. Действие не выполнялось."
    for key, spec in schemas[name].get('properties', {}).items():
        if key in args and spec.get('type') == 'array' and not isinstance(args[key], list):
            return None, f"Аргумент {key} должен быть массивом. Действие не выполнялось."
    return args, ''
