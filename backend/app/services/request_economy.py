"""Compact model inputs without storing file contents across calls or users."""

import difflib
import json
import re


def directory_question(text):
    return bool(
        re.fullmatch(
            r"(?:(?:покажи|выведи|перечисли) (?:мне )?(?:список )?(?:файлы|файлов)(?: и папки)? в корне проекта|"
            r"что (?:находится |лежит )?в корне проекта|list (?:the )?files in (?:the )?project root)[.?!]?",
            " ".join((text or "").lower().split()),
        )
    )


async def list_root(uid):
    from app.services.sandbox_client import run_workspace_tool

    raw = await run_workspace_tool("workspace_ls", {"path": "."}, uid)
    body = raw.split("\n\n", 1)[0].strip()
    if body in ("(пусто)", "(пустая папка)"):
        return "В корне проекта нет видимых файлов и папок."
    if not body or not all(
        re.match(r"^(?:file |dir  |.+  (?:файл|папка)(?: |$)|\.\.\.$)", line)
        for line in body.splitlines()
    ):
        return "Не удалось получить список файлов. Проверьте, что выбрана папка проекта и есть доступ к ней."
    fence = chr(96) * max(
        3, 1 + max(map(len, re.findall(chr(96) + "+", body)), default=0)
    )
    return f"В корне проекта вижу следующие элементы.\n\n{fence}text\n{body}\n{fence}"


def _read_calls(item):
    if item.get("type") == "function_call":
        yield item.get("call_id"), item
    elif item.get("role") == "assistant":
        for tc in item.get("tool_calls") or []:
            if isinstance(tc, dict):
                yield tc.get("id"), tc.get("function") or {}


def _shorter(base_id, before, now):
    if before == now:
        return f"Повторное чтение. Результат полностью совпадает с {base_id} выше."
    if len(now) > 80000 or len(before) > 80000:
        return now
    old, new = before.splitlines(keepends=True), now.splitlines(keepends=True)
    if max(len(old), len(new)) > 1200 or min(len(old), len(new)) < 8:
        return now
    # Retain exact whitespace and line endings, including missing final newline.
    if not old[-1].endswith("\n"):
        old[-1] += "\n"
    if not new[-1].endswith("\n"):
        new[-1] += "\n"
    delta = "".join(
        difflib.unified_diff(old, new, fromfile=base_id, tofile="current", n=3)
    )
    if not delta:
        return now
    result = (
        f"Разница с полным результатом {base_id} выше. Номера @@ относятся к выводу. Остальное без изменений. Конечный LF: {now.endswith(chr(10))}.\n"
        + delta
    )
    return result if len(result) < len(now) * 0.7 else now


def compact_request(request, *, responses):
    # Reconstruct references solely from full outputs present in THIS request.
    result = dict(request)
    tools = result.get("tools")
    if (
        isinstance(tools, list)
        and tools
        and all(isinstance(t, dict) and t.get("type") == "function" for t in tools)
    ):

        def name(t):
            return str(t.get("name") or (t.get("function") or {}).get("name") or "")

        if len(set(map(name, tools))) == len(tools):
            result["tools"] = sorted(tools, key=name)
    key = "input" if responses else "messages"
    items = request.get(key)
    if not isinstance(items, list):
        return result
    calls, bases, packed = {}, {}, []
    for item in items:
        if not isinstance(item, dict):
            packed.append(item)
            continue
        if (
            item.get("role") in {"system", "developer"}
            and packed
            and item == packed[-1]
        ):
            continue
        for cid, fn in _read_calls(item):
            if (
                not isinstance(cid, str)
                or not re.fullmatch(r"[a-zA-Z0-9._:-]{1,160}", cid)
                or not isinstance(fn, dict)
                or fn.get("name") != "workspace_read"
            ):
                continue
            args = fn.get("arguments")
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except (ValueError, RecursionError):
                    continue
            if (
                isinstance(args, dict)
                and isinstance(args.get("path"), str)
                and args["path"]
            ):
                calls[cid] = json.dumps(args, sort_keys=True, ensure_ascii=False)
        if item.get("type") == "function_call_output" or item.get("role") == "tool":
            cid = item.get("call_id") if responses else item.get("tool_call_id")
            target = calls.get(cid)
            field = "output" if responses else "content"
            text = item.get(field)
            if (
                target
                and isinstance(text, str)
                and len(text) > 1024
                and "обрезано" not in text
                and "вывода сокращена" not in text
            ):
                if target in bases:
                    short = _shorter(*bases[target], text)
                    if short != text:
                        item = {**item, field: short}
                    else:
                        bases[target] = (cid, text)
                else:
                    bases[target] = (cid, text)
        packed.append(item)
    result[key] = packed
    return result
