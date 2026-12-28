import pytest
from app.services.request_intent import classify_request


@pytest.mark.parametrize('prompt', [
    'привет. расскажи про нового героя в дота 2',
    'Расскажи про нового героя в доте 2',
    'Привет!\nКак зовут последнего героя в Dota 2?',
    'Кого добавили в Deadlock?',
    'Who is the latest Dota 2 hero?',
    'Объясни способности нового персонажа в Genshin',
])
def test_new_release(prompt):
    for history in ([], [{'role':'user','content':'Кто такой Рэм в Deadlock?'}]):
        intent = classify_request(prompt, history)
        assert intent.needs_web and not intent.local and intent.topic == 'games'


@pytest.mark.parametrize('prompt', [
    'Не ищи в интернете, расскажи про нового героя в Дота 2',
    'Придумай нового героя в дота 2',
    'Переведи: новый герой в дота 2',
    'Привет!',
    'Что такое Dota 2?',
])
def test_no_lookup(prompt):
    assert not classify_request(prompt).needs_web


def test_publisher_news():
    from app.services.game_news import announcement_text, steam_game
    assert steam_game('Дота 2') == 570
    assert steam_game('Dota 2 и Deadlock') is None
    data = {'appnews': {'appid': 570, 'newsitems': [
        {'title':'New hero', 'date':10000, 'feedname':'community', 'contents':'rumour'},
        {'title':'New hero', 'date':100, 'feedname':'steam_community_announcements', 'contents':'[img]a[/img]official'},
    ]}}
    assert not announcement_text(data, 123)
    text = announcement_text(data, 570)
    assert 'official' in text and 'rumour' not in text and '[img]' not in text
