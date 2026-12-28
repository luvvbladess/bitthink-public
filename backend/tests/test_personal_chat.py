from app.services.personal_chat import personal_turn
import pytest


@pytest.mark.parametrize('text', [
    'Хочу понять психологию людей в команде',
    'Мне обидно, что меня не спросили, как я',
    'почему я так завишу от чужого мнения?',
    'Как понять, что меня используют?',
    'Просто выслушай меня',
    'помоги разобраться в отношениях',
])
def test_first_turn(text):
    assert personal_turn(text, [])


def test_correction_and_topic_change():
    previous = [{'role':'user','content':'Мне обидно из-за их реакции.'}]
    assert personal_turn('И как им это сказать без обвинений?', previous)
    assert personal_turn('Нет, дело в другом', previous)
    assert not personal_turn('Почему не работает код?', previous)
    assert not personal_turn('А почему?', previous + [{'role':'user','content':'Сколько дней в феврале?'}])
    assert not personal_turn('А почему?', [{'role':'assistant','content':'Мне обидно'}])
    assert not personal_turn('Сделай презентацию по психологии', [])
    assert not personal_turn('Поищи статьи по психологии', [])
    assert not personal_turn('Переведи: мне страшно', [])

@pytest.mark.parametrize("tier,expected", [("pro","gpt-6-sol"),("creator","gpt-6-sol")])
def test_personal_model(monkeypatch, tier, expected):
    import asyncio
    from test_followup_evidence import _mock_auto_turn
    from types import SimpleNamespace
    core, _, user = _mock_auto_turn(monkeypatch)
    core.conversation_manager.set_subscription_tier(user,tier,30,from_today=True)
    history = []
    monkeypatch.setattr(core.conversation_manager,'conversation_for_turn',lambda uid:SimpleNamespace(messages=history))
    seen = []

    async def writer(messages, **kw):
        seen.append((kw['model'],kw['use_tools']))
        assert any('отбрось ошибочную трактовку' in str(m.get('content')) for m in messages)
        return 'Ответ', [], '', []

    monkeypatch.setattr(core,'get_chat_response',writer)
    for q in ["Меня задело, что они не спросили, как я", "И как им это сказать без обвинений?"]:
        turn = dict(role="user",content=q)
        asyncio.run(core.get_smart_response(user,q,[*history,turn],None))
        history.extend([turn,dict(role="assistant",content="Ответ")])
    assert seen == [(expected,False)]*2
