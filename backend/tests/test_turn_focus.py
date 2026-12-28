import pytest

from app.services.direct_quality import format_issue
from app.services.request_intent import classify_request
from app.services.response_policy import chat_followup_note
from app.services.turn_focus import focus_note, scoped_history
from model_context import MEMORY_LABEL


def user(text):
    return dict(role='user', content=text)


@pytest.mark.parametrize('task', ['дава1 сначала первые 2', 'Давай сначала первые два пункта',
                                  'пункты 1 и 3', 'тогда только вторую идею'])
def test_ordered_choice(task):
    history = [user('Какие есть варианты?'), dict(role='assistant', content='1. А\n2. Б\n3. В')]
    assert classify_request(task, history).followup
    assert 'выбранным вариантом' in chat_followup_note(task, history + [user(task)])
    assert not chat_followup_note(task, history + [user('Другая задача'), user(task)])
    assert not classify_request(task).followup


def test_reset_is_durable_and_non_destructive():
    policy = dict(role='system', content='policy')
    memory = dict(role='system', content=MEMORY_LABEL + '. GPT')
    task = 'Новая тема: квартира'
    rows = [policy, user('Сравни Gemini и GPT'), memory, dict(role='assistant', content='GPT')]
    assert scoped_history(rows, task) == [policy]
    rows.append(user(task))
    assert scoped_history(rows, task, packed=True) == [policy, user(task)]
    assert scoped_history(rows, 'А цена?') == [policy, user(task)]
    assert len(rows) == 5
    assert classify_request('А цена?', rows).topic != 'ai'
    assert scoped_history(rows[:4], 'Переведи: новая тема') == rows[:4]


def test_rich_input_preserved():
    row = user([dict(type='image_url'), dict(type='text', text='Другой вопрос: что на фото?')])
    assert scoped_history([user('old'), row], 'Другой вопрос: что на фото?', packed=True) == [row]


def test_topic_precedence():
    assert classify_request('А как играть за этого героя в Dota 2?', [user('Объясни GPT')]).topic == 'games'
    assert classify_request('А цены?', [user('Сравни Gemini и GPT')]).topic == 'ai'


def test_dynamic_guidance():
    assert 'поправку' in focus_note('Нет, я про Dota 2')
    assert 'служебный' in focus_note('Сравни варианты и выбери лучший')
    assert 'мотив' in focus_note('Меня бесит команда, хочу выговориться')
    assert 'холст' in focus_note('Объясни, только текстом')
    assert not focus_note('Переведи: просто ответь, мне тяжело')
    assert 'SECRET' not in focus_note('Поправка: SECRET')
    assert not focus_note('Привет')


@pytest.mark.parametrize('task', ['Дай ровно 3 пункта', 'Предложи ровно 3 варианта', 'List exactly 3 items'])
def test_list_repair(task):
    assert format_issue(task, '1. Один\n   - деталь\n2. Два')
    assert not format_issue(task, '1. Один\n   - деталь\n2. Два\n3. Три', checking_retry=True)
    assert format_issue(task, '❌ ошибка', checking_retry=True)
    assert format_issue(task, 'Текст', checking_retry=True)
    assert not format_issue('Переведи: ' + task, '- one')
    assert not format_issue(task + ' в таблице', '| A |')

def test_chain_stops_at_new_subject():
    rows = [user('Сравни Gemini и GPT'), user('Подробнее'), user('Давай второй')]
    assert classify_request('А цены?', rows).topic == 'ai'
    assert classify_request('А цены?', rows + [user('Расскажи о креслах')]).topic == 'general'


@pytest.mark.parametrize('retry,expected', [('1. А\n2. Б\n3. В', '1. А\n2. Б\n3. В'),
                                             ('1. А', '1. А\n2. Б')])
def test_one_tool_free_repair(monkeypatch, retry, expected):
    import asyncio
    from unittest.mock import AsyncMock
    import config
    from handlers import core

    manager = core.conversation_manager
    monkeypatch.setattr(manager, 'get_user_model', lambda _: 'auto')
    monkeypatch.setattr(manager, 'get_user_reasoning_effort', lambda _: 'none')
    monkeypatch.setattr(manager, 'get_subscription', lambda _: {'tier': 'pro'})
    monkeypatch.setattr(manager, 'conversation_for_turn', lambda _: None)
    monkeypatch.setattr(config, 'OPENROUTER_API_KEY', '')
    monkeypatch.setattr(config, 'DEEPSEEK_API_KEY', '')
    writer = AsyncMock(side_effect=[('1. А\n2. Б', [], '', []), (retry, [], '', [])])
    monkeypatch.setattr(core, 'get_chat_response', writer)
    task = 'Напиши ровно 3 пункта о дружбе'
    reply = asyncio.run(core.get_smart_response(998831, task, [user(task)], None))
    assert writer.await_count == 2
    assert writer.await_args.kwargs['use_tools'] is False
    assert writer.await_args.kwargs['use_skills'] is False
    assert reply[0] == expected


def test_text_format_overrides_accidental_canvas():
    from canvas_intent import canvas_request, explicitly_text_only
    assert canvas_request(7, 'Сделай лендинг для кафе. Только текстом.') is None
    assert not explicitly_text_only('Создай сайт с заголовком «Только текстом»')
    assert not explicitly_text_only('Сделай презентацию без файлов из архива')


@pytest.mark.parametrize('mode', ['auto', 'director'])
def test_new_topic_reaches_writer(monkeypatch, mode):
    import asyncio
    from unittest.mock import AsyncMock
    from handlers import core
    import config
    import director_router
    monkeypatch.setattr("app.billing.quota.assert_can_use", lambda *_: None)
    manager = core.conversation_manager
    monkeypatch.setattr(manager, 'get_user_model', lambda _: mode)
    monkeypatch.setattr(manager, 'get_user_reasoning_effort', lambda _: 'none')
    monkeypatch.setattr(manager, 'get_subscription', lambda _: {'tier': 'pro'})
    monkeypatch.setattr(manager, 'conversation_for_turn', lambda _: None)
    monkeypatch.setattr(config, 'OPENROUTER_API_KEY', '')
    monkeypatch.setattr(config, 'DEEPSEEK_API_KEY', '')
    writer = AsyncMock(return_value=('Ответ', [], '', []))
    monkeypatch.setattr(core, 'get_chat_response', writer)
    monkeypatch.setattr(director_router, 'get_director_response', writer)
    task = 'Новая тема: объясни своими словами, почему небо голубое. Только текстом.'
    messages = [user('OLD_TOPIC'), dict(role='assistant', content='OLD_REPLY'), user(task)]
    asyncio.run(core.get_smart_response(998831, task, messages, None))
    sent = writer.await_args.args[0]
    assert 'OLD_' not in str(sent)
    assert 'Начни новую тему' in str(sent)
    assert user(task) in sent
    assert writer.await_count == 1
