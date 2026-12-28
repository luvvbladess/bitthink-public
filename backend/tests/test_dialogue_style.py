import pytest
from app.services.answer_quality import answer_quality_note
from app.services.dialogue_style import dialogue_style
from app.services.response_policy import compact_messages
from app.services.request_intent import classify_request


@pytest.mark.parametrize('task,fragment', [
    ('Ты уверен, что это верно?', 'спорный тезис'),
    ('Хочу выговориться, без советов', 'без разбора'),
    ('Как тебе идея?', 'собственную оценку'),
    ('Я наконец-то сдал экзамен, ура!', 'Раздели радость'),
    ('Объясни простыми словами', 'знакомом примере'),
    ('Составь чек-лист переезда', '- [ ]'),
    ('Разбери глубже', '[!DETAILS]'),
    ('Сравни две сметы', 'первом столбце'),
])
def test_style_survives_compaction(task, fragment):
    note = answer_quality_note(task)
    assert note.count(fragment) == 1
    packed = compact_messages([dict(role='system', content=note),dict(role='user', content=task)])
    assert fragment in packed[0]['content']


@pytest.mark.parametrize('query', ['Только JSON. Сравни цены', 'Переведи: хочу выговориться',
                                   'Привет', 'Процитируй: ура', 'Напиши только код'])
def test_plain(query):
    assert not dialogue_style(query)


def test_quick_check():
    task = 'Проверь в интернете ключевые утверждения предыдущего ответа. Приведи ссылки на первоисточники, исправь ошибки и укажи, что подтвердить не удалось.'
    assert classify_request(task).needs_web
    assert '[!DETAILS]' not in dialogue_style('Коротко, но подробно')


def test_choice_and_revision_hints():
    assert 'чёткой рекомендации' in dialogue_style('Что лучше выбрать: FastAPI или Django?')
    assert 'что изменил' in dialogue_style('Поправь этот абзац, сделай живее')
