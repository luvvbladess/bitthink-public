import asyncio
from unittest.mock import AsyncMock, patch

import pytest

from app.services import github_skills


def test_merge_and_rank_repos_deduplicates_filters_and_sorts_by_stars():
    responses = [
        {
            "items": [
                {
                    "full_name": "org/low-stars-skill",
                    "name": "low-stars-skill",
                    "owner": {"login": "org", "avatar_url": ""},
                    "description": "Helpful claude skill",
                    "stargazers_count": 120,
                    "forks_count": 5,
                    "topics": ["claude-skills"],
                    "default_branch": "main",
                    "html_url": "https://github.com/org/low-stars-skill",
                },
                {
                    "full_name": "affaan-m/ECC",
                    "name": "ECC",
                    "owner": {"login": "affaan-m", "avatar_url": ""},
                    "description": "Agent harness skills and workflows",
                    "stargazers_count": 324316,
                    "forks_count": 1000,
                    "topics": ["agent-skills"],
                    "default_branch": "main",
                    "html_url": "https://github.com/affaan-m/ECC",
                },
                {
                    "full_name": "random/archived-skill",
                    "name": "archived-skill",
                    "owner": {"login": "random"},
                    "description": "Old skill",
                    "stargazers_count": 999999,
                    "archived": True,
                },
                {
                    "full_name": "sindresorhus/awesome",
                    "name": "awesome",
                    "owner": {"login": "sindresorhus"},
                    "description": "Awesome lists about all kinds of interesting topics",
                    "stargazers_count": 400000,
                    "topics": ["lists"],
                },
            ]
        },
        {
            "items": [
                {
                    "full_name": "anthropics/skills",
                    "name": "skills",
                    "owner": {"login": "anthropics", "avatar_url": ""},
                    "description": "Public repository for Agent Skills",
                    "stargazers_count": 209041,
                    "forks_count": 900,
                    "topics": ["agent-skills"],
                    "default_branch": "main",
                    "html_url": "https://github.com/anthropics/skills",
                },
                {
                    "full_name": "affaan-m/ECC",
                    "name": "ECC",
                    "owner": {"login": "affaan-m"},
                    "description": "Agent harness skills and workflows",
                    "stargazers_count": 324320,
                    "topics": ["agent-skills"],
                },
            ]
        },
    ]

    ranked = github_skills._merge_and_rank_repos(responses)
    names = [item["full_name"] for item in ranked["items"]]
    assert names == ["affaan-m/ECC", "anthropics/skills", "org/low-stars-skill"]
    assert ranked["items"][0]["stars"] == 324320
    assert ranked["repo_stars"]["affaan-m/everything-claude-code"] == 324320


def test_validate_repo_ref_and_markdown_path():
    assert github_skills.validate_repo_ref("anthropics", "skills", "main") == ("anthropics", "skills", "main")
    assert github_skills.validate_markdown_path("skills/frontend/SKILL.md") == "skills/frontend/SKILL.md"

    with pytest.raises(ValueError):
        github_skills.validate_repo_ref("../evil", "skills")
    with pytest.raises(ValueError):
        github_skills.validate_repo_ref("anthropics", "bad/repo")
    with pytest.raises(ValueError):
        github_skills.validate_repo_ref("anthropics", "skills", "../../main")
    with pytest.raises(ValueError):
        github_skills.validate_markdown_path("../secret.md")
    with pytest.raises(ValueError):
        github_skills.validate_markdown_path("scripts/run.py")


def test_parse_github_markdown_frontmatter_and_plain_claude_md():
    frontmatter_doc = """---
name: Frontend-Slides
title: Слайды в браузере
description: Создаёт интерактивные слайды с навигацией с клавиатуры.
triggers:
  - презентация
  - слайды
---

# Заголовок

Собирай чистый HTML без лишних зависимостей и проверяй отступы на узких экранах.
"""
    parsed = github_skills.parse_github_markdown(
        frontmatter_doc,
        owner="affaan-m",
        repo_name="ECC",
        path="skills/frontend-slides/SKILL.md",
    )
    assert parsed["name"] == "frontend_slides"
    assert parsed["title"] == "Слайды в браузере"
    assert "интерактивные слайды" in parsed["description"]
    assert "презентация" in parsed["triggers"]
    assert "Источник: https://github.com/affaan-m/ECC" in parsed["body"]

    plain_doc = """# Minimal Coding Rules

Always keep changes focused, inspect existing callers before refactoring, and verify with automated checks.
"""
    parsed_plain = github_skills.parse_github_markdown(
        plain_doc,
        owner="multica-ai",
        repo_name="andrej-karpathy-skills",
        path="CLAUDE.md",
        fallback_description="Короткие правила аккуратной разработки",
    )
    assert parsed_plain["name"] == "andrej_karpathy_skills"
    assert parsed_plain["title"] == "Minimal Coding Rules"
    assert "аккуратной разработки" in parsed_plain["description"]


def test_list_github_skills_caches_and_falls_back_to_stale_cache():
    github_skills.clear_cache()
    sample = {
        "items": [
            {
                "full_name": "pbakaus/impeccable",
                "name": "impeccable",
                "owner": {"login": "pbakaus"},
                "description": "Design vocabulary skill for coding agents",
                "stargazers_count": 127727,
                "topics": ["agent-skills"],
                "default_branch": "main",
                "html_url": "https://github.com/pbakaus/impeccable",
            }
        ]
    }

    with patch.object(github_skills, "_fetch_search_page", new=AsyncMock(return_value=sample)) as mock_fetch:
        first = asyncio.run(github_skills.list_github_skills())
        second = asyncio.run(github_skills.list_github_skills(query="impeccable"))
        assert mock_fetch.await_count == len(github_skills._SEARCH_QUERIES)
        assert first["stale"] is False
        assert second["items"][0]["full_name"] == "pbakaus/impeccable"

    # Expire cache and verify stale fallback when upstream fails.
    github_skills._catalog_expires_at = 0.0
    with patch.object(github_skills, "_fetch_search_page", new=AsyncMock(side_effect=RuntimeError("rate limit"))):
        stale_res = asyncio.run(github_skills.list_github_skills())
        assert stale_res["stale"] is True
        assert stale_res["items"][0]["full_name"] == "pbakaus/impeccable"
    github_skills.clear_cache()


def test_parse_github_markdown_allows_docs_and_placeholders_without_secret_false_positives():
    skill_doc = """---
name: design-tokens-guide
title: Design Tokens & Auth Guide
description: Use design tokens, token budget, and avoid hardcoded secrets or password leaks.
---

# Design Tokens Guide

Use semantic design tokens and keep a tight token budget.
Never commit hardcoded secrets or password hashes.
Read credentials from `OPENAI_API_KEY` or `os.getenv("API_KEY")`.
Headers example: `Authorization: Bearer $TOKEN` and `Authorization: Bearer <token>`.
Placeholder examples:
api_key = "your_api_key_here"
api_key = "sk-live-xxxx"
Follow task-list, disk-space, ask-user, and mask-image conventions.
"""
    parsed = github_skills.parse_github_markdown(
        skill_doc,
        owner="pbakaus",
        repo_name="impeccable",
        path="skills/design-tokens/SKILL.md",
    )
    assert parsed["name"] == "design_tokens_guide"
    assert "design tokens" in parsed["body"]


@pytest.mark.parametrize(
    "secret_snippet",
    [
        "api_key=sk-secret-please-no",
        "ghp_" + "A1b2C3d4E5" * 4,
        "AIza" + "SyB1c2D3e4F5g6H7i8J9k0L1m2N3o4P5q6R",
        "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA",
        "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0",
        'password="MyProdPass9876!"',
    ],
)
def test_parse_github_markdown_still_rejects_real_secrets(secret_snippet):
    doc = f"---\nname: bad-skill\ndescription: Test secret detection.\n---\n\n# Bad\n\n{secret_snippet}\n"
    with pytest.raises(ValueError, match="пароли, ключи и токены"):
        github_skills.parse_github_markdown(
            doc,
            owner="org",
            repo_name="repo",
            path="SKILL.md",
        )


def test_install_github_skill_falls_back_from_main_to_master():
    class _FakeResp:
        def __init__(self, status_code: int, content: bytes = b""):
            self.status_code = status_code
            self.content = content

        def raise_for_status(self):
            if self.status_code >= 400:
                raise RuntimeError(f"HTTP {self.status_code}")

    calls: list[str] = []
    skill_bytes = b"---\nname: master-skill\ndescription: Test master fallback.\n---\n\n# Master\n\nKeep code clean and tested."

    class _FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def get(self, url, headers=None):
            calls.append(url)
            if "/main/" in url:
                return _FakeResp(404)
            return _FakeResp(200, skill_bytes)

    async def _run():
        with (
            patch.object(github_skills.httpx, "AsyncClient", return_value=_FakeClient()),
            patch.object(github_skills.repo, "list_user_skills", new=AsyncMock(return_value=[])),
            patch.object(github_skills.repo, "save_user_skill", new=AsyncMock(return_value={"name": "master_skill"})),
        ):
            return await github_skills.install_github_skill(
                "user-1", owner="org", repo_name="legacy", path="SKILL.md", branch="main"
            )

    res = asyncio.run(_run())
    assert res["name"] == "master_skill"
    assert len(calls) == 2 and "/main/" in calls[0] and "/master/" in calls[1]
