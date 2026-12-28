import asyncio

import pytest

from app.services.request_intent import classify_request, forbids_web
from app.services.search_budget import (limited_search, respect_search_choice, search_tools_allowed,
                                        web_blocked)
from app.services.turn_focus import focus_note


def history(*turns):
    return [dict(role='user', content=t) for t in turns]


@pytest.mark.parametrize('query', [
    'Сделай таблицу с ценами на сегодня', 'Оформи в таблицу и проверь цены в интернете',
    'Привет!\nПроверь цены на сегодня', 'Составь список тарифов на сегодня',
])
def test_format_does_not_cancel_lookup(query):
    assert classify_request(query).needs_web


@pytest.mark.parametrize('query', [
    'Переведи: «найди курс евро на сегодня»', 'Сделай шаблон таблицы с ценами на сегодня',
    'Объясни как найти цену в Excel', 'Сократи этот текст: проверь цены в интернете',
])
def test_no_lookup_for_local_content(query):
    assert not classify_request(query).needs_web


@pytest.mark.parametrize('query', ['а для второго?', 'а если годовая?', 'нет, я имел в виду годовую подписку',
                                   'перепроверь, ты ошибся', 'еще раз цены посмотри пж'])
def test_price_clarification(query):
    result = classify_request(query, history('Сравни Gemini и GPT по цене', 'а для второго?'))
    assert result.needs_web and result.followup


def test_local_recheck_and_reset():
    for prior in ['Посчитай стоимость 4 билетов по 25 рублей', 'Объясни ценность дружбы', 'Переведи цену']:
        assert not classify_request('перепроверь', history(prior)).needs_web
    assert not classify_request('перепроверь', history('Сравни тарифы', 'Новая тема: 2+2')).needs_web
    assert 'пересчитай' in focus_note('Ты уверен?')
    assert not forbids_web('Найди статью «Как работать без интернета»')


def test_per_turn_tool_gate():
    import computer_tools
    from routing import turn_requires_web
    calls = []

    @limited_search(list)
    async def lookup(query):
        calls.append(query)
        return ['hit']

    @respect_search_choice
    async def ask(user_id, user_text):
        await asyncio.sleep(0)
        if user_id == 1:
            assert not turn_requires_web(user_text, 'director')
            assert search_tools_allowed('calculate')
            for name in ['browse_page', 'browse_visual', 'image_search', 'web_search', '$web_search', 'server_search']:
                assert not search_tools_allowed(name)
                assert 'отключил интернет' in await computer_tools.run_computer_tool(name, {}, user_id)
        return await lookup(user_text)

    async def run():
        blocked = 'Покажи цены на сегодня\nБез интернета, только мои данные'
        assert classify_request(blocked).web_forbidden
        assert await asyncio.gather(ask(1, blocked), ask(2, 'Проверь цены')) == [[], ['hit']]
        assert calls == ['Проверь цены']
        assert not web_blocked.get()

    asyncio.run(run())


def test_conflicting_comparison():
    from app.services.direct_quality import format_issue
    task = 'Что дешевле за год?'
    assert format_issue(task, 'Вариант А дешевле: 10 800 против 9600, то есть А дороже на 1200 ₽.')
    assert format_issue(task, 'План B дороже. План B дешевле.', checking_retry=True)
    assert not format_issue(task, 'А дешевле за месяц, зато А дороже при оплате за год.')
    assert not format_issue(task, 'А дешевле. Б дороже.')
    assert not format_issue(task, 'А дешевле первого варианта, но А дороже второго.')


def test_local_cost_comparison_uses_calculator_only_with_data():
    from app.services.answer_tools import computation_query
    prior = "Без интернета. Вариант А стоит 900 рублей за месяц, Б — 9600 рублей за год. Что дешевле за год и на сколько?"
    assert computation_query(prior)
    assert computation_query("Поправка: Б стоит 10500. Пересчитай разницу.", history(prior))
    assert not computation_query("Какой телефон дешевле сейчас: S26 или X300?")
    assert not computation_query("Найди в интернете, что выгоднее: 20 евро или 25 долларов")
    assert not computation_query("Что выгоднее: 10 руб. или 20 руб.? Сохрани в файл")
