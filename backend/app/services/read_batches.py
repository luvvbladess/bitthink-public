"""Bounded parallel reads, repeat-read compaction, and safe error classification."""
import asyncio
import hashlib
import json
import re
from typing import Any

from app.billing.quota import QuotaError

PARALLEL_READS = frozenset({
    'calculate',
    'web_search', 'server_search', 'browse_page', 'browse_visual', 'image_search',
    'project_search', 'project_read', 'project_result_read',
    'workspace_read', 'workspace_ls', 'workspace_glob', 'workspace_grep',
    'read_chat_document', 'list_chat_files', 'search_chats', 'recent_chats',
    'list_skills', 'load_skill', 'read_skill_resource',
    'list_connectors', 'get_capabilities',
})

MUTABLE_READ_TOOLS = frozenset({
    'workspace_read', 'workspace_ls', 'workspace_glob', 'workspace_grep',
    'project_search', 'project_read', 'project_result_read',
    'list_skills', 'load_skill', 'read_skill_resource',
    'list_connectors',
})

_ERROR_PREFIX_RE = re.compile(
    r'^(?:❌|error\b|ошибка\b|не удалось|нет доступа|инструмент|файл\b.{0,40}не найден)',
    re.I,
)


def _canonical_args(args: Any) -> str:
    if isinstance(args, str):
        try:
            args = json.loads(args or '{}')
        except (ValueError, RecursionError):
            return args
    try:
        return json.dumps(args or {}, sort_keys=True, ensure_ascii=False, default=str)
    except (TypeError, ValueError, RecursionError):
        return str(args)


def _is_error_text(text: str) -> bool:
    stripped = (text or '').strip()
    if not stripped or _ERROR_PREFIX_RE.match(stripped):
        return True
    if stripped.startswith('{'):
        try:
            data = json.loads(stripped)
            if isinstance(data, dict) and (data.get('error') or data.get('ok') is False or data.get('success') is False):
                return True
        except (ValueError, TypeError, RecursionError):
            pass
    return False


class ToolReadMemory:
    """Per-run dedup for repeated large read outputs within a single model conversation."""

    def __init__(self) -> None:
        self._seen: dict[tuple[str, str], tuple[str, str]] = {}

    def invalidate_if_mutating(self, name: str) -> None:
        if name in PARALLEL_READS:
            return
        for key in [k for k in self._seen if k[0] in MUTABLE_READ_TOOLS]:
            self._seen.pop(key, None)

    def compact_or_record(self, call_id: str, name: str, args: Any, text: str) -> str:
        if name not in PARALLEL_READS or len(text) < 300 or _is_error_text(text):
            return text
        if name == 'workspace_read':
            from app.services.desktop_context import desktop_executor
            if desktop_executor.get() is not None:
                return text  # Earlier output may have been compacted out of context.
        key = (name, _canonical_args(args))
        digest = hashlib.sha256(text.encode('utf-8', errors='replace')).hexdigest()
        prev = self._seen.get(key)
        if prev and prev[1] == digest and prev[0] and prev[0] != call_id:
            return json.dumps(
                {
                    'same_as_tool_call': prev[0],
                    'tool': name,
                    'note': 'Результат без изменений уже есть в этом диалоге. Используй ранее прочитанные данные или измени параметры запроса.',
                },
                ensure_ascii=False,
            )
        self._seen[key] = (call_id or name, digest)
        return text


def tool_error_message(exc: Exception, *, json_format: bool = False) -> str:
    """Classify tool exceptions into safe, actionable hints without leaking internals."""
    if isinstance(exc, (TimeoutError, asyncio.TimeoutError)):
        kind = 'tool_timeout'
        msg = 'Инструмент не успел ответить за отведённое время. Сузь запрос, уменьши объём чтения или проверь состояние перед повтором.'
    elif isinstance(exc, (ConnectionError, OSError)):
        kind = 'tool_connection_error'
        msg = 'Сетевая ошибка или сбой доступа к ресурсу. Проверь состояние или попробуй другой источник.'
    elif isinstance(exc, (ValueError, TypeError)):
        kind = 'invalid_arguments'
        msg = 'Некорректные параметры инструмента. Проверь аргументы перед повтором.'
    else:
        kind = 'tool_failed'
        msg = 'Ошибка выполнения инструмента. Проверь текущее состояние: действие могло выполниться частично.'
    if json_format:
        return json.dumps({'error': kind, 'message': msg}, ensure_ascii=False)
    return msg


def read_run(calls, start, offered):
    end = start
    readable = PARALLEL_READS & offered
    while end < len(calls) and getattr(calls[end], 'name', None) in readable:
        end += 1
    return calls[start:end]


async def read_batch(calls, offered, execute):
    if len(calls) < 2 or any(getattr(call, 'name', '') not in PARALLEL_READS
                             or getattr(call, 'name', '') not in offered for call in calls):
        return None
    limit = asyncio.Semaphore(3)

    async def one(call):
        async with limit:
            try:
                return await execute(call)
            except (asyncio.CancelledError, QuotaError):
                raise
            except Exception:
                # One failing read must not discard successful siblings. No raw
                # exception text: it can include signed URLs or credentials.
                return 'Ошибка чтения источника. Используй доступные результаты; этот источник не подтверждён.'

    shared = {}
    jobs = []
    for call in calls:
        arguments = str(getattr(call, 'arguments', '{}'))
        try:
            arguments = json.dumps(json.loads(arguments or '{}'), sort_keys=True)
        except (ValueError, RecursionError):
            pass
        key = (call.name, arguments)
        if key not in shared:
            shared[key] = asyncio.create_task(one(call))
        jobs.append(shared[key])
    try:
        return await asyncio.gather(*jobs)
    finally:
        for job in jobs:
            if not job.done():
                job.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)
