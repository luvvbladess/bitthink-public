import asyncio
import pytest

from app.services.request_intent import classify_request
from app.services.search_budget import current_search_budget, search_turn
from app.services.search_reading import read_hits


@pytest.mark.parametrize('prompt, expected', [
    ('Как устроен GPS? Дай прямую ссылку на документацию', True),
    ('Объясни изменения в Python 3.14', True),
    ('Расскажи про часы работы Эрмитажа', True),
    ('Сколько длится поездка на Staten Island Ferry?', True),
    ('Объясни закон Ома', False),
    ('Переведи: дай ссылку на документацию Python 3.14', False),
    ('Без интернета объясни изменения в Python 3.14', False),
    ('Что такое режим работы?', False),
])
def test_lookup(prompt, expected):
    assert classify_request(prompt).needs_web is expected


def test_prefetch(monkeypatch):
    import computer_tools
    calls = []

    async def browse(url, query=''):
        calls.append(url)
        if 'other' in url:
            return f'URL: {url}\n\nYou’re offline. ' + 'site navigation ' * 10
        return f'URL: {url}\n\n' + 'Confirmed page content ' * 10

    monkeypatch.setattr(computer_tools, '_browse_public', browse)

    @search_turn
    async def run():
        rows = [dict(url='https://'+path, snippet='discovered') for path in
                ('example.org/a?utm_source=openai', 'example.org/a', 'example.org/b',
                 'other.org/', 'third.org/', 'user:pw@example.org/')]
        context, items = await read_hits('query', rows, 5)
        assert current_search_budget.get().read_left == 1
        assert sorted(calls) == ['https://example.org/a', 'https://other.org/']
        assert [i['evidence_state'] for i in items] == ['read', 'snippet', 'snippet', 'snippet']
        assert 'Confirmed page content' in context and 'offline' not in context

    asyncio.run(run())
