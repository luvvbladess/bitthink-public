import asyncio

import pytest

from app.services.task_route import ROUTE_INSTRUCTIONS, explicit_file_route, parse_route, rule_route

PROJECTS = [{'product_id': 'p1', 'artifact': 'product-p1.zip'}]


def test_instructions_default_to_an_answer_when_the_request_is_ambiguous():
    assert 'выбирай reply' in ROUTE_INSTRUCTIONS
    assert 'создай современный лендинг' in ROUTE_INSTRUCTIONS
    assert '"action":"reply"' in ROUTE_INSTRUCTIONS


def test_parser_reads_the_model_decision_and_ignores_markdown():
    raw = '```json\n{"action":"reply","goal":"промпт для сайта","workspace_id":""}\n```'
    assert parse_route(raw, PROJECTS) == {'action': 'reply', 'goal': 'промпт для сайта', 'workspace_id': ''}
    built = parse_route('{"action":"product","goal":"сайт по промпту","workspace_id":"p1"}', PROJECTS)
    assert built['action'] == 'product' and built['workspace_id'] == ''
    revised = parse_route('{"action":"revise","goal":"крупнее шрифт","workspace_id":"missing"}', PROJECTS)
    assert revised == {'action': 'reply', 'goal': 'крупнее шрифт', 'workspace_id': ''}
    assert parse_route('{"action":"revise","workspace_id":"p1"}', PROJECTS)['workspace_id'] == 'p1'
    assert parse_route('{"action":"revise"}', PROJECTS)['workspace_id'] == 'p1'
    assert parse_route('{"action":"revise"}', PROJECTS + [{'product_id': 'p2'}])['action'] == 'reply'
    assert parse_route('{"action":"revise","goal":"правка"}', [])['action'] == 'reply'
    assert parse_route('не json', PROJECTS) is None
    assert parse_route('{"action":"dance"}', PROJECTS) is None


def test_rules_do_not_treat_a_prompt_about_a_site_as_a_build():
    assert rule_route('сделай промпт для сайта кофейни')['action'] == 'reply'
    assert rule_route('Сделай сайт по этому промпту')['action'] == 'product'
    assert rule_route('шрифты бы покрупнее')['action'] == 'defer'


@pytest.mark.parametrize('text', [
    'Сохрани отчёт в PDF',
    'Подготовь таблицу в Excel',
    'Выгрузи данные в CSV',
])
def test_explicit_file_route_saves_classifier_call(monkeypatch, text):
    import director_router
    import openai_client

    async def forbidden(*args, **kwargs):
        pytest.fail('A clear file request reached the classifier')

    monkeypatch.delenv('PYTEST_CURRENT_TEST', raising=False)
    monkeypatch.setattr(openai_client, 'get_chat_response', forbidden)
    assert asyncio.run(director_router._route_turn(text, 7, [], ''))['action'] == 'file'


@pytest.mark.parametrize('text', [
    'Сделай промпт: «сохрани отчёт в PDF»',
    'Объясни, как сохранить отчёт в PDF',
    'Собери сайт и подготовь описание в PDF',
    'Объясни разницу между PDF и Word',
])
def test_explicit_file_route_preserves_ambiguous_intent(text):
    assert explicit_file_route(text) is None
    assert explicit_file_route('Сохрани отчёт в PDF', PROJECTS) is None
