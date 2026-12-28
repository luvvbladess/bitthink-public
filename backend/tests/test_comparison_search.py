import asyncio
import pytest
from app.services.comparison_search import allocate, research_intent, services
from app.services.request_intent import classify_request
from app.services.search_budget import current_search_budget, SearchBudget, search_turn


TASK = "вот мне нужно выбрать кодинг агента\nвыбор из трех: кодекс, кими и антигрэвити\nвсе тарифы за 20 долларов\nпосоветуй что дает больше всего лимитов и качества за свою цену\nи табличку оформи желательно"


def test_depth():
    token = current_search_budget.set(SearchBudget())
    try:
        b = current_search_budget.get()
        for text in ["привет", "Без интернета сравни тарифы Codex и Kimi"]:
            i = research_intent(classify_request(text), text)
            allocate(i, text, i.needs_web)
            assert b.reads == 3
        i = research_intent(classify_request(TASK), TASK)
        assert i.task == "comparison" and i.needs_web
        allocate(i, TASK, True)
        assert b.broad and b.reads == 24 and b.searches == 12
        assert [x[0] for x in services(TASK)] == [
            "Codex",
            "Kimi Code",
            "Google Antigravity",
        ]
        assert not services("сравни тарифы Cursor и Copilot")
        assert not services("сравни тарифы Codex и Kimi только по сайту example.org")
    finally:
        current_search_budget.reset(token)


@pytest.mark.parametrize("mode", ["director", "auto", "cloud"])
def test_full_turn(monkeypatch, mode):
    from test_followup_evidence import _mock_auto_turn
    import computer_tools, director_router
    from app.services import server_search

    async def lookup(query, limit):
        return {"results": []}

    monkeypatch.setattr(server_search, "server_search", lookup)

    core, _, user = _mock_auto_turn(monkeypatch)
    monkeypatch.setattr(
        core.conversation_manager,
        "get_user_model",
        lambda uid: "auto" if mode == "cloud" else mode,
    )
    seen = []

    async def read(tool, args, uid):
        url = args["url"]
        seen.append(url)
        if "6950777" in url:
            raise TimeoutError
        return (
            "URL: "
            + url
            + "\n\n"
            + (
                "verified membership pricing and usage information for this provider "
                * 3
            )
        )

    async def write(messages, *args, **kwargs):
        assert kwargs["use_tools"] is False
        bodies = str(messages)
        assert (
            "antigravity.google/pricing" in bodies
            and "kimi.ai/help" in bodies
            and "help.openai.com" in bodies
        )
        assert "verified membership" in bodies
        assert current_search_budget.get().reads >= 12
        return "Условия различаются.", [], "", []

    monkeypatch.setattr(computer_tools, "run_computer_tool", read)
    monkeypatch.setattr(core, "get_chat_response", write)
    monkeypatch.setattr(director_router, "get_director_response", write)
    from app.services.computer_context import computer_task_id

    token = computer_task_id.set("test-job" if mode == "cloud" else None)
    try:
        result = asyncio.run(
            core.get_smart_response(user, TASK, [dict(role="user", content=TASK)], None)
        )
    finally:
        computer_task_id.reset(token)
    assert len(set(seen)) == 6
    assert len(result[3]) >= 5


def test_independent_read_batch(monkeypatch):
    from app.services.search_reading import read_hits
    import computer_tools

    seen = []

    async def read(tool, args, uid):
        seen.append(args["url"])
        return "URL: " + args["url"] + "\n\n" + ("membership pricing information " * 4)

    monkeypatch.setattr(computer_tools, "run_computer_tool", read)

    @search_turn
    async def run():
        allocate(research_intent(classify_request(TASK), TASK), TASK, True)
        _, sources = await read_hits(
            TASK, [dict(url=f"https://s{i}.example.com/item") for i in range(7)], 6
        )
        assert len(seen) == 5
        assert sum(r["evidence_state"] == "read" for r in sources) == 5

    asyncio.run(run())


def test_monthly_card_survives_quota_text():
    from app.services.comparison_search import plan_excerpt

    body = (
        "Plus | $19/month | $180/year\\n".replace("\\n", "\n")
        + "navigation " * 400
        + "usage quota limits weekly credits " * 100
    )
    excerpt = plan_excerpt(
        body, "usage quota limits weekly credits", "https://example.org"
    )
    assert "$19/month" in excerpt and "weekly credits" in excerpt
    assert len(excerpt) < 3100


def test_reading_after_one_hundred_results():
    from app.services.run_protocol import RunRecord

    r = RunRecord()
    r.observe_search(
        [dict(url=f"https://site{i}.example.org/") for i in range(120)], "now"
    )
    assert len(r.sources) == 100
    r.observe_page(
        "URL: https://primary.example.org/report\n\n" + "verified data " * 20
    )
    assert r.enrich_sources([])[0]["summary"].startswith(
        "https://primary.example.org/report"
    )
    assert len(r.page_texts) == 1


def test_extra_reading(monkeypatch):
    from app.services import server_search
    from app.services.run_protocol import RunRecord
    from app.services.comparison_search import additional_pages, services
    import computer_tools

    async def lookup(query, limit):
        slug = query.replace(" ", "-").lower()
        return dict(
            results=[
                dict(title=query, url=f"https://{slug}{i}.example.com/item")
                for i in range(4)
            ]
        )

    async def browse(tool, args, user):
        return "URL: " + args["url"] + "\n\n" + "usage limits " * 20

    monkeypatch.setattr(server_search, "server_search", lookup)
    monkeypatch.setattr(computer_tools, "run_computer_tool", browse)

    @search_turn
    async def execute():
        allocate(research_intent(classify_request(TASK), TASK), TASK, True)
        result = await additional_pages(services(TASK), TASK, RunRecord(), None)
        assert len(result) == 10
        assert len(set(q for q, u, body in result)) == 6
        assert len(set(u for q, u, body in result)) == 10

    asyncio.run(execute())


def test_no_shortcut_for_partial_or_mixed():
    from app.services.comparison_search import ready_for_summary

    rows = [
        dict(
            query=name + " · example",
            evidence_state="read",
            summary="https://example.org\nmonthly limits",
        )
        for name, _ in services(TASK)
    ]
    assert ready_for_summary(TASK, rows)
    assert not ready_for_summary(TASK, rows[:2])
    assert not ready_for_summary(TASK + " сохрани в Excel", rows)


@pytest.mark.parametrize(
    "title,domain,plan",
    [
        ("Codex — ChatGPT Plus", "help.openai.com", "ChatGPT Plus"),
        ("Kimi Code — Kimi Plus", "www.kimi.ai", "Plus"),
        ("Google Antigravity — Google AI Pro", "antigravity.google", "Google AI Pro"),
    ],
)
def test_subscription_evidence(title, domain, plan):
    from app.services.source_quality import guard_current_numbers

    url = "https://" + domain + "/terms"
    table = f"| Агент | Цена |\n|---|---|\n| **{title}** | $23/мес [цена]({url}) |"

    def kept(text, target=url):
        return "$23" in guard_current_numbers(
            table.replace(url, target), {target: text}, query=TASK
        )

    assert kept(plan + " | $23/month")
    assert not kept(plan + " | $23/year")
    assert not kept("Free | $23/month")
    assert not kept("Plus | $23/month", url.replace(domain, domain + ".example.org"))


def test_explicit_review_requires_full_plan_and_matching_period():
    from app.services.source_quality import guard_current_numbers

    url = "https://review.example.org/plans"
    table = f"| Продукт | Цена в месяц |\n|---|---|\n| Google Antigravity — Google AI Pro | [$23]({url}) |"

    def kept(name, period):
        page = f"Plan | {period} (USD) | Details\n{name} | $23 | Standard"
        return "$23" in guard_current_numbers(table, {url: page}, query=TASK)

    assert kept("Google AI Pro", "Monthly")
    assert not kept("Google AI Pro", "Yearly")
    assert not kept("Other Pro", "Monthly")


FRESH = "а если судить по качеству относительно цена качество у последних моделей если сравнить гугл и опенаи"


@pytest.mark.parametrize("mode", ["auto", "cloud"])
def test_models_after_subscription_turn(monkeypatch, mode):
    from app.services.computer_context import computer_task_id
    from test_followup_evidence import _mock_auto_turn
    from app.services import server_search
    import computer_tools
    from types import SimpleNamespace

    core, _, user = _mock_auto_turn(monkeypatch)
    history = [
        dict(role="user", content=TASK),
        dict(role="assistant", content="Сравнили три подписки."),
    ]
    monkeypatch.setattr(
        core.conversation_manager,
        "conversation_for_turn",
        lambda uid: SimpleNamespace(messages=history),
    )
    queries = []
    calls = []

    async def lookup(query, limit):
        queries.append(query)
        return {
            "results": [
                dict(
                    title="GPT-5.5 Gemini 3.5 benchmark", url="https://old.example.org"
                ),
                dict(
                    title="GPT-9 Astra Gemini 8 Neon coding benchmark",
                    url="https://new.example.org",
                ),
            ]
        }

    async def read(tool, args, uid):
        url = args["url"]
        if "old.example" in url:
            return ""
        body = (
            "GPT-9 Astra (flagship)" if "openai.com" in url else "Gemini 8 Neon | Pro"
        )
        if "new.example" in url:
            body = "GPT-9 Astra Gemini 8 Neon coding benchmark"
        return "URL: " + url + "\n\n" + body + " useful technical details" * 10

    async def write(messages, **kwargs):
        calls.append(str(messages))
        return "Сравнение моделей", [], "", []

    monkeypatch.setattr(computer_tools, "run_computer_tool", read)
    monkeypatch.setattr(core, "get_chat_response", write)
    monkeypatch.setattr(server_search, "server_search", lookup)
    token = computer_task_id.set("job" if mode == "cloud" else None)
    try:
        asyncio.run(
            core.get_smart_response(
                user, FRESH, [*history, dict(role="user", content=FRESH)], None
            )
        )
    finally:
        computer_task_id.reset(token)
    assert any("GPT-9 Astra" in q for q in queries)
    assert any("Gemini 8 Neon" in q for q in queries)
    assert calls and "new.example" in calls[0] and "old.example" not in calls[0]


def test_catalog_boundaries():
    from app.services.comparison_search import model_catalogs, catalog_version

    assert not model_catalogs(TASK)
    assert not model_catalogs("Сравни GPT-5 и Gemini 3 по состоянию на май")
    assert not catalog_version(
        "GPT", "саму страницу открыть не удалось " + "GPT-7 " * 20
    )
    intent = classify_request("Без интернета " + FRESH)
    assert research_intent(intent, "Без интернета " + FRESH).web_forbidden


def test_selector_order_in_partial_catalog():
    from app.services.comparison_search import catalog_version

    body = "Gemini 9 Light\nis available on all plans.\nGemini 9 Heavy\nappears at the top of the model selector on paid plans."
    assert catalog_version("Gemini", body) == "Gemini 9 Heavy"


def test_followup_preserves_subscription_unless_explicit_api():
    from app.services.comparison_search import subscription_followup

    history = [dict(role="user", content=TASK)]
    assert subscription_followup(FRESH, history)
    assert not subscription_followup(FRESH + " по цене API", history)
    assert not subscription_followup(FRESH, [])
