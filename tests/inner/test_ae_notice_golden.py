"""Every rule of the team and roles notice survives, in every mode (golden table).

The rule lists are a preserved baseline, not a copy of the current wording. The auto
paragraph's entries are phrases from the notice as it stood before the once-per-session change
(``OLD_AUTO_PARAGRAPH`` below is that text, kept whole); an entry is a tuple of the old phrase
followed by any exact equivalents the new text may use instead. Every other list holds phrases
that are word for word in the old text of its mode. A trim that drops a rule fails here.
"""

from __future__ import annotations

import copy
from typing import Any

import pytest

from omnigent.inner.ae_roles import NOTICE_PREFIX
from omnigent.inner.ae_team import render_team_notice
from tests.inner.test_ae_roles import (
    BALANCED,
    CODEX,
    CURRENT,
    PERSONAS,
    SECURITY,
    SONNET_MEDIUM,
    YOLO,
    _with_reviewers,
)

OLD_AUTO_PARAGRAPH = (
    "Auto collaboration is enabled for this message. You are the lead and give one "
    "integrated answer. Decide whether to work yourself, use your native in-harness "
    "subagents, or bring in another configured agent. Use the smallest useful group; "
    "routine work does not need a team. Before starting cross-agent work, inspect the "
    "available agents and host readiness and use only configured, reachable agents. "
    "Reuse suitable existing child sessions where possible. Delegate bounded tasks "
    "with the relevant context, coordinate file ownership, and inspect the results. "
    "If cross-agent tools are unavailable, use your normal native helpers and say "
    "what you could actually use. Do not claim a collaborator or model worked "
    "unless you invoked it. Follow the user's permissions and limits."
)
# (old phrase, *exact equivalents in the shortened wording). Case-insensitive.
AUTO_RULES: tuple[tuple[str, ...], ...] = (
    (
        "Auto collaboration is enabled for this message",
        "Auto collaboration is enabled for this chat",
    ),
    ("You are the lead and give one integrated answer",),
    (
        "work yourself, use your native in-harness subagents, or bring in another "
        "configured agent",
        "Work yourself, use native in-harness subagents, or bring in another configured agent",
    ),
    ("Use the smallest useful group", "in the smallest useful group"),
    ("routine work does not need a team",),
    (
        "Before starting cross-agent work, inspect the available agents and host readiness and "
        "use only configured, reachable agents",
        "Before cross-agent work, check agent and host readiness; use only configured, "
        "reachable agents",
    ),
    ("Reuse suitable existing child sessions where possible", "Reuse suitable child sessions"),
    (
        "Delegate bounded tasks with the relevant context, coordinate file ownership, and "
        "inspect the results",
        "Delegate bounded tasks with context and file ownership, then inspect results",
    ),
    (
        "If cross-agent tools are unavailable, use your normal native helpers and say what you "
        "could actually use",
        "If cross-agent tools are missing, use native helpers and say what you used",
    ),
    (
        "Do not claim a collaborator or model worked unless you invoked it",
        "Never claim a collaborator or model worked unless you invoked it",
    ),
    ("Follow the user's permissions and limits",),
)
SOLO_RULES = (
    "keeps work in house",
    "use this lead agent and its native in-harness subagents when helpful",
    "Native helpers remain available",
    "Do not start additional cross-agent collaborations",
    "delegate new work to previously selected team sessions",
    "Existing work is not cancelled by this preference",
)
TEAM_RULES = (
    "You are the lead and give the user one integrated answer; hand work to these sessions first",
    "Your native in-harness subagents remain available too",
    "existing direct child sessions selected by the user (JSON data)",
    "sys_session_send",
    "ae.post_message and ae.omni_transcript",
    "Coordinate file ownership for edits, then inspect and integrate their results",
    "tell the user; do not claim collaboration occurred",
    "does not authorize extra external actions",
)
ROLE_RULES = (
    "Roles preset: Balanced.",
    "Name a role for each helper you start",
    "give a native subagent that role's model and effort",
    "take a tier alias (opus, sonnet, haiku, fable) and an effort",
    "name its role in the brief",
    "Pass `role` (and nothing else when the preset sets it) on every create_session.",
    "Start every native subagent's description with its role",
    "call report_review with the reviewers run, findings returned and findings fixed",
    "plus pr (the pull request URL), head_sha (the full 40-character head SHA reviewed)",
    "reviewer_sessions (the ids of the reviewer-role child sessions you started after the "
    "latest push), or merge_pr can never count the review.",
    "- Lead: you, on the session model.",
    "- Planner (design, architecture, unknown root cause): opus, high.",
    "- Reviewer (reviews, verifying a finding, fix checks): sonnet, medium.",
    "- Builder (code once the plan is pinned): sonnet, medium.",
    "- Helper (polling, PR watching, screenshots, mechanical commits): haiku, low.",
    "use set_session_model to raise a stuck helper or step yourself down",
    "up to 1 automatic raise per helper, then asks the user",
    "Step down for mechanical work: on.",
    "A native subagent cannot change model mid-run: stop it and start a new one a tier up",
    "If the first message has a START ON: line",
)
REVIEWER_RULES = (
    "- Reviewers (final review of a build): 1. sonnet, medium (native subagent). 2. Codex agent",
    '3. opus, high (native subagent), "Security"',
    "These reviewers replace the /dual-review offer",
    "run them when the work is done, without asking",
    "Give every reviewer the same diff and brief, run them at once",
    "never show one reviewer's findings to another",
    "A first review always starts fresh: never hand it to an existing session",
    "Then merge into one verdict",
    "Fix checks and verifying one finding: reviewer 1 only.",
    "A reviewer that cannot start: skip it, review with the rest and say so.",
    "Reviewer 3 runs only when the diff is risky as listed; when it is not, skip it, say so in "
    "one line, and merge the rest as usual.",
    "  Security reviewer instructions (copy these word for word into that reviewer's brief):",
    "  > Review security only.",
    "  > Report only issues with a concrete attack path.",
)
LEAD_PICKS_RULES = (
    "Roles preset: lead picks. Pick the preset below that fits this task and say which in one "
    "line",
    "name a role for each helper you start",
    "give a native subagent that role's model and effort",
    "take a tier alias (opus, sonnet, haiku, fable)",
    "name its role in the brief",
    "on every create_session",
    "Start every native subagent's description with its role",
    "call report_review",
    "- Balanced:",
    "- YOLO:",
    "changes: tell after, steps down, 1 raise, any agent or session",
)
HELPER_RULES = (
    "You are a helper session started by a lead session",
    "report back to it",
    "do not start other sessions or bring in other agents",
    "Use your own native subagents only if the task needs them",
)


def _meta(mode: str, **roles: Any) -> dict[str, Any]:
    base = {"preset": BALANCED, "custom": False, "current": CURRENT, **roles}
    members = [{"session_id": "child_1", "agent_id": None}] if mode == "team" else []
    return {"ae_team": {"mode": mode, "members": members}, "ae_roles": base}


def _reviewing_preset() -> dict[str, Any]:
    gemini = copy.deepcopy(SECURITY)
    preset = _with_reviewers(SONNET_MEDIUM, CODEX, gemini)
    assert preset["roles"]["reviewer"]["reviewers"][2] == SECURITY
    return preset


def _full(mode: str, preset: dict[str, Any] | None = None) -> str:
    meta = _meta(mode, preset=preset or BALANCED, personas=PERSONAS)
    return render_team_notice(meta) or ""


def _assert_has(text: str, rule: str | tuple[str, ...], mode: str) -> None:
    """Assert *text* holds the rule's old phrase or one of its listed equivalents."""
    options = (rule,) if isinstance(rule, str) else rule
    lowered = text.lower()
    assert any(option.lower() in lowered for option in options), f"{mode}: lost {options[0]!r}"


def test_the_baseline_phrases_come_from_the_old_text() -> None:
    for rule in AUTO_RULES:
        assert rule[0].lower() in OLD_AUTO_PARAGRAPH.lower(), rule[0]


@pytest.mark.parametrize(
    ("mode", "mode_rules"), [("auto", AUTO_RULES), ("solo", SOLO_RULES), ("team", TEAM_RULES)]
)
def test_every_rule_is_in_the_full_block(mode: str, mode_rules: tuple[str, ...]) -> None:
    text = _full(mode)
    assert text.startswith(NOTICE_PREFIX)
    for rule in (*mode_rules, *ROLE_RULES):
        _assert_has(text, rule, mode)


@pytest.mark.parametrize("mode", ["auto", "solo", "team"])
def test_every_reviewer_rule_is_in_the_full_block(mode: str) -> None:
    text = _full(mode, _reviewing_preset())
    assert "Roles preset: Balanced." in text
    for rule in REVIEWER_RULES:
        _assert_has(text, rule, mode)


def test_lead_picks_keeps_every_rule() -> None:
    meta = {
        "ae_team": {"mode": "auto", "members": []},
        "ae_roles": {
            "lead_picks": True,
            "presets": [BALANCED, YOLO],
            "current": CURRENT,
            "personas": PERSONAS,
        },
    }
    text = render_team_notice(meta) or ""
    assert text.startswith(NOTICE_PREFIX)
    for rule in (*AUTO_RULES, *LEAD_PICKS_RULES):
        _assert_has(text, rule, "lead-picks")


def test_helper_keeps_every_rule() -> None:
    text = render_team_notice({"ae_helper": True}) or ""
    assert text.startswith(NOTICE_PREFIX)
    for rule in HELPER_RULES:
        _assert_has(text, rule, "helper")


def test_the_auto_paragraph_is_short() -> None:
    text = _full("auto").split("\n\nRoles preset")[0]
    assert len(text) < len(OLD_AUTO_PARAGRAPH)
