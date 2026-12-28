import asyncio
from itertools import product
import json
from string import ascii_lowercase

import pytest

from app.services import source_spelling as engine
from app.services.spelling_task import plan_and_apply, spelling_task

REQUEST = "Прочитай все файлы в папках include и src, найди и исправь орфографические ошибки в "
RENAMES = {"Reciever": "Receiver", "proccess": "process", "lenght": "length"}


@pytest.fixture
def tree(tmp_path):
    for d in ["src", "include"]:
        (tmp_path / d).mkdir()
    (tmp_path / "include/a.hpp").write_bytes(
        b"\xef\xbb\xbfclass Reciever { public: int lenght; void proccess(); }; //teh\r\n"
    )
    (tmp_path / "src/a.cpp").write_bytes(
        b'#include "a.hpp"\nvoid Reciever::proccess(){ lenght = 1; }\nconst char *str=R"(// teh)"; /* teh */\n'
    )
    return tmp_path


def test_route():
    assert spelling_task(REQUEST + "комментариях к коду") == "comments"
    assert (
        spelling_task(REQUEST + "названиях классов, функций и полей классов")
        == "symbols"
    )
    assert not spelling_task(REQUEST + "комментариях, но не меняй файлы")
    assert not spelling_task(REQUEST + "названиях классов")


def plan(tree):
    scan = engine.run(tree, dict(kind="symbols", action="scan"))
    assert set(scan["words"]) == set(RENAMES)
    return dict(
        kind="symbols", revision=scan["revision"], action="apply", changes=RENAMES
    )


def test_rename(tree):
    result = engine.run(tree, plan(tree))
    assert result["hits"] == 6
    assert b"Receiver::process(){ length" in (tree / "src/a.cpp").read_bytes()
    assert (tree / result["backup"] / "include/a.hpp.bak").exists()
    assert len(list(tree.rglob("*.cpp"))) == 1


def test_rollback(tree, monkeypatch):
    old = (tree / "include/a.hpp").read_bytes()
    replace = engine.os.replace

    def fail(src, dst):
        if dst.name == "a.cpp":
            raise PermissionError()
        replace(src, dst)

    monkeypatch.setattr(engine.os, "replace", fail)
    with pytest.raises(ValueError, match="откачены"):
        engine.run(tree, plan(tree))
    assert (tree / "include/a.hpp").read_bytes() == old


@pytest.mark.parametrize(
    "extra", ["#define USE Reciever", 'const char *x="lenght";', "int length;"]
)
def test_conflict(tree, extra):
    (tree / "src/b.cpp").write_text(extra)
    args = dict(kind="symbols", action="scan")
    with pytest.raises(ValueError, match="совпадение"):
        engine.run(
            tree,
            dict(
                kind="symbols",
                action="apply",
                revision=engine.run(tree, args)["revision"],
                changes=RENAMES,
            ),
        )


def test_external(tree):
    (tree / "test.cpp").write_text("Reciever obj;")
    with pytest.raises(ValueError, match="совпадение"):
        engine.run(tree, plan(tree))


def test_stale(tree):
    args = plan(tree)
    (tree / "src/a.cpp").write_text("other")
    with pytest.raises(ValueError, match="изменились"):
        engine.run(tree, args)
    assert (tree / "src/a.cpp").read_text() == "other"


def test_no_partial_on_limit(tree):
    words = ["".join(x) for x in product(ascii_lowercase, repeat=3)][:500]
    f = tree / "src/extra.cpp"
    f.write_text("// " + " ".join(words))

    async def tool(args):
        assert args["action"] == "scan"
        return engine.run(tree, args)

    async def infer(batch):
        if "aaa" in batch:
            return '{"aaa":"aab"}'
        raise RuntimeError("limit")

    with pytest.raises(RuntimeError, match="limit"):
        asyncio.run(plan_and_apply("comments", tool, infer))
    assert "aaa" in f.read_text()


def test_web_workspace(tree, monkeypatch):
    from app.services import workspace_fs

    monkeypatch.setattr(workspace_fs, "user_root", lambda uid: tree)
    for i in range(100):
        (tree / "src" / f"{i}.cpp").write_text("// teh\n" * 100)
    calls = []

    async def tool(args):
        return json.loads(workspace_fs.dispatch(123, "source_spelling", args))

    async def infer(batch):
        calls.append(batch)
        return '{"teh":"the"}'

    result = asyncio.run(plan_and_apply("comments", tool, infer))
    assert calls == [["teh"]]
    assert "10002" in result
    assert (tree / "include/a.hpp").read_bytes().endswith(b"//the\r\n")
    assert b'R"(// teh)"; /* the */' in (tree / "src/a.cpp").read_bytes()


def test_director_with_desktop_transport(tree, monkeypatch):
    from app.services.desktop_context import desktop_executor, desktop_capabilities
    import director_router
    import openai_client
    from conversations import conversation_manager

    ops = []

    async def execute(name, args):
        assert name == "source_spelling"
        ops.append(args["action"])
        return engine.dispatch(tree, args)

    async def model(messages, **kwargs):
        assert not kwargs["use_tools"]
        assert set(json.loads(messages[-1]["content"])) == set(RENAMES)
        return json.dumps(RENAMES), [], "", []

    monkeypatch.setattr(openai_client, "get_chat_response", model)
    monkeypatch.setattr(
        conversation_manager, "get_subscription", lambda uid: {"tier": "pro"}
    )
    token = desktop_executor.set(execute)
    caps = desktop_capabilities.set(frozenset(["source_spelling"]))
    try:
        prompt = REQUEST + "названиях классов, функций и полей классов"
        answer, *_ = asyncio.run(
            director_router.get_director_response(
                [dict(role="user", content=prompt)], prompt, 123, None
            )
        )
        assert ops == ["scan", "apply"], answer
        assert "Receiver" in answer
    finally:
        desktop_executor.reset(token)
        desktop_capabilities.reset(caps)


def test_cpp_build_before_and_after(tree):
    import shutil
    import subprocess

    compiler = shutil.which("cl") or shutil.which("g++") or shutil.which("clang++")
    if not compiler:
        pytest.skip("No C++ compiler")
    (tree / "src/main.cpp").write_text(
        '#include "a.hpp"\nint main(){Reciever r; r.proccess(); return r.lenght-1;}\n'
    )
    for stage in ("original", "corrected"):
        if stage == "corrected":
            engine.run(tree, plan(tree))
        for src in ("src/a.cpp", "src/main.cpp"):
            flags = (
                ["/nologo", "/c", "/Iinclude"]
                if compiler.lower().endswith("cl.exe")
                else ["-c", "-Iinclude"]
            )
            subprocess.run([compiler, *flags, src], cwd=tree, check=True)
