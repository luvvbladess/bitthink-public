import asyncio
from app.services import server_search as search
from app.services.search_focus import rank_results, refinements
from app.services.search_budget import current_search_budget, SearchBudget


def row(title, n):
    return dict(title=title, url=f"https://s{n}.example.org/a", snippet="")


def test_rank_cross_language():
    rem = row("Rem/Lore - The Deadlock Wiki", 1)
    assert rank_results(
        [row("Deadlock Wraith", 2), rem], "кто такой Рэм по лору из Дедлока", []
    ) == [rem]


def test_model_and_version():
    assert not rank_results([row("TL0720", 1)], "TL072", [])
    rows = [row("Python 3.140 TaskGroup", 1), row("Python 3.14 TaskGroup", 2)]
    assert rank_results(rows, "Python 3.14 TaskGroup", [])[0] == rows[1]


def test_recovery_constraints():
    for q in [
        'как найти "точная фраза"',
        "как найти site:x.com новости",
        "найди цены -б/у",
    ]:
        assert not refinements(q, [], q)


def test_compare_with_default_quota(monkeypatch):
    queries = set()

    async def fetch(provider, q):
        queries.add(q)
        return [row(q, i) for i in ([1, 2, 3] if "32JV" in q else [4, 5, 6])], "ok"

    monkeypatch.setattr(search, "_fetch", fetch)

    async def run():
        b = SearchBudget()
        current_search_budget.set(b)
        q = "в чем разница между W25Q32JV и W25Q128JV SPI"
        b.queries.add((q.casefold(), ()))
        result = await search._search_with_recovery(q, [])
        assert queries == {"W25Q32JV SPI", "W25Q128JV SPI"}
        assert {r["title"] for r in result["results"][:2]} == queries
        assert b.search_left == 0

    asyncio.run(run())


def test_read_third_and_find_deep_text(monkeypatch):
    import computer_tools
    from app.services.search_reading import read_hits

    async def read(tool, options, *args):
        if "s3." not in options["url"]:
            return "unavailable"
        return (
            "URL: "
            + options["url"]
            + "\n\n"
            + "Navigation menu " * 350
            + "TaskGroup cancellation detail " * 35
        )

    monkeypatch.setattr(computer_tools, "run_computer_tool", read)

    async def run():
        ctx, ev = await read_hits(
            "TaskGroup cancellation", [row("Python", i) for i in range(1, 4)], 4
        )
        assert "TaskGroup cancellation detail" in ctx
        assert [e["evidence_state"] for e in ev] == ["snippet", "snippet", "read"]

    asyncio.run(run())


def test_loading_error_is_not_evidence():
    from app.services.run_protocol import RunRecord
    record = RunRecord()
    record.observe_page("URL: https://example.org/manual\n\nA required part of this site couldn’t load. Please check your connection.")
    assert not record.page_texts
