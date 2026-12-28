import asyncio
import pytest
from app.config import get_settings  # noqa: F401
from app.services.product_lookup import (
    products,
    offer,
    collect,
    partial,
    verified_answer,
    write_comparison,
)
from app.services.search_budget import current_search_budget, SearchBudget
from app.services.run_protocol import RunRecord

TASK = "а по цене на минималки соориентируй"
HISTORY = [
    dict(role="user", content="что луцчше взять: самсунг с26 или виво х300?"),
    dict(role="assistant", content="Samsung Galaxy S26 или Vivo X300"),
]
PAIR = products(TASK, HISTORY)
PAGE = "https://shop.test/phone"
SAMSUNG = "Samsung Galaxy S26 12/256 ГБ | 63\xa0190 ₽ | 90\xa0070 ₽ XCOM-SHOP | 7"
VIVO = "Vivo X300 12/256 ГБ | 56 000 ₽ | Купить"


def test_followup():
    assert [p.name for p in PAIR] == ["Samsung Galaxy S26", "Vivo X300"]
    assert not products("А сколько стоят билеты?", [])
    assert not products("привет", HISTORY)
    assert not products("Vivo X300 или Samsung S26 цена в тенге", [])
    assert not products("Цена Samsung S26 без поиска и Vivo X300", [])
    assert len(products("Сравни цены Canon R50 и Nikon Z50", [])) == 2


@pytest.mark.parametrize(
    "bad",
    [
        "Samsung Galaxy S26 Ultra 12/256 51000 ₽",
        "Samsung S26+ 52000 ₽",
        "Samsung Galaxy S26 3500 ₽/мес",
        "Samsung Galaxy S26 30000 ₽ нет в наличии",
        "Samsung S26 FE 25000 руб",
        "Чехол для Samsung S26 1500 руб",
    ],
)
def test_variants(bad):
    assert not offer(PAIR[0], bad)


def test_capacity():
    p = products("Сравни цены Samsung S26 и Vivo X300 12/256", [])[0]
    assert offer(p, SAMSUNG)
    assert not offer(p, SAMSUNG.replace("256", "512"))


def test_each_item_gets_lookup_and_only_gap_retried(monkeypatch):
    import search_engine
    from app.services import search_reading

    record = RunRecord()
    calls = []

    async def lookup(query, max_results):
        calls.append(query)
        await asyncio.sleep(0)
        assert len(calls) >= 2
        if "S26" in query:
            return [dict(title=SAMSUNG, url=PAGE)]
        if "купить" not in query:
            return [dict(title="TechRadar deals", url="https://news.test/")]
        return [dict(title=VIVO, url=PAGE + "2")]

    async def read(query, ranked, limit):
        for row in ranked:
            record.page_texts[row["url"]] = row["title"]
        return "", []

    monkeypatch.setattr(search_engine, "search_web", lookup)
    monkeypatch.setattr(search_reading, "read_hits", read)
    token = current_search_budget.set(SearchBudget())
    try:
        rows, _ = asyncio.run(collect(PAIR, TASK, record))
        assert len(calls) == 3 and sum("S26" in s for s in calls) == 1
        assert all(rows.values())
        assert verified_answer(partial(rows), rows)
    finally:
        current_search_budget.reset(token)


def test_reserve_and_partial():
    calls = []
    rows = {PAIR[0]: [(PAGE, SAMSUNG)], PAIR[1]: []}

    async def write(model, ctx):
        calls.append(model)
        return "Samsung Galaxy S26 — 42000 ₽. Vivo X300 — нет данных"

    result = asyncio.run(write_comparison(rows, TASK, write, "fast", "reserve"))
    assert calls == ["fast", "reserve"]
    assert (
        "63 190 ₽" in result
        and PAGE in result
        and "Vivo X300" in result
        and "42000" not in result
    )
    assert not verified_answer(result.replace("S26", "S26 Ultra"), rows)
    assert not verified_answer(result.replace(PAGE, PAGE + "2"), rows)


RETRY = "еще раз цены посмотри пж"
RETRY_HISTORY = HISTORY + [
    dict(role="user", content=TASK),
    dict(role="assistant", content="По Vivo X300 цену подтвердить не удалось."),
]


@pytest.mark.parametrize("mode", ["auto", "director"])
@pytest.mark.parametrize("task,previous", [(TASK, HISTORY), (RETRY, RETRY_HISTORY)])
def test_chat_followup(monkeypatch, mode, task, previous):
    from test_followup_evidence import _mock_auto_turn
    from types import SimpleNamespace
    from app.services import product_lookup

    core, _, user = _mock_auto_turn(monkeypatch)
    monkeypatch.setattr(core.conversation_manager, "get_user_model", lambda uid: mode)
    history = [SimpleNamespace(**m, search=None, attachment=None) for m in previous]
    monkeypatch.setattr(
        core.conversation_manager,
        "conversation_for_turn",
        lambda uid: SimpleNamespace(messages=history),
    )
    seen = []

    async def lookup(items, task, record):
        seen.extend(items)
        return {items[0]: [(PAGE, SAMSUNG)], items[1]: [(PAGE + "2", VIVO)]}, []

    async def answer(messages, **kwargs):
        assert not kwargs["use_tools"]
        return "Vivo не нашёл", [], "", []

    monkeypatch.setattr(core, "get_chat_response", answer)
    monkeypatch.setattr(product_lookup, "collect", lookup)
    text, *_ = asyncio.run(
        core.get_smart_response(user, task, [{"role": "user", "content": task}], None)
    )
    assert tuple(seen) == PAIR
    assert "63 190" in text and "56 000" in text


def test_separated_prices_and_cross_card_protection():
    from app.services.product_lookup import offer_lines

    title = "Смартфон Samsung Galaxy S26 12/256GB"
    assert list(offer_lines(PAIR[0], title + "\nЭкран:\n6.3 дюйм\n60 980 ₽")) == [
        title + " | 60 980 ₽"
    ]
    for divider in [
        "Samsung Galaxy S26 Ultra",
        "Смартфон Vivo X300",
        "Доставка",
        "[Фрагмент 242–268]",
        "Нет в наличии",
    ]:
        assert not list(offer_lines(PAIR[0], title + "\n" + divider + "\n490 ₽"))


def test_unrelated_and_mismatch():
    assert not products("А сколько стоит доставка?", HISTORY)
    rows = {PAIR[0]: [(PAGE, SAMSUNG)], PAIR[1]: [(PAGE + "2", VIVO)]}
    assert not verified_answer(partial(rows).replace("12/256", "12/512"), rows)
    assert not verified_answer(partial(rows).replace("63 190", "56 000"), rows)


def test_minima_no_extra_writer():
    async def writer(*args):
        raise AssertionError("No paid writer needed for this lookup")

    rows = {PAIR[0]: [(PAGE, SAMSUNG)], PAIR[1]: [(PAGE + "2", VIVO)]}
    assert asyncio.run(
        write_comparison(rows, TASK, writer, "fast", "reserve")
    ) == partial(rows)


def test_price_recheck_scope():
    assert products("Ещё раз цены посмотри пж", RETRY_HISTORY) == PAIR
    for other in [
        "обсудим погоду",
        "а цены на ноутбуки?",
        "цены в долларах",
        "без поиска",
        "а сколько стоит Vivo X300?",
    ]:
        assert not products(RETRY, RETRY_HISTORY + [dict(role="user", content=other)])
    assert not products("а цены на бензин?", RETRY_HISTORY)


def test_card_recovery(monkeypatch):
    from app.services import search_reading
    import search_engine

    record = RunRecord()
    record.page_texts[PAGE] = SAMSUNG
    record.page_texts[PAGE + "2"] = "\n".join(
        [
            "Vivo X300 FE 12/256 (https://shop.test/fe)",
            "Vivo X300 12/256 (https://external.test/a)",
            "Vivo X300 12/256 (https://shop.test/vivo)",
        ]
    )

    async def lookup(*args, **kwargs):
        return []

    calls = []

    async def read(query, ranked, limit):
        calls.append(ranked[0]["url"])
        record.page_texts[ranked[0]["url"]] = VIVO
        return "", []

    monkeypatch.setattr(search_engine, "search_web", lookup)
    monkeypatch.setattr(search_reading, "read_hits", read)
    rows, _ = asyncio.run(collect(PAIR, RETRY, record))
    assert calls == ["https://shop.test/vivo"]
    assert all(rows.values())


def test_common_configuration(monkeypatch):
    record = RunRecord()
    record.page_texts[PAGE] = (
        "Samsung Galaxy S26 58 790 ₽\nSamsung Galaxy S26 12/256 ГБ 60 980 ₽"
    )
    record.page_texts[PAGE + "2"] = (
        "Vivo X300 16/256 ГБ 55 000 ₽\nVivo X300 12/256 ГБ 65 490 ₽"
    )
    rows, _ = asyncio.run(collect(PAIR, RETRY, record))
    text = partial(rows)
    assert "60 980" in text and "65 490" in text and "55 000" not in text
