from copy import deepcopy
import asyncio
import json
import pytest
from app.services.request_economy import compact_request, directory_question, list_root
from app.billing.plans import our_tokens


@pytest.mark.parametrize(
    "model", ["gpt-6-luna", "gpt-6-sol", "gpt-6.2-sol", "gpt-6.1-terra"]
)
def test_confirmed_cache(model):
    assert our_tokens(model, 100, 0, 100) == our_tokens(model, 10)
    assert our_tokens(model, 100, 40, 50) == our_tokens(model, 95)
    assert our_tokens(model, 100, 0, 120) == our_tokens(model, 10)
    assert our_tokens(model, 1, 0, 1) > 0
    assert our_tokens("claude-opus-5.6", 100, 0, 100) == our_tokens(
        "claude-opus-5.6", 25
    )


def block(cid, text, responses, path="src/main.cpp"):
    fn = dict(name="workspace_read", arguments=json.dumps({"path": path}))
    if responses:
        return [
            dict(type="function_call", call_id=cid, **fn),
            dict(type="function_call_output", call_id=cid, output=text),
        ]
    return [
        dict(role="assistant", tool_calls=[dict(id=cid, function=fn)]),
        dict(role="tool", tool_call_id=cid, content=text),
    ]


@pytest.mark.parametrize("responses", [True, False])
def test_local_history(responses):
    key, field = ("input", "output") if responses else ("messages", "content")
    text = "".join(f"{i}|int unique_variable_{i} = {i};\n" for i in range(200))
    changed = text.replace("variable_45 ", "variable_45b ")
    req = {
        key: block("base", text, responses)
        + block("dup", text, responses)
        + block("next", changed, responses)
        + block("other", changed, responses, "different.cpp")
    }
    original = deepcopy(req)
    packed = compact_request(req, responses=responses)[key]
    assert req == original
    assert packed[1][field] == text
    assert "base" in packed[3][field] and len(packed[3][field]) < 100
    assert "variable_45b" in packed[5][field] and "variable_45 " in packed[5][field]
    assert len(packed[5][field]) < len(text) // 6
    assert packed[7][field] == changed
    assert (
        compact_request({key: req[key][4:]}, responses=responses)[key][1][field]
        == changed
    )


def test_stable_tools_and_instructions():
    tools = [dict(name=n, type="function") for n in ("write", "read")]
    instructions = {"role": "system", "content": "core"}
    user = {"role": "user", "content": "repeat"}
    req = dict(tools=tools, input=[instructions, instructions, user, user])
    out = compact_request(req, responses=True)
    assert out["tools"] == tools[::-1]
    assert out["input"] == [instructions, user, user]
    assert len(req["input"]) == 4


def test_directory(monkeypatch):
    from app.services import sandbox_client

    async def execute(name, args, uid):
        assert name == "workspace_ls" and args == {"path": "."}
        return "dir  include\nfile main.cpp"

    monkeypatch.setattr(sandbox_client, "run_workspace_tool", execute)
    assert directory_question("Покажи файлы в корне проекта")
    assert not directory_question("Покажи файлы в корне проекта и удали дубли")
    assert "main.cpp" in asyncio.run(list_root(12))
