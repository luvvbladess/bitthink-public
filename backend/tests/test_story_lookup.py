import pytest
from app.services.request_intent import classify_request
from routing import turn_requires_web

@pytest.mark.parametrize('prompt', [
    'кто йтакой Рэм по лору из ДедЛока', 'кто такой Рэм по лору из ДедЛока',
    'Расскажи предысторию Сильваны из Warcraft', 'Кто такая Джинкс из Аркейна?',
    'Who is Mel from Arcane?',
])
def test_story_lookup_in_both_modes(prompt):
    from director_router import needs_research
    intent = classify_request(prompt)
    assert intent.needs_web and not intent.local
    assert turn_requires_web(prompt, 'auto')
    assert needs_research(prompt, False)
    assert 'биографии' in intent.note()


@pytest.mark.parametrize('prompt', [
    'Без интернета расскажи про героя по лору', 'Переведи: Who is Mel from Arcane?',
    'Придумай лор персонажа', 'Расскажи, что такое лор', 'Кто такой ЛОР?',
    'Сократи биографию героя по канону', 'Кто такой Андрей из нашего отдела?',
])
def test_local_story(prompt):
    assert not classify_request(prompt).needs_web
    assert not turn_requires_web(prompt, 'auto')

