"""Small, deterministic query refinements shared by chat and agent search."""

import re
from urllib.parse import unquote, urlsplit

_STOP = set(
    "найди поищи подскажи расскажи объясни пожалуйста как кто что где какой какая такой есть между разница чем добраться доехать мне про для или это его можно the for and with what how site www com org net".split()
)
_MODEL = re.compile(
    r"\b(?=[a-z0-9-]*[a-z])(?=[a-z0-9-]*\d)[a-z0-9]+(?:-[a-z0-9]+)*\b", re.I
)
_LORE = re.compile(r"\b(?:лор[уае]?|lore)\b", re.I)
_ROMAN = dict(
    zip(
        "абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
        "a b v g d e e zh z i y k l m n o p r s t u f kh ts ch sh sch _ y _ e yu ya".split(),
    )
)


def terms(query):
    text = re.sub(r"\bsite:\S+", "", query.casefold())
    return list(
        dict.fromkeys(
            w
            for w in re.findall(r"\w+(?:[.-]\w+)*", text)
            if len(w) >= 3 and w not in _STOP and not re.fullmatch(r"20\d\d", w)
        )
    )


def variants(word, lore):
    yield word
    if re.fullmatch("[а-яё]+", word):
        if len(word) >= 6:
            yield re.sub(
                r"(ского|ого|его|ами|ями|ому|ыми|ий|ая|ую|ой|ам|ом|а|ы|у|е|и)$",
                "",
                word,
            )
        if lore:
            if _LORE.fullmatch(word):
                yield "lore"
            else:
                name = (
                    re.sub(r"(?<=[бвгджзклмнпрстфхцчшщ])а$", "", word)
                    if len(word) > 5
                    else word
                )
                yield (
                    "".join(_ROMAN[c] for c in name)
                    .replace("_", "")
                    .replace("lok", "lock").replace("dedlock", "deadlock")
                )
                yield word.replace("э", "е")


def has_id(model, text):
    return bool(
        re.search(
            r"(?<![a-z0-9])"
            + r"[\s-]?".join(map(re.escape, model.split("-")))
            + r"(?![a-z0-9])",
            text,
            re.I,
        )
    )


def refinements(query, rows, relaxed):
    if any(c in query for c in '"«»:') or re.search(r"(?:^|\s)-\S", query):
        return []
    ids = list(dict.fromkeys(_MODEL.findall(query)))
    if (
        len(ids) == 2
        and all(len(code) >= 5 for code in ids)
        and not re.search(r"цен|купить|стоим|магазин|наличи|price|buy", query, re.I)
        and re.search(
            r"\b(?:разниц\w*|сравни\w*|отлич\w*|versus|vs|compare)\b", query, re.I
        )
    ):
        context = " ".join(
            w
            for w in query.split()
            if w not in ids
            and re.fullmatch(r"[A-Za-z0-9_.-]+", w)
            and w.lower() not in ("vs", "versus", "compare", "and")
        )
        return [
            (m + " " + context).strip()
            for m in ids
            if not any(has_id(m, str(r)) for r in rows[:3])
        ]
    if len(rows) >= 3:
        return []
    if not rows and relaxed != query:
        return [relaxed]
    words = terms(query)
    if _LORE.search(query) and any(re.search("[а-я]", w) for w in words):
        alt = " ".join(
            next((v for v in variants(w, True) if v.isascii()), w) for w in words
        )
    else:
        alt = re.sub(
            r"^(?:(?:найди|поищи|подскажи|расскажи|объясни|пожалуйста|как|что|где|можно ли|добраться|доехать|из|в)\b[ ,]*)+",
            "",
            query,
            flags=re.I,
        ).rstrip("? ")
        alt = re.sub(r"\bдо\s+([А-Яа-яЁё]+)ского вокзала\b", r"\1ский вокзал", alt)
    return [alt] if len(alt.split()) >= 2 and alt.casefold() != query.casefold() else []


def rank_results(rows, query, sites):
    words = terms(query)
    lore = bool(_LORE.search(query))
    models = list(
        dict.fromkeys(_MODEL.findall(re.sub(r"\bsite:\S+", "", query.lower())))
    )
    phrases = re.findall(r'["«]([^"»]+)["»]', query.casefold())
    route = (
        re.search(
            r"\b(?:из|от)\s+([\w-]+).*?\s+(?:до|в|к|на)\s+([\w-]+)", query.casefold()
        )
        if re.search(
            r"\b(?:добраться|доехать|дойти|проехать)\b",
            query,
            re.I,
        )
        else None
    )
    patterns = [
        re.compile(
            "|".join(
                r"(?<!\w)"
                + re.escape(v)
                + (r"(?!\w)" if v.isascii() or len(v) < 4 else "")
                for v in variants(w, lore)
                if v
            )
        )
        for w in words
    ]
    found = {}
    for index, row in enumerate(rows):
        url = row["url"]
        host = urlsplit(url).hostname or ""
        if sites and not any(
            host == site or host.endswith("." + site) for site in sites
        ):
            continue
        title = row["title"].casefold()
        text = " ".join(
            (title, unquote(url).casefold(), str(row.get("snippet") or "").casefold())
        )
        covered = {m for m in models if has_id(m, text)}
        if models and not covered:
            continue
        hits = [pat for pat in patterns if pat.search(text)]
        if not words and phrases and not all(p in text for p in phrases):
            continue
        if not models and len(hits) < min(3, (len(words) * 3 + 4) // 5):
            continue
        score = len(hits) + sum(bool(pat.search(title)) for pat in hits)
        score += 4 * sum(p in text for p in phrases) + 3 * len(covered)
        score += 2 * sum(w in host.split(".") for w in words)
        score += 3 * sum(
            bool(re.fullmatch(r"\d+(?:\.\d+)+", w) and pat.search(text))
            for w, pat in zip(words, patterns)
        )
        if not re.search(r"видео|video|youtube|ролик|смотреть", query, re.I):
            if (
                host.removeprefix("www.") in {"youtube.com", "youtu.be", "rutube.ru"}
                or "/video/" in url
            ):
                score -= 6
        if re.search(r"manual|инструкц|datasheet|pdf",query,re.I):
            score += 4 * urlsplit(url).path.lower().endswith(".pdf")
            score -= 4 * (host.removeprefix("www.") in {"scribd.com","issuu.com"})
        if route:
            origin, destination = (
                word[: max(4, len(word) - 3)] for word in route.groups()
            )
            title = row["title"].casefold()
            forward = re.search(
                r"\b(?:из|от)\s+"
                + re.escape(origin)
                + r".*?\s+(?:до|в|к|на)\s+"
                + re.escape(destination),
                title,
            )
            reverse = re.search(
                r"\b(?:из|от)\s+"
                + re.escape(destination)
                + r".*?\s+(?:до|в|к|на)\s+"
                + re.escape(origin),
                title,
            )
            if reverse and not forward:
                continue
            score += 4 * bool(forward)
            score += 2 * (origin in title and destination in title)
            score += 2 * bool(re.search(r"расписан|время отправления|рейсы", title))
            if "ноч" in query.casefold() and "ноч" in text:
                score += 2
        if url not in found or score > found[url][0]:
            found[url] = (score, -index, row, covered)
    ranked = sorted(found.values(), key=lambda item: item[:2], reverse=True)
    if len(models) == 2 and ranked:
        missing = set(models) - ranked[0][3]
        for i, item in enumerate(ranked[1:], 1):
            if missing & item[3]:
                ranked.insert(1, ranked.pop(i))
                break
    return [item[2] for item in ranked]
