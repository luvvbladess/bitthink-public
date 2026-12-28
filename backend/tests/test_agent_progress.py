from test_openrouter_contract import chunk, provider, tool_call, oc
from app.services.orchestrator_metrics import phase
from app.services.agent_progress import AgentProgress
import asyncio
import json
import pytest


def execute(mode, loops):
    token = phase.set(mode)
    try:
        return asyncio.run(oc.get_openrouter_response(
            [{"role": "user", "content": "Make the model"}], use_skills=False,
            model="claude-fable-5.2", reasoning_effort="high", max_tool_loops=loops))
    finally:
        phase.reset(token)


@pytest.mark.parametrize("mode,loops", [("turbo",12), ("scientist",16), ("employee",6)])
def test_extends_productive_run(provider, mode, loops):
    for i in range(loops+2):
        provider.turns.append([chunk(calls=[tool_call(json.dumps({"path": str(i)}))])])
        provider.results.append(str(i))
    provider.turns.append([chunk(content="verified")])
    result = execute(mode, loops)
    assert result[0] == "verified" and len(provider.actions) == loops+2
    assert provider.requests[loops-1]["tools"]


def test_recover_incomplete_action(provider):
    provider.turns.extend([[chunk(calls=[tool_call()])],
                           [chunk(finish="length", calls=[tool_call('{"path":')])],
                           [chunk(content="verified")]])
    result = execute("turbo",12)
    assert result[0] == "verified" and len(provider.actions) == 1
    # 1st recovery keeps reasoning.effort stable for explicit_cache models so prompt cache stays hot
    assert provider.requests[-1]["extra_body"]["reasoning"]["effort"] == "high"
    assert sum(m["role"]=="tool" for m in provider.requests[-1]["messages"])==1


def test_length_retry_bounded(provider):
    provider.turns.extend([[chunk(finish="length")]]*3)
    assert execute("turbo",12).error_kind=="output_limit"
    assert len(provider.requests)==3


def test_stall_forces_summary(provider):
    provider.turns.extend([[chunk(calls=[tool_call()])]]*5 + [[chunk(content="partial")]])
    assert execute("scientist",16)[0]=="partial"
    assert provider.requests[-1]["tools"] is None


def test_errors_are_not_progress():
    progress=AgentProgress(12)
    for i in range(4):
        progress.observe("build",{"path":i},'{"exit_code":1}')
        step=progress.next_step(i+1)
    assert step=="close"


def test_regular_chat_unchanged(provider):
    provider.turns.extend([[chunk(calls=[tool_call()])],[chunk(content="done")]])
    assert execute("director",2)[0]=="done"
    assert provider.requests[-1]["tools"] is None


def test_recheck_after_edits():
    progress = AgentProgress(12)
    for i, body in enumerate(["first", "second", "third", "timestamp"], 1):
        progress.observe("read", {"path":"a"}, body)
        progress.next_step(i)
        assert progress.stalled == int(i == 4)


def test_refusal_is_not_replayed(provider):
    provider.turns.append([chunk(finish="content_filter")])
    assert execute("turbo",12).error_kind == "provider_refusal"
    assert len(provider.requests)==1
