"""Cached GitHub top-starred skills discovery and installation."""

from __future__ import annotations

import asyncio
import logging
import os
import re
import time
from pathlib import PurePosixPath
from typing import Any
from urllib.parse import quote

import httpx
import yaml

from app.core.repository import repo
from app.services.skill_packages import safe_path
from computer_skills.store import MAX_BODY, MAX_DESC, MAX_SKILLS, MAX_TITLE, normalize_name, reserved_names, validate_payload

log = logging.getLogger(__name__)

GITHUB_API = "https://api.github.com"
GITHUB_RAW = "https://raw.githubusercontent.com"
CACHE_TTL_S = 6 * 3600
MAX_RAW_BYTES = 256 * 1024
MAX_REPO_ITEMS = 60

_OWNER_OR_REPO_RE = re.compile(r"^[A-Za-z0-9_.-]{1,100}$")
_BRANCH_RE = re.compile(r"^[A-Za-z0-9._/-]{1,120}$")
_FRONTMATTER_RE = re.compile(r"\A---\s*\n(.*?)\n---\s*\n?(.*)\Z", re.S)
_HEADING_RE = re.compile(r"^\s*#{1,3}\s+(.+?)\s*$", re.M)
_RELEVANT_RE = re.compile(
    r"(skill|agent|claude|codex|cursor|prompt|design|workflow|mcp|assistant|copilot|playbook)",
    re.I,
)
_EXCLUDED_RE = re.compile(
    r"(^|/)(readme|license|changelog|contributing|code_of_conduct|security)\.md$",
    re.I,
)

# Three focused queries verified to return clean AI/agent skill repos sorted by stars.
_SEARCH_QUERIES = (
    "topic:agent-skills",
    "topic:claude-skills",
    "claude skills in:name,description",
)

# Renamed GitHub repositories referenced by legacy URLs in curated.json.
_REPO_ALIASES = {
    "affaan-m/everything-claude-code": "affaan-m/ecc",
}

_catalog_lock = asyncio.Lock()
_catalog_cache: dict[str, Any] | None = None
_catalog_expires_at: float = 0.0

_repo_items_lock = asyncio.Lock()
_repo_items_cache: dict[str, tuple[float, dict[str, Any]]] = {}


def clear_cache() -> None:
    """Reset in-memory GitHub skills caches (used by tests)."""
    global _catalog_cache, _catalog_expires_at
    _catalog_cache = None
    _catalog_expires_at = 0.0
    _repo_items_cache.clear()


def _headers(accept: str = "application/vnd.github+json") -> dict[str, str]:
    headers = {
        "Accept": accept,
        "User-Agent": "BitThink-Skills/1.0",
    }
    token = (os.getenv("GITHUB_TOKEN") or "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def validate_repo_ref(owner: str, repo_name: str, branch: str | None = None) -> tuple[str, str, str | None]:
    """Validate GitHub owner, repository name, and optional branch against traversal."""
    clean_owner = (owner or "").strip()
    clean_repo = (repo_name or "").strip()
    if (
        not _OWNER_OR_REPO_RE.match(clean_owner)
        or not _OWNER_OR_REPO_RE.match(clean_repo)
        or clean_owner in {".", ".."}
        or clean_repo in {".", ".."}
        or ".." in clean_owner
        or ".." in clean_repo
    ):
        raise ValueError("Некорректное имя репозитория GitHub.")
    if branch is None:
        return clean_owner, clean_repo, None
    clean_branch = branch.strip()
    if (
        not _BRANCH_RE.match(clean_branch)
        or clean_branch.startswith("/")
        or clean_branch.endswith("/")
        or ".." in clean_branch
    ):
        raise ValueError("Некорректное имя ветки GitHub.")
    return clean_owner, clean_repo, clean_branch


def validate_markdown_path(path: str) -> str:
    """Ensure a repository file path is relative, safe, and targets a Markdown file."""
    posix = safe_path((path or "").strip())
    if not posix.lower().endswith(".md"):
        raise ValueError("Можно устанавливать только .md-файлы навыков.")
    return posix


def _is_relevant_repo(item: dict[str, Any]) -> bool:
    if item.get("archived") or item.get("disabled"):
        return False
    haystack = " ".join(
        [
            str(item.get("full_name") or ""),
            str(item.get("description") or ""),
            " ".join(str(t) for t in (item.get("topics") or [])),
        ]
    )
    return bool(_RELEVANT_RE.search(haystack))


def _serialize_repo(item: dict[str, Any]) -> dict[str, Any]:
    owner_info = item.get("owner") or {}
    license_info = item.get("license") or {}
    return {
        "full_name": str(item.get("full_name") or ""),
        "owner": str(owner_info.get("login") or ""),
        "repo": str(item.get("name") or ""),
        "name": str(item.get("name") or ""),
        "description": str(item.get("description") or "").strip(),
        "stars": int(item.get("stargazers_count") or 0),
        "forks": int(item.get("forks_count") or 0),
        "language": str(item.get("language") or ""),
        "topics": [str(t) for t in (item.get("topics") or [])[:5]],
        "license": str(license_info.get("spdx_id") or "") if isinstance(license_info, dict) else "",
        "default_branch": str(item.get("default_branch") or "main"),
        "html_url": str(item.get("html_url") or ""),
        "updated_at": str(item.get("pushed_at") or item.get("updated_at") or ""),
        "owner_avatar": str(owner_info.get("avatar_url") or ""),
    }


def _merge_and_rank_repos(responses: list[dict[str, Any]]) -> dict[str, Any]:
    by_name: dict[str, dict[str, Any]] = {}
    for payload in responses:
        for raw in payload.get("items") or []:
            if not isinstance(raw, dict) or not _is_relevant_repo(raw):
                continue
            entry = _serialize_repo(raw)
            key = entry["full_name"].lower()
            if not key:
                continue
            prev = by_name.get(key)
            if prev is None or entry["stars"] > prev["stars"]:
                by_name[key] = entry
    ranked = sorted(by_name.values(), key=lambda x: (-x["stars"], x["full_name"].lower()))
    repo_stars = {item["full_name"].lower(): item["stars"] for item in ranked}
    for alias, target in _REPO_ALIASES.items():
        if target in repo_stars and alias not in repo_stars:
            repo_stars[alias] = repo_stars[target]
    return {
        "items": ranked,
        "repo_stars": repo_stars,
        "fetched_at": int(time.time()),
    }


async def _fetch_search_page(client: httpx.AsyncClient, query: str) -> dict[str, Any] | None:
    resp = await client.get(
        f"{GITHUB_API}/search/repositories",
        params={"q": query, "sort": "stars", "order": "desc", "per_page": 15},
        headers=_headers(),
    )
    if resp.status_code in (403, 429):
        log.warning("GitHub search rate-limited (%s) on query %r", resp.status_code, query)
        return None
    resp.raise_for_status()
    return resp.json()


async def list_github_skills(query: str = "", force: bool = False) -> dict[str, Any]:
    """Return top-starred AI skill repositories from GitHub, filtered locally when `query` is set."""
    global _catalog_cache, _catalog_expires_at
    now = time.monotonic()
    stale_flag = False
    if force or _catalog_cache is None or now >= _catalog_expires_at:
        async with _catalog_lock:
            now = time.monotonic()
            if force or _catalog_cache is None or now >= _catalog_expires_at:
                try:
                    async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
                        pages = await asyncio.gather(
                            *[_fetch_search_page(client, q) for q in _SEARCH_QUERIES],
                            return_exceptions=True,
                        )
                    good_pages = [p for p in pages if isinstance(p, dict)]
                    if not good_pages:
                        raise RuntimeError("GitHub search returned no usable responses")
                    merged = _merge_and_rank_repos(good_pages)
                    if not merged["items"] and _catalog_cache is not None:
                        stale_flag = True
                    else:
                        _catalog_cache = merged
                        _catalog_expires_at = time.monotonic() + CACHE_TTL_S
                except Exception as exc:
                    log.warning("GitHub catalog fetch failed: %s", exc)
                    if _catalog_cache is None:
                        raise RuntimeError("Не удалось загрузить каталог GitHub. Попробуйте чуть позже.") from exc
                    stale_flag = True

    data = _catalog_cache or {"items": [], "repo_stars": {}, "fetched_at": int(time.time())}
    needle = (query or "").strip().lower()
    items = data["items"]
    if needle:
        items = [
            it
            for it in items
            if needle in f"{it['full_name']} {it['description']} {' '.join(it['topics'])}".lower()
        ]
    return {
        "items": items,
        "repo_stars": data["repo_stars"],
        "fetched_at": data["fetched_at"],
        "stale": stale_flag,
    }


def _skill_title_from_path(path: str, repo_name: str) -> str:
    pure = PurePosixPath(path)
    raw = repo_name if pure.name.upper() in {"SKILL.MD", "CLAUDE.MD"} and len(pure.parts) == 1 else (
        pure.parent.name if pure.name.upper() == "SKILL.MD" and pure.parent.name else pure.stem
    )
    return raw.replace("-", " ").replace("_", " ").strip() or repo_name


def _extract_tree_skills(tree: list[dict[str, Any]], owner: str, repo_name: str, branch: str) -> list[dict[str, Any]]:
    primary: list[tuple[int, str]] = []
    for node in tree:
        if node.get("type") != "blob":
            continue
        path = str(node.get("path") or "")
        if not path.lower().endswith(".md") or _EXCLUDED_RE.search(path):
            continue
        pure = PurePosixPath(path)
        name_upper = pure.name.upper()
        if name_upper == "SKILL.MD":
            rank = 0 if len(pure.parts) <= 3 else 1
        elif name_upper == "CLAUDE.MD" and len(pure.parts) == 1:
            rank = 2
        elif "skills" in [p.lower() for p in pure.parts[:-1]]:
            rank = 3
        else:
            continue
        primary.append((rank, path))

    primary.sort(key=lambda item: (item[0], item[1].lower()))
    encoded_branch = quote(branch, safe="/")
    items: list[dict[str, Any]] = []
    for _, path in primary[:MAX_REPO_ITEMS]:
        encoded_path = quote(path, safe="/")
        items.append(
            {
                "path": path,
                "slug": _coerce_slug("", owner, repo_name, path),
                "title": _skill_title_from_path(path, repo_name),
                "raw_url": f"{GITHUB_RAW}/{owner}/{repo_name}/{encoded_branch}/{encoded_path}",
                "html_url": f"https://github.com/{owner}/{repo_name}/blob/{encoded_branch}/{encoded_path}",
            }
        )
    return items


async def _probe_raw_root_skills(
    client: httpx.AsyncClient, owner: str, repo_name: str, branch: str
) -> list[dict[str, Any]]:
    """Fallback when GitHub API tree lookup is rate-limited: probe root SKILL.md / CLAUDE.md via raw."""
    found: list[dict[str, Any]] = []
    encoded_branch = quote(branch, safe="/")
    for candidate in ("SKILL.md", "CLAUDE.md"):
        raw_url = f"{GITHUB_RAW}/{owner}/{repo_name}/{encoded_branch}/{candidate}"
        resp = await client.head(raw_url, headers={"User-Agent": "BitThink-Skills/1.0"})
        if resp.status_code == 200:
            found.append(
                {
                    "path": candidate,
                    "slug": _coerce_slug("", owner, repo_name, candidate),
                    "title": _skill_title_from_path(candidate, repo_name),
                    "raw_url": raw_url,
                    "html_url": f"https://github.com/{owner}/{repo_name}/blob/{encoded_branch}/{candidate}",
                }
            )
    return found


async def list_repo_skills(owner: str, repo_name: str, branch: str | None = None) -> dict[str, Any]:
    """Discover SKILL.md and CLAUDE.md skill definitions inside a GitHub repository."""
    owner, repo_name, clean_branch = validate_repo_ref(owner, repo_name, branch)
    key = f"{owner}/{repo_name}".lower()
    cached = _repo_items_cache.get(key)
    if cached and time.monotonic() < cached[0]:
        return cached[1]

    async with _repo_items_lock:
        cached = _repo_items_cache.get(key)
        if cached and time.monotonic() < cached[0]:
            return cached[1]

        if not clean_branch and _catalog_cache:
            match = next((it for it in _catalog_cache["items"] if it["full_name"].lower() == key), None)
            if match:
                clean_branch = match["default_branch"]

        try:
            async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
                if not clean_branch:
                    meta_resp = await client.get(f"{GITHUB_API}/repos/{owner}/{repo_name}", headers=_headers())
                    if meta_resp.status_code == 404:
                        raise LookupError("Репозиторий не найден на GitHub.")
                    if meta_resp.status_code in (403, 429):
                        clean_branch = "main"
                    else:
                        meta_resp.raise_for_status()
                        clean_branch = str(meta_resp.json().get("default_branch") or "main")

                encoded_branch = quote(clean_branch, safe="/")
                tree_resp = await client.get(
                    f"{GITHUB_API}/repos/{owner}/{repo_name}/git/trees/{encoded_branch}",
                    params={"recursive": "1"},
                    headers=_headers(),
                )
                if tree_resp.status_code == 404:
                    raise LookupError("Ветка или файлы репозитория не найдены.")
                if tree_resp.status_code in (403, 429):
                    items = await _probe_raw_root_skills(client, owner, repo_name, clean_branch)
                else:
                    tree_resp.raise_for_status()
                    tree = tree_resp.json().get("tree") or []
                    items = _extract_tree_skills(tree, owner, repo_name, clean_branch)
        except (ValueError, LookupError):
            raise
        except Exception as exc:
            log.warning("Failed to list GitHub repo skills for %s/%s: %s", owner, repo_name, exc)
            raise RuntimeError("Не удалось получить список навыков из репозитория GitHub.") from exc

        result = {
            "repo": f"{owner}/{repo_name}",
            "default_branch": clean_branch,
            "items": items,
        }
        _repo_items_cache[key] = (time.monotonic() + CACHE_TTL_S, result)
        return result


def _coerce_slug(raw_name: str, owner: str, repo_name: str, path: str) -> str:
    pure = PurePosixPath(path)
    candidate = (raw_name or "").strip()
    if not candidate:
        if pure.name.upper() in {"SKILL.MD", "CLAUDE.MD"} and len(pure.parts) > 1:
            candidate = pure.parent.name
        elif pure.name.upper() not in {"SKILL.MD", "CLAUDE.MD"}:
            candidate = pure.stem
        else:
            candidate = repo_name

    slug = re.sub(r"[^a-z0-9_]+", "_", normalize_name(candidate))
    slug = re.sub(r"_+", "_", slug).strip("_")
    if not slug or not slug[0].isalpha():
        fallback = re.sub(r"[^a-z0-9_]+", "_", normalize_name(repo_name)).strip("_")
        slug = f"gh_{slug or fallback or 'skill'}"
    if len(slug) < 2:
        slug = f"gh_{slug}"
    if slug in reserved_names():
        slug = f"gh_{slug}"
    return slug[:32].rstrip("_") or "gh_skill"


def _first_paragraph(body: str) -> str:
    for block in re.split(r"\n\s*\n", body):
        line = " ".join(
            part.strip()
            for part in block.splitlines()
            if part.strip() and not part.lstrip().startswith(("#", "```", "---", ">"))
        )
        if len(line) >= 12:
            return line
    return ""


def parse_github_markdown(
    text: str,
    owner: str,
    repo_name: str,
    path: str,
    fallback_description: str = "",
) -> dict[str, str]:
    """Parse a raw SKILL.md / CLAUDE.md document into a validated BitThink skill payload."""
    clean_text = (text or "").lstrip("\ufeff").strip()
    meta: dict[str, Any] = {}
    body = clean_text
    match = _FRONTMATTER_RE.match(clean_text)
    if match:
        try:
            loaded = yaml.safe_load(match.group(1))
            if isinstance(loaded, dict):
                meta = loaded
                body = match.group(2).strip()
        except yaml.YAMLError:
            meta = {}

    slug = _coerce_slug(str(meta.get("name") or ""), owner, repo_name, path)
    heading_match = _HEADING_RE.search(body)
    title = str(meta.get("title") or "").strip() or (heading_match.group(1).strip() if heading_match else "") or _skill_title_from_path(path, repo_name)
    title = title[:MAX_TITLE]

    raw_desc = (
        str(meta.get("description") or "").strip()
        or (fallback_description or "").strip()
        or _first_paragraph(body)
        or f"Навык из {owner}/{repo_name}"
    )
    desc = " ".join(raw_desc.split())[:MAX_DESC]

    raw_triggers = meta.get("triggers")
    if isinstance(raw_triggers, list):
        triggers = ", ".join(str(x).strip() for x in raw_triggers if str(x).strip())
    else:
        triggers = str(raw_triggers or "").strip()

    source_note = f"\n\nИсточник: https://github.com/{owner}/{repo_name}/blob/HEAD/{path}"
    body_text = body.strip()
    if len(body_text) < 12:
        raise ValueError("В выбранном файле слишком мало инструкций для навыка.")
    if len(body_text) + len(source_note) <= MAX_BODY:
        body_text = body_text + source_note
    else:
        body_text = body_text[:MAX_BODY]

    return validate_payload(
        name=slug,
        title=title,
        description=desc,
        body=body_text,
        triggers=triggers,
    )


async def install_github_skill(
    user_id: str,
    *,
    owner: str,
    repo_name: str,
    path: str,
    branch: str = "main",
    fallback_description: str = "",
) -> dict[str, Any]:
    """Download a Markdown skill file from GitHub and save it to the user's skills."""
    owner, repo_name, clean_branch = validate_repo_ref(owner, repo_name, branch or "main")
    clean_path = validate_markdown_path(path)
    encoded_branch = quote(clean_branch or "main", safe="/")
    encoded_path = quote(clean_path, safe="/")
    raw_url = f"{GITHUB_RAW}/{owner}/{repo_name}/{encoded_branch}/{encoded_path}"

    try:
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
            resp = await client.get(raw_url, headers={"User-Agent": "BitThink-Skills/1.0"})
            if resp.status_code == 404 and (clean_branch or "main") == "main":
                encoded_master = quote("master", safe="/")
                raw_url = f"{GITHUB_RAW}/{owner}/{repo_name}/{encoded_master}/{encoded_path}"
                resp = await client.get(raw_url, headers={"User-Agent": "BitThink-Skills/1.0"})
            if resp.status_code == 404:
                raise LookupError("Файл навыка не найден на GitHub.")
            resp.raise_for_status()
            if len(resp.content) > MAX_RAW_BYTES:
                raise ValueError("Файл навыка на GitHub слишком большой (больше 256 КБ).")
            text = resp.content.decode("utf-8-sig")
    except (ValueError, LookupError):
        raise
    except UnicodeDecodeError as exc:
        raise ValueError("Файл навыка на GitHub должен быть в кодировке UTF-8.") from exc
    except Exception as exc:
        log.warning("Failed to download GitHub skill %s: %s", raw_url, exc)
        raise RuntimeError("Не удалось скачать файл навыка с GitHub.") from exc

    payload = parse_github_markdown(
        text,
        owner=owner,
        repo_name=repo_name,
        path=clean_path,
        fallback_description=fallback_description,
    )

    existing = await repo.list_user_skills(user_id)
    if any(item.get("name") == payload["name"] for item in existing):
        raise ValueError(f"Навык «{payload['name']}» уже есть. Проверьте раздел «Мои навыки».")
    if len(existing) >= MAX_SKILLS:
        raise ValueError("Достигнут лимит личных навыков.")

    row = await repo.save_user_skill(
        user_id,
        name=payload["name"],
        title=payload["title"],
        description=payload["description"],
        body=payload["body"],
        triggers=payload["triggers"],
    )
    if row is None:
        raise RuntimeError("Не удалось сохранить навык.")
    return row
