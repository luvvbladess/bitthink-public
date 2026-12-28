"""A shared, request-local retrieval budget, including parallel and fallback calls."""
from contextvars import ContextVar
from dataclasses import dataclass, field
from functools import wraps
import asyncio
import copy
import re
import json


@dataclass
class SearchBudget:
    searches: int = 2
    reads: int = 3
    broad: bool = field(default=False, init=False)
    queries: set = field(default_factory=set)
    pages: set = field(default_factory=set)
    page_views: dict = field(default_factory=dict)
    pending: dict = field(default_factory=dict, repr=False)

    @property
    def search_left(self):
        return max(0, self.searches - len(self.queries))

    @property
    def read_left(self):
        return max(0, self.reads - len(self.pages))

    def evidence_text(self):
        """A reserve model reuses observations, rather than searching again."""
        found = []
        seen = set()
        remaining = 9000
        for task in self.pending.values():
            if not task.done() or task.cancelled() or task.exception() is not None:
                continue
            result = task.result()
            rows = result.get('results', []) if isinstance(result, dict) else result if isinstance(result, list) else [result]
            for row in rows:
                if isinstance(row, dict):
                    row = {key: row[key] for key in ('title', 'url', 'snippet', 'content', 'text') if key in row}
                text = json.dumps(row, ensure_ascii=False) if isinstance(row, dict) else str(row)
                if text.startswith('URL: ') and '\nЗапрос: ' in text:
                    address, _, content = text.partition('\n')
                    _, _, body = content.partition('\n\n')
                    text = address + '\n\n' + body
                text = text[:3000]
                if not text or text in seen or remaining <= 0:
                    continue
                seen.add(text)
                found.append(text[:remaining])
                remaining -= len(found[-1])
        return '\n'.join(found)


current_search_budget = ContextVar('search_budget', default=None)
_active_lookup = ContextVar('active_search_lookup', default=None)
LIMIT_NOTE = 'Лимит поиска для этого ответа достигнут. Заверши ответ по уже полученным данным; кратко укажи конкретные пробелы.'
SEARCH_PLAN = ('Для простого факта начни с одного запроса с названием объекта, задачей и важными '
               'ограничениями (бюджет, регион, период). Не добавляй текущий год автоматически. '
               'Не отправляй личные данные и закрытые материалы в поиск. Для независимых частей задачи используй отдельные запросы. Проверь первоисточник, дату и точное имя. Если выдача не по теме, попробуй оригинальное название или язык источника. Следующие запросы направляй на конкретные пробелы, '
               'без синонимичного повторения успешного поиска. Если источник недоступен или '
               'открылся без нужной таблицы, попробуй независимый источник вместо повторного чтения той же страницы. '
               'При расхождении проверь версию, дату и условия по первоисточнику. '
               'Для сравнения сначала открой источник по каждому варианту, затем сверь существенные условия по другим страницам. Для обзора охвати разные позиции. Не считай выдачу прочитанной страницей. В запросе к поиску сохраняй '
               'точную версию, артикул и явно указанный домен. Если первоисточник недоступен, ищи '
               'другую официальную страницу или публичную копию с совпадающими реквизитами. '
               'Ставь прямую ссылку рядом с подтверждённым выводом. Уточни, что осталось непроверенным. '
               'Открывай лишь нужные страницы; '
               'для изменений оформления и уже приложенных данных поиск не нужен. '
               'После получения достаточных данных сразу дай результат.')


web_blocked = ContextVar('web_blocked', default=False)
WEB_TOOLS = frozenset({'web_search', '$web_search', 'server_search', 'browse_page', 'browse_visual', 'image_search'})


def respect_search_choice(function):
    @wraps(function)
    async def wrapped(user_id, user_text, *args, **kwargs):
        from app.services.request_intent import forbids_web
        token = web_blocked.set(web_blocked.get() or forbids_web(user_text))
        try:
            return await function(user_id, user_text, *args, **kwargs)
        finally:
            web_blocked.reset(token)
    return wrapped


def search_turn(function):
    @wraps(function)
    async def wrapped(*args, **kwargs):
        if current_search_budget.get() is not None:
            return await function(*args, **kwargs)
        budget = SearchBudget(4, 6) if kwargs.get('research') else SearchBudget()
        token = current_search_budget.set(budget)
        try:
            return await function(*args, **kwargs)
        finally:
            # No references to page contents or in-flight requests survive a turn.
            for task in budget.pending.values():
                if not task.done():
                    task.cancel()
            if budget.pending:
                await asyncio.gather(*budget.pending.values(), return_exceptions=True)
            current_search_budget.reset(token)
    return wrapped


def limited_search(empty):
    def decorate(function):
        @wraps(function)
        async def wrapped(query, *args, **kwargs):
            if web_blocked.get():
                return empty()
            budget = current_search_budget.get()
            if budget is None:
                return await function(query, *args, **kwargs)
            # Preserve word order, quoted phrases and negations: they change intent.
            normalized = ' '.join(str(query).casefold().split())
            sites = kwargs.get('sites') or (args[0] if args and isinstance(args[0], list) else [])
            key = (normalized, tuple(sorted(str(x).casefold() for x in sites)))
            if _active_lookup.get() == key:
                return await function(query, *args, **kwargs)
            cache_key = (function.__module__, function.__name__, key, kwargs.get('recovery', False))
            if cache_key in budget.pending:
                return copy.deepcopy(await budget.pending[cache_key])
            if key not in budget.queries:
                if not budget.search_left:
                    return empty()
                # Reserve before awaiting, so parallel calls share the ceiling.
                budget.queries.add(key)
            async def execute():
                token = _active_lookup.set(key)
                try:
                    return await function(query, *args, **kwargs)
                finally:
                    _active_lookup.reset(token)
            task = asyncio.create_task(execute())
            budget.pending[cache_key] = task
            return copy.deepcopy(await task)
        return wrapped
    return decorate


def search_tools_allowed(name):
    if web_blocked.get() and name in WEB_TOOLS:
        return False
    budget = current_search_budget.get()
    if budget is None:
        return True
    if name in {'web_search', '$web_search', 'server_search'}:
        return bool(budget.search_left)
    if name == 'browse_page':
        return bool(budget.read_left or budget.pages)
    if name == 'browse_visual':
        return bool(budget.read_left)
    return True


def configure_request_budget(intent, query):
    budget = current_search_budget.get()
    if budget and intent.needs_web and (
            intent.task in {'comparison', 'recommendation'}
            or re.search(r'(?i)исследован|стать[юи]\s+\d', query or '')):
        budget.searches = max(budget.searches, 4)
        budget.reads = max(budget.reads, 6)
