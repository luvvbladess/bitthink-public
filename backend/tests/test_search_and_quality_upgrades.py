import asyncio
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
BOT_CORE = BACKEND / "app" / "bot_core"
if str(BOT_CORE) not in sys.path:
    sys.path.insert(0, str(BOT_CORE))

import web_scraper  # noqa: E402
from app.services import answer_quality  # noqa: E402


def test_fetch_url_recovers_via_jina_on_403_wall():
    rendered_text = "Rendered article title\n\n" + ("Detailed verified content. " * 20)
    with patch.object(web_scraper, "_fetch_direct", new=AsyncMock(return_value=(403, ""))), \
         patch.object(web_scraper, "_fetch_via_ru_proxy", new=AsyncMock(return_value=(-1, ""))), \
         patch.object(web_scraper, "fetch_rendered_search_page", new=AsyncMock(return_value=rendered_text)) as mock_jina, \
         patch.object(web_scraper, "_recover_archived_page", new=AsyncMock(return_value=("https://example.com/a", ""))) as mock_arch:
        url, body = asyncio.run(web_scraper._fetch_url_content_local("https://example.com/a"))
        assert url == "https://example.com/a"
        assert "Detailed verified content." in body
        mock_jina.assert_awaited_once_with("https://example.com/a")
        mock_arch.assert_not_awaited()


def test_fetch_url_recovers_via_jina_on_empty_js_shell():
    spa_html = "<!doctype html><html><body><div id='root'></div><script src='/app.js'></script></body></html>"
    rendered_text = "SPA Page\n\n" + ("Extracted JS rendered paragraph. " * 15)
    with patch.object(web_scraper, "_fetch_direct", new=AsyncMock(return_value=(200, spa_html))), \
         patch.object(web_scraper, "fetch_rendered_search_page", new=AsyncMock(return_value=rendered_text)) as mock_jina:
        url, body = asyncio.run(web_scraper._fetch_url_content_local("https://example.com/spa"))
        assert url == "https://example.com/spa"
        assert "Extracted JS rendered paragraph." in body
        mock_jina.assert_awaited_once()


def test_fetch_url_all_fallbacks_fail_returns_actionable_message():
    with patch.object(web_scraper, "_fetch_direct", new=AsyncMock(return_value=(403, ""))), \
         patch.object(web_scraper, "_fetch_via_ru_proxy", new=AsyncMock(return_value=(-1, ""))), \
         patch.object(web_scraper, "fetch_rendered_search_page", new=AsyncMock(return_value="")), \
         patch.object(web_scraper, "_recover_archived_page", new=AsyncMock(return_value=("https://example.com/blocked", ""))), \
         patch.object(web_scraper, "_recover_from_search", new=AsyncMock(return_value="")):
        _url, body = asyncio.run(web_scraper._fetch_url_content_local("https://example.com/blocked"))
        assert "НЕ останавливайся" in body
        assert "browse_page" in body


def test_fetch_rendered_search_page_filters_sensitive_params_and_marketplaces():
    # RU marketplace must be skipped
    assert asyncio.run(web_scraper.fetch_rendered_search_page("https://www.ozon.ru/product/123456/")) == ""
    # Sensitive query params must be rejected
    assert asyncio.run(web_scraper.fetch_rendered_search_page("https://example.com/doc?token=secret123")) == ""
    assert asyncio.run(web_scraper.fetch_rendered_search_page("https://example.com/api?access_token=abc")) == ""


def test_fetch_rendered_search_page_strips_fragment_and_allows_safe_query():
    captured = {}

    class FakeResp:
        status = 200

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        @property
        def content(self):
            class _C:
                async def iter_chunked(self, _n):
                    payload = (
                        "Title: Docs\n"
                        "URL Source: https://example.com/docs?lang=ru\n\n"
                        "Markdown Content:\n"
                        + ("Safe rendered body text. " * 12)
                    )
                    yield payload.encode("utf-8")
            return _C()

    class FakeSession:
        def __init__(self, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def get(self, url, **kwargs):
            captured["url"] = url
            return FakeResp()

    with patch("app.services.page_shot.public_http_url", side_effect=lambda u: u), \
         patch("aiohttp.ClientSession", FakeSession):
        out = asyncio.run(web_scraper.fetch_rendered_search_page("https://example.com/docs?lang=ru#section-2"))
        assert "Safe rendered body text." in out
        assert captured["url"] == "https://r.jina.ai/https://example.com/docs?lang=ru"


def test_prompts_contain_completion_and_search_persistence_rules():
    assert "не оставляй заглушек" in answer_quality.ANSWER_QUALITY_RULES
    assert "не сдавайся" in answer_quality.ANSWER_QUALITY_RULES
    assert "без заглушек" in answer_quality.COMPACT_ANSWER_RULES
    assert "не пиши «информации нет»" in answer_quality.COMPACT_ANSWER_RULES

    config_text = (BACKEND / "app" / "bot_core" / "config.py").read_text(encoding="utf-8")
    assert "НЕ останавливайся на сообщении «не удалось открыть, информации нет»" in config_text

    director_text = (BACKEND / "app" / "bot_core" / "director_router.py").read_text(encoding="utf-8")
    assert "НЕ ставь status=done" in director_text
    assert "не возвращай «не удалось открыть страницу» как итог" in director_text
    assert "НЕ пиши беспомощно «к сожалению, не удалось открыть страницу, информации нет»" in director_text


def test_parse_yahoo_unwraps_redirect_and_extracts_snippets():
    from app.services.server_search import parse_yahoo

    html = """
    <div class="dd algo">
      <h3><a href="https://r.search.yahoo.com/_ylt=abc/RV=2/RE=123/RO=10/RU=https%3A%2F%2Fdocs.python.org%2F3%2Fwhatsnew%2F3.13.html/RK=2/">What's New In Python 3.13</a></h3>
      <div class="compText"><p>Official release notes for Python 3.13 with free-threaded mode and JIT.</p></div>
    </div>
    <div class="algo">
      <h3><a href="https://search.yahoo.com/preferences">Yahoo Preferences</a></h3>
      <div class="compText"><p>Should be filtered out.</p></div>
    </div>
    """
    rows = parse_yahoo(html)
    assert len(rows) == 1
    assert rows[0]["url"] == "https://docs.python.org/3/whatsnew/3.13.html"
    assert "free-threaded" in rows[0]["snippet"]
    assert rows[0]["provider"] == "yahoo"


def test_openai_fallback_disabled_by_default(monkeypatch):
    from app.services import server_search as search

    monkeypatch.delenv("OPENAI_SEARCH_FALLBACK", raising=False)
    monkeypatch.setattr(search, "_fetch", AsyncMock(return_value=([], "unavailable")))
    monkeypatch.setattr(search, "_fetch_with_proxy", AsyncMock(return_value=([], "unavailable")))
    monkeypatch.setattr(search, "_fetch_bing_proxy", AsyncMock(return_value=([], "unavailable")))
    oa_mock = AsyncMock(return_value=([{"title": "Hit", "url": "https://example.com/1", "snippet": "ok"}], "ok"))
    monkeypatch.setattr(search, "_search_openai_fallback", oa_mock)

    res = asyncio.run(search._search("Python 3.13 release notes", []))
    assert res["status"] == "unavailable"
    assert res["paid_api_used"] is False
    oa_mock.assert_not_awaited()


def test_openai_fallback_runs_when_enabled_and_free_providers_fail(monkeypatch):
    from app.services import server_search as search

    monkeypatch.setenv("OPENAI_SEARCH_FALLBACK", "1")
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    fetch_mock = AsyncMock(side_effect=AssertionError("free metasearch must be skipped"))
    monkeypatch.setattr(search, "_fetch", fetch_mock)
    monkeypatch.setattr(search, "_fetch_with_proxy", fetch_mock)
    monkeypatch.setattr(search, "_fetch_bing_proxy", fetch_mock)
    oa_mock = AsyncMock(return_value=([
        {
            "title": "What's New In Python 3.13",
            "url": "https://docs.python.org/3/whatsnew/3.13.html",
            "snippet": "Official Python 3.13 release notes.",
            "provider": "openai_web",
        }
    ], "ok"))
    monkeypatch.setattr(search, "_search_openai_fallback", oa_mock)

    res = asyncio.run(search._search("Python 3.13 release notes", []))
    assert res["status"] == "ok"
    assert res["paid_api_used"] is True
    assert res["engines"] == {"openai": "ok"}
    assert res["results"][0]["url"] == "https://docs.python.org/3/whatsnew/3.13.html"
    oa_mock.assert_awaited_once()
    fetch_mock.assert_not_awaited()


def test_openai_fallback_triggers_when_free_degraded_and_bing_only_has_weak_homepages(monkeypatch):
    from app.services import server_search as search

    monkeypatch.setenv("OPENAI_SEARCH_FALLBACK", "1")
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    fetch_mock = AsyncMock(side_effect=AssertionError("free metasearch must be skipped when OpenAI search is enabled"))
    monkeypatch.setattr(search, "_fetch", fetch_mock)
    monkeypatch.setattr(search, "_fetch_with_proxy", fetch_mock)
    monkeypatch.setattr(search, "_fetch_bing_proxy", fetch_mock)
    oa_mock = AsyncMock(return_value=([
        {
            "title": "Introducing Claude Opus 5.6",
            "url": "https://www.anthropic.com/claude-opus-5-6",
            "snippet": "Claude Opus 5.6 brings long-running agentic coding improvements.",
            "provider": "openai_web",
        },
        {
            "title": "Claude Sonnet 5.6 changelog",
            "url": "https://claude.com/changelog/claude-sonnet-5-6",
            "snippet": "Sonnet 5.6 is built for everyday coding and speed.",
            "provider": "openai_web",
        },
    ], "ok"))
    monkeypatch.setattr(search, "_search_openai_fallback", oa_mock)

    res = asyncio.run(search._search("Anthropic Claude Opus 5.6", []))
    assert res["status"] == "ok"
    assert res["paid_api_used"] is True
    assert res["engines"] == {"openai": "ok"}
    assert res["results"][0]["provider"] == "openai_web"
    assert len(res["results"]) == 2
    oa_mock.assert_awaited_once()
    fetch_mock.assert_not_awaited()


def test_openai_search_only_respects_site_filter(monkeypatch):
    from app.services import server_search as search

    monkeypatch.setenv("OPENAI_SEARCH_FALLBACK", "1")
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    fetch_mock = AsyncMock(side_effect=AssertionError("free metasearch must be skipped"))
    monkeypatch.setattr(search, "_fetch", fetch_mock)
    oa_mock = AsyncMock(return_value=([
        {"title": "Other", "url": "https://other.example/doc", "snippet": "Unrelated host", "provider": "openai_web"},
        {"title": "Anthropic News", "url": "https://www.anthropic.com/news/claude", "snippet": "Official post", "provider": "openai_web"},
    ], "ok"))
    monkeypatch.setattr(search, "_search_openai_fallback", oa_mock)

    res = asyncio.run(search._search("claude release", ["anthropic.com"]))
    assert res["status"] == "ok"
    assert [r["url"] for r in res["results"]] == ["https://www.anthropic.com/news/claude"]
    assert res["engines"] == {"openai": "ok"}
    fetch_mock.assert_not_awaited()


def test_provider_cooldown_skips_repeated_ddg_and_yahoo_calls(monkeypatch):
    from app.services import server_search as search

    calls = {"n": 0}

    class FakeResp:
        status = 202

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

    class FakeSession:
        def __init__(self, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def get(self, url, **kwargs):
            calls["n"] += 1
            return FakeResp()

    async def run():
        search.state().cooldown_until.clear()
        with patch("aiohttp.ClientSession", FakeSession):
            r1, s1 = await search._fetch_with_proxy("duckduckgo", "test query", None, 2.0)
            r2, s2 = await search._fetch_with_proxy("duckduckgo", "another query", None, 2.0)
        assert r1 == [] and s1 == "limited"
        assert r2 == [] and s2 == "limited"
        assert calls["n"] == 1
        search.state().cooldown_until.clear()

    asyncio.run(run())


def test_openai_fallback_snippet_strips_crawler_prefixes(monkeypatch):
    from types import SimpleNamespace
    from app.services import server_search as search

    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    fake_resp = SimpleNamespace(
        output_text="Published: today; Crawled: today; Fresh summary text.",
        output=[
            SimpleNamespace(
                type="web_search_call",
                results=[
                    {
                        "title": "Fresh Article",
                        "url": "https://example.com/news/claude-5-6/?utm_source=openai&gclid=123",
                        "snippet": "Published: 2 days ago; Crawled: yesterday; Content type: text/html; Claude Opus 5.6 launched.",
                    },
                    {
                        "title": "Fresh Article Duplicate",
                        "url": "https://www.example.com/news/claude-5-6",
                        "snippet": "Duplicate tracking URL should be skipped.",
                    },
                ],
                action=None,
            )
        ],
    )
    captured = {}

    async def fake_model_call(_client, payload, **_kwargs):
        captured["payload"] = payload
        return fake_resp

    with patch("app.billing.call_budget.model_call", side_effect=fake_model_call):
        rows, status = asyncio.run(search._search_openai_fallback("Claude Opus 5.6", []))

    assert status == "ok"
    assert len(rows) == 1
    assert rows[0]["snippet"] == "Claude Opus 5.6 launched."
    assert captured["payload"]["tools"] == [{"type": "web_search", "search_context_size": "medium"}]
    assert captured["payload"]["reasoning"] == {"effort": "low"}
    assert captured["payload"]["max_output_tokens"] == 220


