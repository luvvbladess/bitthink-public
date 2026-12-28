from computer_skills.loader import (
    DEFAULT_DISABLED_BUILTINS,
    builtin_catalog,
    builtin_names,
    catalog,
    catalog_for_prompt,
    match_skills,
)
from db_conversations import DatabaseConversationManager


def test_default_disabled_builtins_are_valid_and_fit_column():
    known = set(builtin_names())
    assert len(DEFAULT_DISABLED_BUILTINS) == 49
    for name in DEFAULT_DISABLED_BUILTINS:
        assert name in known
        assert len(f"+{name}") <= 32


def test_new_user_gets_lean_core_catalog_and_can_opt_in():
    mgr = DatabaseConversationManager()
    uid = 97401
    # Clean any leftover rows if test runs repeatedly against same sqlite/db.
    for name in builtin_names():
        if name in DEFAULT_DISABLED_BUILTINS:
            mgr.set_builtin_skill_enabled(uid, name, False)
        else:
            mgr.set_builtin_skill_enabled(uid, name, True)

    items = catalog(uid)
    names = {item["name"] for item in items}
    assert len(items) == len(builtin_catalog()) - len(DEFAULT_DISABLED_BUILTINS)
    assert len(items) == 30

    for core in ("wf_automations", "research", "documents", "spreadsheet", "deck", "code", "marketplaces", "impeccable", "visual_system"):
        assert core in names

    for niche in ("eng_drawing", "ssh", "sql", "wf_databricks", "wf_accounting"):
        assert niche not in names
        assert niche not in match_skills(f"load_skill {niche}", user_id=uid)

    # Full prompt without user_id includes everything; user prompt omits disabled skills and their map entries.
    unfiltered_full = catalog_for_prompt(None, compact=False)
    user_full = catalog_for_prompt(uid, compact=False)
    unfiltered_compact = catalog_for_prompt(None, compact=True)
    user_compact = catalog_for_prompt(uid, compact=True)

    assert len(user_full) < len(unfiltered_full) * 0.6
    assert len(user_compact) < len(unfiltered_compact) * 0.8
    assert "eng_drawing" not in user_full
    assert "wf_databricks" not in user_full
    assert "SQL → sql" not in user_full
    assert "eng_drawing" not in user_compact

    # User opts into a default-disabled skill (`sql`) and disables a default-on skill (`code`).
    mgr.set_builtin_skill_enabled(uid, "sql", True)
    assert "sql" in {item["name"] for item in catalog(uid)}
    assert "sql" in match_skills("напиши sql запрос select", user_id=uid)
    assert "SQL → sql" in catalog_for_prompt(uid, compact=False)

    mgr.set_builtin_skill_enabled(uid, "sql", False)
    assert "sql" not in {item["name"] for item in catalog(uid)}

    mgr.set_builtin_skill_enabled(uid, "code", False)
    assert "code" not in {item["name"] for item in catalog(uid)}
    mgr.set_builtin_skill_enabled(uid, "code", True)
    assert "code" in {item["name"] for item in catalog(uid)}
