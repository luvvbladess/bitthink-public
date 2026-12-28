import pytest
from app.services.response_policy import compact_answer_kind, everyday_answer, compact_messages


@pytest.mark.parametrize('text', [
    'Мне одиноко. Можно немного поболтать?',
    'Мне грустно, но без советов, пожалуйста.',
    'Я растерян после разговора с другом.',
    'Выслушай меня, сегодня тяжёлый день.',
    'Волнуюсь перед собеседованием. Помоги собраться.',
    'Боюсь выступления. С чего начать подготовку?',
    'привет брат, поддержи меня как брат пж',
])
def test_personal_conversation_needs_no_tools(text):
    assert everyday_answer(text)
    assert compact_answer_kind(text) == 'text'


@pytest.mark.parametrize('text', [
    'Мне одиноко. Найди психолога в Москве.',
    'Мне грустно. Какие лекарства принимать?',
    'Не хочу жить. Просто поговори со мной.',
    'Мне грустно, хочу причинить себе вред.',
    'Без советов. Открой почту и отправь письмо.',
    'Мне одиноко. Найди актуальные мероприятия.',
    'Я растерян: проанализируй прикреплённый файл.',
    'Поддержи меня и отправь письмо начальнику.',
    'Поддержи меня, хочу причинить себе вред.',
])
def test_sensitive_and_external_tasks_keep_normal_handling(text):
    assert not everyday_answer(text)
    assert compact_answer_kind(text) != 'text'


def test_compaction_keeps_personal_rules_once_and_preserves_history():
    from app.services.answer_quality import answer_quality_note, CONVERSATION_RULES
    original=[{'role':'system','content':answer_quality_note('Мне грустно')},
              {'role':'user','content':'Не предлагай прогулку: я не могу выйти.'}]
    result=compact_messages(original)
    assert result[0]['content'].count(CONVERSATION_RULES)==1
    assert result[1]==original[1]


def test_conversational_tone_reaches_full_and_compact_paths():
    from app.services.answer_quality import answer_quality_note, CONVERSATION_RULES
    history=[{'role':'user','content':'Поддержи меня как брат'},
             {'role':'assistant','content':'Что случилось?'},
             {'role':'user','content':'Я учитель, что здесь происходило?'}]
    full=[{'role':'system','content':answer_quality_note(history[-1]['content'])},*history]
    compact=compact_messages(full)
    assert CONVERSATION_RULES in full[0]['content']
    assert CONVERSATION_RULES in compact[0]['content']
    assert compact[1:]==history


def test_ready_message_gets_specific_guidance_without_losing_history():
    messages=[{'role':'system','content':'Пиши на английском.'},
              {'role':'user','content':'Напиши другу отказ от встречи: я устал. Только сообщение.'}]
    result=compact_messages(messages)
    assert result[:2]==messages
    assert result[-1]['role']=='system' and 'только готовый текст' in result[-1]['content']
    assert len(messages)==2


def test_chat_uses_shorter_voice_rules_without_removing_shared_quality():
    from app.services.answer_quality import CHAT_CONVERSATION_RULES, CONVERSATION_RULES, answer_quality_note

    task = 'Так а почему?'
    row = {'role': 'system', 'content': answer_quality_note(task, chat=True)}
    original = [row, {'role': 'user', 'content': task}]
    assert len(row['content']) < len(answer_quality_note(task))
    for messages in (original, compact_messages(original)):
        text = messages[0]['content']
        assert text.count(CHAT_CONVERSATION_RULES) == 1
        assert CONVERSATION_RULES not in text
        assert 'Не выдумывай факты' in text
        assert messages[-1] == original[-1]


@pytest.mark.parametrize(('task', 'guidance'), [
    ('Давай второй', 'порядок вариантов'),
    ('Так а почему?', 'Объясни основание'),
    ('Сделай теплее', 'прежние ограничения'),
])
def test_chat_sends_the_full_draft_thread_to_the_writer(monkeypatch, task, guidance):
    import asyncio
    from unittest.mock import AsyncMock

    import config
    from handlers import core

    monkeypatch.setattr(core.conversation_manager, 'get_user_model', lambda _: 'auto')
    monkeypatch.setattr(core.conversation_manager, 'get_user_reasoning_effort', lambda _: 'none')
    monkeypatch.setattr(core.conversation_manager, 'get_subscription', lambda _: {'tier': 'pro'})
    monkeypatch.setattr(core.conversation_manager, 'conversation_for_turn', lambda _: None)
    monkeypatch.setattr(config, 'OPENROUTER_API_KEY', '')
    monkeypatch.setattr(config, 'DEEPSEEK_API_KEY', '')
    messages = [
        {'role': 'user', 'content': 'Клиенту пиши на вы. Адрес не сообщай.'},
        {'role': 'assistant', 'content': 'Хорошо.'},
        {'role': 'user', 'content': 'Напиши два варианта сообщения клиенту: встреча 12 мая в 15:00.'},
        {'role': 'assistant', 'content': '1. Приглашаем вас на встречу 12 мая в 15:00.\n'
                                        '2. Будем рады увидеть вас 12 мая в 15:00.'},
        {'role': 'user', 'content': task},
    ]
    writer = AsyncMock(return_value=('Тестовый ответ.', [], '', []))
    monkeypatch.setattr(core, 'get_chat_response', writer)
    asyncio.run(core.get_smart_response(998831, task, messages, None))
    writer.assert_awaited_once()
    request = writer.await_args.args[0]
    assert [row for row in request if row['role'] != 'system'] == messages
    system = '\n'.join(row['content'] for row in request if row['role'] == 'system')
    assert 'В режиме «Чат»' in system
    assert guidance in system


@pytest.mark.parametrize('text', [
    'Мне одиноко, просто поговори со мной.',
    'Переведи: «Напиши только сообщение».',
    'Напиши только сообщение и отправь по почте.',
    'Напиши только сообщение и сохрани DOCX.',
])
def test_message_guidance_does_not_override_other_tasks(text):
    assert compact_messages([{'role':'user','content':text}])==[{'role':'user','content':text}]


def test_message_omits_only_our_conversation_boilerplate():
    from app.services.answer_quality import answer_quality_note, CONVERSATION_RULES
    source=[{'role':'system','content':answer_quality_note('Напиши сообщение')},
            {'role':'system','content':'Пиши нейтрально, без обращения на ты.'},
            {'role':'user','content':'Напиши коллеге благодарность. Только сообщение.'}]
    result=compact_messages(source)
    assert CONVERSATION_RULES not in result[0]['content']
    assert 'Не выдумывай факты' in result[0]['content']
    assert result[1:3]==source[1:]


def test_director_sends_compact_quality_guidance_once(monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock

    import director_router as director
    from app.services.answer_quality import COMPACT_ANSWER_RULES, answer_quality_note

    task = 'Переведи: The train has left.'
    quality_note = {'role': 'system', 'content': answer_quality_note(task)}
    user = {'role': 'user', 'content': task}
    writer = AsyncMock(return_value=('Поезд ушёл.', [], '', []))
    monkeypatch.setattr('openai_client.get_chat_response', writer)
    monkeypatch.setattr(director, '_direct_answer_model', lambda *_: 'gpt-6-luna')
    monkeypatch.setattr(director, '_employee_models', lambda _: ['gpt-6-luna'])

    for messages in ([user], [quality_note, user]):
        writer.reset_mock()
        assert asyncio.run(director._answer_directly(messages, 1, compact_kind='text'))[0] == 'Поезд ушёл.'
        request = writer.await_args.args[0]
        assert sum(row['content'].count(COMPACT_ANSWER_RULES) for row in request) == 1
        assert request[-1] == user
        assert writer.await_count == 1
        assert not writer.await_args.kwargs['use_tools']


@pytest.mark.parametrize('model_output', ['', 'Нет ответа от модели', '❌ Ошибка OpenAI: внутренние данные'])
def test_director_failed_summary_starts_with_saved_file(monkeypatch, model_output):
    import asyncio
    from unittest.mock import AsyncMock

    import director_router as director

    writer = AsyncMock(return_value=(model_output, [], '', []))
    monkeypatch.setattr('openai_client.get_chat_response', writer)
    journal = [
        {'round': 1, 'role': 'Сборка', 'model': 'gpt-6-luna', 'status': 'ok', 'result': 'Собрал таблицу.'},
        {'round': 1, 'role': 'Экспорт', 'model': 'gpt-6-luna', 'status': 'error', 'result': 'Не получен PDF.'},
    ]
    answer, _ = asyncio.run(director._compose_answer(
        'Сохрани таблицу в Excel и PDF', journal, 1, built_files=['смета.xlsx'],
    ))
    prompt = writer.await_args.args[0][-1]['content']
    assert 'Начни с того, что пользователь получил' in prompt
    assert 'конкретно назови, какого файла' in prompt
    assert answer.startswith('Успел сохранить файл «смета.xlsx».')
    assert 'по всем пунктам запроса' in answer
    assert 'OpenAI' not in answer and 'внутренние данные' not in answer
    assert writer.await_count == 1


def test_director_partial_text_does_not_invent_an_attachment():
    from director_router import _partial_reply

    journal = [{'status': 'ok', 'result': 'Прочитал страницы 1–3.'},
               {'status': 'error', 'result': 'Служебное сообщение'}]
    gap = 'Не успел подготовить запрошенный файл. Закончился бюджет этого запроса.'
    assert _partial_reply([], journal, gap) == 'Прочитал страницы 1–3.\n\n' + gap


def test_director_uses_store_verification_guidance_only_where_relevant(monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock

    import director_router as director

    writer = AsyncMock(return_value=('Отправление в девять.', [], '', []))
    monkeypatch.setattr('openai_client.get_chat_response', writer)
    monkeypatch.setattr(director, '_is_shopping_task', lambda task, _: 'Ozon' in task)
    for task, journal, expects_store_rules in [
        ('Составь короткую реплику для коллеги.', [], False),
        ('Найди наушники на Ozon.', [], True),
        ('Какой из этих вариантов лучше?', [{
            'round': 0, 'role': 'Фактическая проверка карточки', 'status': 'ok',
            'model': 'home-reader', 'task': 'Проверить ссылку на товар', 'result': 'Товар доступен.',
        }], True),
    ]:
        asyncio.run(director._compose_answer(task, journal, 1))
        prompt = writer.await_args.args[0][-1]['content']
        assert ('Рекомендуй только конкретные карточки' in prompt) is expects_store_rules
        assert task in prompt
        assert not writer.await_args.kwargs['use_tools']
