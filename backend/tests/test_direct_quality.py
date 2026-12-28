import pytest
from app.services.direct_quality import reasoning_focus, format_issue
from app.services.response_policy import compact_model


@pytest.mark.parametrize('task', [
    'Сравни два плана переезда по срокам и рискам, выбери лучший и обоснуй выбор',
    'Объясни, почему эти выводы противоречат друг другу, и приведи контрпример',
    'Объясни, как распределить задачи, если у нас не больше 8 часов и минимум 3 проверки, учти зависимости',
])
def test_direct_depth(task):
    assert reasoning_focus(task)
    assert compact_model(task, ['gpt-6-sol', 'gpt-6-luna']) == 'gpt-6-sol'
    assert compact_model(task, ['gpt-6-luna']) == 'gpt-6-luna'
    assert compact_model(task, ['gpt-6-sol', 'gpt-6-luna'], context_chars=70000) != 'gpt-6-sol'


@pytest.mark.parametrize('task', ['Привет!', 'Что такое Python?', 'Переведи: докажи теорему', 'Сравни строки'])
def test_basic(task):
    assert not reasoning_focus(task)


def test_lookup():
    assert 'профиль' in reasoning_focus('кто йтакой Рэм по лору из ДедЛока', web=True)


@pytest.mark.parametrize('answer', ['{"n":1,}', '{"n":1,"n":2}', '[NaN]'])
def test_invalid_json(answer):
    assert format_issue('Только JSON', answer)
    assert not format_issue('Объясни JSON', answer)
    assert not format_issue('Только JSON', '{"n":2}', checking_retry=True)
    assert format_issue('Только JSON', 'Не могу', checking_retry=True)


def test_exact_words():
    assert not format_issue('Напиши ровно 3 слова', 'Это кто-то другой.')
    assert format_issue('Напиши ровно 3 слова', 'Два слова.')
    assert not format_issue('Напиши до 3 слов', 'Два слова.')
    assert not format_issue('Переведи: напиши ровно 3 слова', 'Write exactly three words.')


def test_supplied_alternatives_do_not_trigger_shopping():
    from app.services.request_intent import classify_request
    from app.services.response_policy import compact_answer_kind
    task = 'Сравни два плана переезда по срокам и рискам. А: доставка 4 ч, сборка 3 ч. Б: доставка 2 ч, сборка 4 ч. Закончить нужно за 8 часов.'
    assert not classify_request(task).needs_web
    assert compact_answer_kind(task) == 'text'
    for extra in [' Проверь в интернете.', ' Найди актуальные цены.', ' Дай ссылки на источники.']:
        assert classify_request(task + extra).needs_web
