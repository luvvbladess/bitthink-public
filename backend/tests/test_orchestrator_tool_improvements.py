import asyncio
import json
from types import SimpleNamespace

import pytest

from app.services.agent_progress import AgentProgress
from app.services.read_batches import PARALLEL_READS, ToolReadMemory, read_batch, read_run, tool_error_message
from app.services.run_protocol import RunRecord, current_run
from app.services.task_route import explicit_research_route


def test_expanded_parallel_reads_include_web_search_skills_and_chats():
    for name in ("web_search", "load_skill", "list_skills", "search_chats", "recent_chats", "image_search"):
        assert name in PARALLEL_READS

    calls = [
        SimpleNamespace(name="web_search", arguments='{"query":"a"}'),
        SimpleNamespace(name="load_skill", arguments='{"name":"research"}'),
        SimpleNamespace(name="read_chat_document", arguments='{"filename":"spec.pdf"}'),
        SimpleNamespace(name="workspace_write", arguments='{"path":"out.txt","content":"x"}'),
    ]
    batch = read_run(calls, 0, PARALLEL_READS)
    assert [c.name for c in batch] == ["web_search", "load_skill", "read_chat_document"]


def test_read_batch_runs_concurrently_and_deduplicates_web_search():
    seen = []
    active = 0
    peak = 0

    async def exec_call(call):
        nonlocal active, peak
        seen.append((call.name, call.arguments))
        active += 1
        peak = max(peak, active)
        await asyncio.sleep(0.03)
        active -= 1
        return f"ok:{call.name}"

    calls = [
        SimpleNamespace(name="web_search", arguments='{"query":"btc"}'),
        SimpleNamespace(name="web_search", arguments='{"query":"btc"}'),
        SimpleNamespace(name="load_skill", arguments='{"name":"research"}'),
    ]
    res = asyncio.run(read_batch(calls, PARALLEL_READS, exec_call))
    assert res == ["ok:web_search", "ok:web_search", "ok:load_skill"]
    assert len(seen) == 2
    assert peak == 2


def test_tool_read_memory_compacts_repeats_and_invalidates_mutable_only():
    mem = ToolReadMemory()
    payload = "A" * 400
    doc = "D" * 400

    first_ws = mem.compact_or_record("call_1", "workspace_read", {"path": "main.py"}, payload)
    first_doc = mem.compact_or_record("call_2", "read_chat_document", {"filename": "tz.pdf"}, doc)
    assert first_ws == payload
    assert first_doc == doc

    second_ws = mem.compact_or_record("call_3", "workspace_read", {"path": "main.py"}, payload)
    parsed = json.loads(second_ws)
    assert parsed["same_as_tool_call"] == "call_1"

    # AgentProgress must treat same_as_tool_call as non-progress.
    progress = AgentProgress(6)
    progress.observe("workspace_read", {"path": "main.py"}, second_ws)
    assert progress.advanced is False

    # Mutating write invalidates workspace_read memory, keeping read_chat_document intact.
    mem.invalidate_if_mutating("workspace_edit")
    after_edit_ws = mem.compact_or_record("call_4", "workspace_read", {"path": "main.py"}, payload)
    after_edit_doc = mem.compact_or_record("call_5", "read_chat_document", {"filename": "tz.pdf"}, doc)
    assert after_edit_ws == payload
    assert json.loads(after_edit_doc)["same_as_tool_call"] == "call_2"


def test_tool_read_memory_never_compacts_errors_or_short_outputs():
    mem = ToolReadMemory()
    short = "ok"
    err = "Ошибка чтения: " + ("x" * 350)
    assert mem.compact_or_record("c1", "workspace_read", {"path": "a"}, short) == short
    assert mem.compact_or_record("c2", "workspace_read", {"path": "a"}, short) == short
    assert mem.compact_or_record("c3", "browse_page", {"url": "https://example.com"}, err) == err
    assert mem.compact_or_record("c4", "browse_page", {"url": "https://example.com"}, err) == err


def test_tool_error_message_classifies_safely_without_leaking_secrets():
    t_msg = tool_error_message(TimeoutError("https://secret.internal/?token=abc"))
    c_msg = tool_error_message(ConnectionError("sk-secret-key"), json_format=True)
    v_msg = tool_error_message(ValueError("bad path"))
    assert "token=abc" not in t_msg and "время" in t_msg.lower()
    parsed = json.loads(c_msg)
    assert parsed["error"] == "tool_connection_error" and "sk-secret-key" not in parsed["message"]
    assert "параметр" in v_msg.lower()


def test_run_protocol_evidence_prompt_prioritizes_read_sources():
    rec = RunRecord()
    rec.observe_page("URL: https://read-first.example/article\n\n" + ("Подтверждённый текст. " * 10))
    rows = [{"url": f"https://search-{i}.example/", "title": f"S{i}", "snippet": "snippet"} for i in range(35)]
    rec.observe_search(rows, "2026-12-18T00:00:00+00:00")

    prompt = rec.evidence_prompt()
    payload = json.loads(prompt.split("\n")[-1])
    urls = [s["url"] for s in payload["sources"]]
    assert "https://read-first.example/article" in urls
    assert payload["sources"][-1]["status"] == "read"
    assert len(payload["sources"]) == 24
    assert payload["sources_omitted"] == 12


def test_run_computer_tool_caches_immutable_and_mutable_reads_single_flight(monkeypatch):
    import computer_tools

    calls = []
    started = asyncio.Event()
    release = asyncio.Event()

    async def fake_impl(name, args, user_id):
        calls.append((name, dict(args)))
        if name == "workspace_read" and len(calls) == 1:
            started.set()
            await release.wait()
        if name == "browse_fail":
            return "Ошибка: сбой"
        return f"result:{name}:{len(calls)}"

    monkeypatch.setattr(computer_tools, "_run_computer_tool", fake_impl)
    monkeypatch.setattr("app.services.computer_hooks.blocked_tool", lambda uid, n: False)
    monkeypatch.setattr("app.services.computer_hooks.output_limit", lambda uid: 12000)

    rec = RunRecord()
    token = current_run.set(rec)
    try:
        async def scenario():
            t1 = asyncio.create_task(computer_tools.run_computer_tool("workspace_read", {"path": "a.py"}, 1))
            await started.wait()
            t2 = asyncio.create_task(computer_tools.run_computer_tool("workspace_read", {"path": "a.py"}, 1))
            release.set()
            r1, r2 = await asyncio.gather(t1, t2)
            assert r1 == r2 == "result:workspace_read:1"
            assert len(calls) == 1

            # Immutable read also cached across calls.
            s1 = await computer_tools.run_computer_tool("server_search", {"query": "q"}, 1)
            s2 = await computer_tools.run_computer_tool("server_search", {"query": "q"}, 1)
            assert s1 == s2
            assert sum(1 for n, _ in calls if n == "server_search") == 1

            # Mutating tool invalidates workspace_read cache, keeps server_search cache.
            await computer_tools.run_computer_tool("workspace_write", {"path": "a.py", "content": "x"}, 1)
            r3 = await computer_tools.run_computer_tool("workspace_read", {"path": "a.py"}, 1)
            s3 = await computer_tools.run_computer_tool("server_search", {"query": "q"}, 1)
            assert r3 != r1
            assert s3 == s1

        asyncio.run(scenario())
    finally:
        current_run.reset(token)


def test_explicit_research_route_fast_paths_clean_queries(monkeypatch):
    import director_router
    import openai_client

    assert explicit_research_route("Найди актуальную цену подписки Cursor Pro") == {
        "action": "research", "goal": "", "workspace_id": "",
    }
    assert explicit_research_route("Узнай курс доллара к рублю на сегодня") == {
        "action": "research", "goal": "", "workspace_id": "",
    }
    assert explicit_research_route("Найди цену и создай таблицу в Excel") is None
    assert explicit_research_route("Найди пример промпта для сайта") is None
    assert explicit_research_route("Найди и сделай лендинг") is None
    assert explicit_research_route("Найди цену", [{"product_id": "p1"}]) is None

    async def forbidden(*args, **kwargs):
        pytest.fail("Explicit research query should not invoke LLM classifier")

    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    monkeypatch.setattr(openai_client, "get_chat_response", forbidden)
    assert asyncio.run(director_router._route_turn("Найди актуальные тарифы Bit-Think", 1, [], ""))["action"] == "research"


def test_deepseek_client_batches_parallel_reads_and_handles_tool_errors(monkeypatch):
    import deepseek_client
    import computer_tools
    import search_engine

    monkeypatch.setattr(deepseek_client, "DEEPSEEK_API_KEY", "test-ds-key")
    monkeypatch.setattr(deepseek_client, "conversation_manager", SimpleNamespace(
        add_usage=lambda *a, **kw: None,
        get_chat_model=lambda *a, **kw: "deepseek-v4-pro",
    ))

    async def fake_web(query, max_results=12):
        await asyncio.sleep(0.02)
        return (f"Grounded:{query}", [{"query": "Ex", "summary": "https://example.com\nS"}])

    monkeypatch.setattr(search_engine, "build_grounded_web_context", fake_web)

    async def fake_tool(name, args, uid):
        if name == "browse_page":
            raise TimeoutError("timed out")
        await asyncio.sleep(0.02)
        return f"skill:{args.get('name')}"

    monkeypatch.setattr(computer_tools, "run_computer_tool", fake_tool)

    turns = [
        [
            SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(
                content=None, reasoning_content=None,
                tool_calls=[
                    SimpleNamespace(index=0, id="tc1", function=SimpleNamespace(name="web_search", arguments='{"query":"news"}')),
                    SimpleNamespace(index=1, id="tc2", function=SimpleNamespace(name="load_skill", arguments='{"name":"research"}')),
                    SimpleNamespace(index=2, id="tc3", function=SimpleNamespace(name="browse_page", arguments='{"url":"https://example.com"}')),
                ],
            ))], usage=None),
        ],
        [
            SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(
                content="Итог готов.", reasoning_content=None, tool_calls=None,
            ))], usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5, prompt_cache_hit_tokens=0)),
        ],
    ]

    captured_requests = []

    class FakeStream:
        def __init__(self, chunks):
            self._chunks = iter(chunks)

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def __aiter__(self):
            return self

        async def __anext__(self):
            try:
                return next(self._chunks)
            except StopIteration:
                raise StopAsyncIteration

    async def fake_create(**kw):
        captured_requests.append(kw)
        return FakeStream(turns.pop(0))

    fake_client = SimpleNamespace(
        chat=SimpleNamespace(
            completions=SimpleNamespace(create=fake_create)
        )
    )
    monkeypatch.setattr(deepseek_client, "client", fake_client)

    res = asyncio.run(deepseek_client.get_deepseek_response(
        [{"role": "user", "content": "Найди новости"}],
        model="deepseek-v4-pro",
        user_id=1,
        use_tools=True,
    ))
    assert res[0] == "Итог готов."
    assert any(item.get("summary", "").startswith("https://example.com\nS") for item in res[3])
    tool_msgs = [m for m in captured_requests[1]["messages"] if m.get("role") == "tool"]
    assert [m["tool_call_id"] for m in tool_msgs] == ["tc1", "tc2", "tc3"]
    assert tool_msgs[0]["content"] == "Grounded:news"
    assert tool_msgs[1]["content"] == "skill:research"
    assert "время" in tool_msgs[2]["content"].lower()
