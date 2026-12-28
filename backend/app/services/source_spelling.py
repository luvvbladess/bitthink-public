"""Local C/C++ spelling pass. The model sees only the deduplicated vocabulary."""

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import sys
import tempfile

EXT = {
    ".c",
    ".cc",
    ".cxx",
    ".cpp",
    ".h",
    ".hpp",
    ".hxx",
    ".hh",
    ".ipp",
    ".inl",
    ".tpp",
    ".cu",
    ".cuh",
}
TOKEN = re.compile(
    r"""(?P<raw>R"(?P<delimiter>[^\s()\\]{0,16})\(.*?\)(?P=delimiter)")|(?P<string>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(?P<comment>//[^\r\n]*|/\*.*?\*/)|(?P<word>[^\W\d]\w*)""",
    re.S,
)
WORD = re.compile(r"(?<![\w@./\\])[^\W\d_]{3,}(?![\w/\\])")
DECL = re.compile(
    r"\b(?:class|struct|union)\s+(\w+)|\b(?:[\w:<>]+[ \t*&]+)(\w+)\s*(?=\(|[;={\[])"
)
SKIP = {".git", ".bitclient", "node_modules", ".venv", "__pycache__"}
LIMIT = 80 * 1024 * 1024


def files(root, symbols):
    total = 0
    for folder in ("include", "src"):
        p = root / folder
        if not p.is_dir() or p.is_symlink() or p.resolve() != p:
            raise ValueError("Нужны обычные папки include и src в корне проекта.")

    def fail(error):
        raise error

    for base, dirs, names in os.walk(root, onerror=fail):
        base = Path(base)
        dirs[:] = sorted(
            d
            for d in dirs
            if d not in SKIP
            and not d.startswith(".bitthink-spell-")
            and (symbols or base != root or d in {"include", "src"})
        )
        for d in dirs:
            if (base / d).is_symlink() or (base / d).resolve() != base / d:
                raise ValueError(
                    "Обнаружена ссылка на каталог. Проверьте границы проекта."
                )
        for name in sorted(names):
            p = base / name
            if (not symbols and base == root) or p.suffix.lower() not in EXT:
                continue
            info = p.lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or p.resolve() != p:
                raise ValueError("Исходник является ссылкой: " + name)
            total += info.st_size
            if total > LIMIT or info.st_size > 5_000_000:
                raise ValueError("Превышен размер безопасной пакетной проверки.")
            raw = p.read_bytes()
            if b"\0" in raw:
                raise ValueError("Не текстовый исходник: " + name)
            yield p, raw.decode("utf-8")


def extract(text, symbols):
    spans, hidden = [], []
    for m in TOKEN.finditer(text):
        if m.lastgroup == "word":
            if symbols:
                spans.append((m.start(), m.end(), m[0]))
            continue
        hidden.append((m.start(), m.end()))
        if not symbols and m.lastgroup == "comment":
            for w in WORD.finditer("  " + m[0][2:]):
                spans.append((m.start() + w.start(), m.start() + w.end(), w[0]))
    if not symbols:
        return spans, set()
    code = list(text)
    for a, b in hidden:
        code[a:b] = " " * (b - a)
    code = "".join(code)
    names = set()
    scopes = []
    end = 0
    for m in DECL.finditer(code):
        for brace in re.compile(r"[{}]").finditer(code, end, m.start()):
            if brace[0] == "{":
                scopes.append(
                    bool(
                        re.search(
                            r"\b(class|struct|union)\s+[^;{}()]+$",
                            code[max(0, brace.start() - 400) : brace.start()],
                        )
                    )
                )
            elif scopes:
                scopes.pop()
        end = m.start()
        if m[1]:
            names.add(m[1])
        elif (scopes and scopes[-1] or re.compile(r"\s*\(").match(code, m.end())) and m[
            0
        ].split()[0] not in {"return", "throw", "new", "delete", "case"}:
            names.add(m[2])
    return spans, names


RESERVED = set(
    """alignas alignof and and_eq asm auto bitand bitor bool break case catch char
char8_t char16_t char32_t class compl concept const consteval constexpr constinit const_cast
continue co_await co_return co_yield decltype default delete do double dynamic_cast else enum
explicit export extern false float for friend goto if inline int long mutable namespace new
noexcept not not_eq nullptr operator or or_eq private protected public register reinterpret_cast
requires return short signed sizeof static static_assert static_cast struct switch template this
thread_local throw true try typedef typeid typename union unsigned using virtual void volatile
wchar_t while xor xor_eq restrict override final main""".split()
)


def close_spelling(old, new):
    # At most two edits, including adjacent transpositions.
    if abs(len(old) - len(new)) > 2 or old[0].isupper() != new[0].isupper():
        return False

    def matches(a, b, left):
        while a and b and a[0] == b[0]:
            a, b = a[1:], b[1:]
        if not a or not b:
            return len(a) + len(b) <= left
        if not left:
            return False
        return (
            matches(a[1:], b[1:], left - 1)
            or matches(a, b[1:], left - 1)
            or matches(a[1:], b, left - 1)
            or (a[:2] == b[:2][::-1] and matches(a[2:], b[2:], left - 1))
        )

    return matches(old, new, 1 if len(old) < 5 else 2)


def commit(root, changes):
    # All backups and replacements must be ready before touching any source.
    folder = Path(tempfile.mkdtemp(prefix=".bitthink-spell-", dir=root))
    written = []
    try:
        for i, (p, old, new) in enumerate(changes):
            backup = folder / (str(p.relative_to(root)) + ".bak")
            backup.parent.mkdir(exist_ok=True, parents=True)
            backup.write_bytes(old)
            stage = folder / str(i)
            stage.write_bytes(new)
            for path in (backup, stage):
                shutil.copymode(p, path)
        for i, (p, old, new) in enumerate(changes):
            if p.resolve() != p or p.is_symlink() or p.read_bytes() != old:
                raise ValueError("Файл изменился параллельно.")
            os.replace(folder / str(i), p)
            written.append((p, new))
        if any(p.read_bytes() != new for p, new in written):
            raise ValueError("Проверка записи не пройдена.")
    except Exception as exc:
        failed = []
        for p, new in reversed(written):
            try:
                if p.resolve() != p or p.read_bytes() != new:
                    raise ValueError()
                os.replace(folder / (str(p.relative_to(root)) + ".bak"), p)
            except (OSError, ValueError):
                failed.append(p.name)
        if failed:
            raise RuntimeError(
                f"Нужна ручная сверка {failed[:5]}, копии в {folder.name}"
            ) from exc
        raise ValueError("Применение отменено, изменения откачены.") from exc
    return folder.name


def run(root, args):
    if args.get("action") != "apply":
        return process(root, args)
    lock = Path(root) / ".bitthink-spell-lock"
    try:
        lock.mkdir()
    except FileExistsError:
        raise ValueError(
            "Проверка уже идёт или была прервана. Проверьте резервные копии и .bitthink-spell-lock."
        )
    try:
        return process(root, args)
    finally:
        lock.rmdir()


def process(root, args):
    root = Path(root).resolve(strict=True)
    symbols = args["kind"] == "symbols"
    if args["kind"] not in {"symbols", "comments"}:
        raise ValueError("Неизвестный тип проверки.")
    mapping = args.get("changes", {})
    if not isinstance(mapping, dict) or len(mapping) > 1500:
        raise ValueError("Некорректный набор правок.")
    digest = hashlib.sha256()
    words, seen, conflicts, edits = set(), set(), set(), []
    count = hits = 0
    for p, text in files(root, symbols):
        rel = p.relative_to(root)
        inside = rel.parts[0] in ("src", "include")
        raw = text.encode()
        digest.update(
            json.dumps(rel.as_posix()).encode() + hashlib.sha256(raw).digest()
        )
        if not inside and not mapping:
            continue
        spans, names = extract(text, symbols)
        tokens = {w for _, _, w in spans}
        if inside:
            count += 1
            words.update(
                {w for w in names if 4 <= len(w) <= 100 and w not in RESERVED}
                if symbols
                else {w for w in tokens if len(w) <= 100}
            )
        else:
            conflicts.update(tokens.intersection(mapping))
        if not mapping:
            continue
        seen.update(tokens)
        if symbols:
            for line in re.sub(r"\\\r?\n", "", text).splitlines():
                if re.match(r"^\s*#", line) or "##" in line:
                    conflicts.update(
                        set(re.findall(r"\w+", line)).intersection(mapping)
                    )
            for m in TOKEN.finditer(text):
                if m.lastgroup in {"raw", "string"}:
                    conflicts.update(
                        set(re.findall(r"\w+", m[0])).intersection(mapping)
                    )
        if not inside or not tokens.intersection(mapping):
            continue
        pieces, offset = [], 0
        for a, b, w in spans:
            if w in mapping:
                pieces.extend((text[offset:a], mapping[w]))
                offset = b
                hits += 1
        pieces.append(text[offset:])
        edits.append((p, raw, "".join(pieces).encode()))
    if not count:
        raise ValueError("Исходники C/C++ в include и src не найдены.")
    rev = digest.hexdigest()
    if args.get("revision", rev) != rev:
        raise ValueError(
            "Состав или содержимое проекта изменились. Запустите проверку заново."
        )
    result = dict(files=count, revision=rev, total=len(words))
    if args.get("action") == "scan":
        start = int(args.get("offset", 0))
        # Transport pages are larger than model batches to avoid rescanning the tree.
        page = []
        size = 0
        for word in sorted(words)[start:]:
            size += len(word.encode()) + 4
            if size > 52000:
                break
            page.append(word)
        result["words"] = page
        return result
    if args.get("action") != "apply" or args.get("revision") != rev or not mapping:
        raise ValueError("Нет подтверждённого плана.")
    for old, new in mapping.items():
        if (
            old not in words
            or not isinstance(new, str)
            or not re.fullmatch(r"[^\W\d]\w*", new)
            or old == new
            or len(new) > 120
            or not close_spelling(old, new)
            or (not symbols and not new.isalpha())
            or (
                symbols
                and (
                    new in RESERVED
                    or old in RESERVED
                    or "__" in new
                    or new.startswith("_")
                    or old.isupper()
                    or re.findall(r"[0-9_]+", old) != re.findall(r"[0-9_]+", new)
                )
            )
        ):
            raise ValueError("Недопустимая замена.")
    if symbols and (
        conflicts
        or seen.intersection(mapping.values())
        or len(set(mapping.values())) != len(mapping)
    ):
        raise ValueError(
            "Обнаружено совпадение имён, макрос или ссылка за пределами выбранного кода."
        )
    result.update(hits=hits, modified=len(edits), backup=commit(root, edits))
    return result


def dispatch(root, args):
    try:
        result = run(root, args)
    except (OSError, ValueError, TypeError, KeyError, RuntimeError) as exc:
        result = {"error": str(exc)[:400]}
    return json.dumps(result, ensure_ascii=False)


if __name__ == "__main__":
    print(dispatch(Path.cwd(), json.load(sys.stdin)))
