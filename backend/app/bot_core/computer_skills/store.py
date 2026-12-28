"""Per-user custom skills. Builtin playbooks stay on disk; these live in the DB."""

from __future__ import annotations

import re
from typing import Any

NAME_RE = re.compile(r"^[a-z][a-z0-9_]{1,31}$")
MAX_SKILLS = 20
MAX_BODY = 64000
MAX_DESC = 180
MAX_TITLE = 80
MAX_TRIGGERS = 400
_PEM_PRIVATE_KEY_RE = re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----")
_PROVIDER_KEY_RES = (
    re.compile(r"\bsk-(?:proj-|live-|test-|ant-)?[A-Za-z0-9_-]{12,}\b"),
    re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b"),
    re.compile(r"\bAIza[0-9A-Za-z_-]{30,}\b"),
    re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"),
    re.compile(r"\bxox[baprs]-[0-9A-Za-z-]{10,}\b"),
    re.compile(r"\b\d{8,12}:[A-Za-z0-9_-]{30,}\b"),
)
_BEARER_TOKEN_RE = re.compile(r"(?i)\bbearer\s+([A-Za-z0-9._~+/=-]{20,})\b")
_CRED_ASSIGN_RE = re.compile(
    r"(?i)\b(?:password|passwd|пароль|api[_-]?key|client[_-]?secret|access[_-]?token|"
    r"auth[_-]?token|refresh[_-]?token|private[_-]?key|secret[_-]?key)"
    r"\s*[:=]\s*['\"]?([^\s'\"`<>$,;){}]+)['\"]?"
)
_PLACEHOLDER_RE = re.compile(
    r"(?i)(?:xxxx+|\*{3,}|your[_-]|my[_-]|example|sample|placeholder|changeme|"
    r"replace|dummy|fake|test[_-]|todo|redacted|insert|put[_-]|enter[_-])"
)
_NON_SECRET_VALUE_PREFIXES = (
    "os.", "env.", "process.", "settings.", "config.", "getenv", "environ",
    "vault.", "secrets.", "true", "false", "none", "null", "string", "str",
    "int", "bool", "required", "optional", "bearer",
)


def _is_placeholder(value: str) -> bool:
    return bool(_PLACEHOLDER_RE.search(value))


def contains_secret(text: str) -> bool:
    """Detect real hardcoded credentials while allowing docs/placeholders in skills."""
    if not text:
        return False
    if _PEM_PRIVATE_KEY_RE.search(text):
        return True
    for pattern in _PROVIDER_KEY_RES:
        for match in pattern.finditer(text):
            if not _is_placeholder(match.group(0)):
                return True
    for match in _BEARER_TOKEN_RE.finditer(text):
        if not _is_placeholder(match.group(1)):
            return True
    for match in _CRED_ASSIGN_RE.finditer(text):
        val = match.group(1).strip()
        if len(val) < 8:
            continue
        low = val.lower()
        if low in _NON_SECRET_VALUE_PREFIXES or low.startswith(_NON_SECRET_VALUE_PREFIXES):
            continue
        if _is_placeholder(val):
            continue
        return True
    return False


def normalize_name(name: str) -> str:
    return (name or "").strip().lower().replace("-", "_").replace(" ", "_")


def parse_triggers(raw: str) -> str:
    parts: list[str] = []
    seen: set[str] = set()
    for chunk in re.split(r"[,;\n]+", raw or ""):
        needle = " ".join(chunk.lower().split())
        if len(needle) < 3 or needle in seen:
            continue
        seen.add(needle)
        parts.append(needle)
        if len(parts) >= 12:
            break
    text = ", ".join(parts)
    return text[:MAX_TRIGGERS]


def _clean_text(value: str, limit: int) -> str:
    text = (value or "").strip()
    if contains_secret(text):
        raise ValueError("В скил нельзя класть пароли, ключи и токены.")
    return text[:limit]


def reserved_names() -> set[str]:
    from computer_skills.loader import builtin_names

    return set(builtin_names()) | {
        "save_skill",
        "delete_skill",
        "list_skills",
        "load_skill",
        "builtin",
        "custom",
    }


def validate_payload(
    *,
    name: str,
    description: str,
    body: str,
    title: str = "",
    triggers: str = "",
    allow_reserved: bool = False,
) -> dict[str, str]:
    slug = normalize_name(name)
    if not NAME_RE.match(slug):
        raise ValueError("Имя скила – латиница, цифры и _, с буквы, до 32 знаков. Например: demo_tone")
    if not allow_reserved and slug in reserved_names():
        raise ValueError(f"Имя «{slug}» занято общим скилом. Выберите другое.")
    desc = _clean_text(description, MAX_DESC)
    if not desc:
        raise ValueError("Нужно короткое описание: когда применять скил.")
    text = _clean_text(body, MAX_BODY)
    if len(text) < 12:
        raise ValueError("В правилах скила слишком мало текста.")
    heading = _clean_text(title or slug, MAX_TITLE)
    return {
        "name": slug,
        "title": heading,
        "description": desc,
        "body": text,
        "triggers": parse_triggers(triggers),
    }


def public_skill(row: dict[str, Any], *, origin: str) -> dict[str, Any]:
    return {
        "name": row.get("name") or "",
        "title": row.get("title") or row.get("name") or "",
        "description": row.get("description") or "",
        "body": row.get("body") or "",
        "triggers": row.get("triggers") or "",
        "enabled": bool(row.get("enabled", True)),
        "origin": origin,
        "scope": "chat" if origin == "custom" else "sandbox",
    }
