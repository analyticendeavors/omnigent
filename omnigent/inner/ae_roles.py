"""Role presets in the lead notice: which model and effort each helper role gets.

Added 2026-10-23 by omnigent-ae for role routing. The user keeps a list of
presets (Settings > Roles, stored by the omnigent-ae package
``ae_omni_policies.role_prefs``); every turn the lead is told which preset is in
force and what model and effort to give the helpers it starts, so the user no
longer restates it in each prompt.

The preset is resolved server-side in :func:`with_roles` (called from
``ae_team.team_notice``) and carried in the framework notice metadata under
``ae_roles``; :func:`render_roles` turns it into a short block that
``ae_team.render_team_notice`` appends in every mode.

Which preset: the ``roles`` field of the ``ae.team`` label when it names one of
the user's presets (``{"preset": id}``, optionally with a session-only
``custom`` roles and rules pair), ``lead-picks`` to let the lead choose, else the
user's default. The user is the session owner, ``local`` when there is none.
When the omnigent-ae package is not installed, the Balanced starter applies.

Helpers (2026-10-23, when the composer's Auto / Solo / Team button folded into
presets): every preset's rules carry ``helpers``, ``any`` or ``own``. The
collaboration mode the lead is told follows from it in :func:`with_roles`:
Solo when the preset keeps work in house (``own``), else Team when the label
lists sessions, else Solo for a label still saved as mode ``solo``, else Auto.
A label saved as Solo before presets had the rule reads as the ``solo`` preset
when the user has one, else the default with ``helpers`` set to ``own``.

Child sessions (2026-10-24): a session started by a lead is a helper, so its
whole notice is :data:`HELPER_NOTICE` (metadata ``{"ae_helper": True}``), never
the lead's Auto or Team text. A fork copies ``ae.orch`` but is a top-level
session the user drives, so it stays a lead.

The lead line names what the session really runs (its own model and effort,
under ``lead_session``), and says so when the preset asks for another model.
Only a Claude lead hears about Claude's Agent tool and tier aliases. A role
fixed to a model id shows the tier alias only when the id is the current one for
that tier (``current``, from the omnigent-ae package), since a bare alias
resolves to the newest version.

Reviewers (2026-10-24): a preset may name up to three reviewers; their lines
come from :mod:`omnigent.inner.ae_reviewers`.
"""

from __future__ import annotations

import json
import logging
from typing import TYPE_CHECKING, Any

from omnigent.inner import ae_reviewers, ae_text
from omnigent.inner.ae_text import OWN

if TYPE_CHECKING:
    from collections.abc import Callable

    from omnigent.entities.conversation import Conversation
    from omnigent.stores.conversation_store import ConversationStore

_logger = logging.getLogger(__name__)

TEAM_LABEL = "ae.team"
ORCH_LABEL = "ae.orch"
LEAD_PICKS = "lead-picks"
LOCAL_USER = "local"
ROLES: tuple[str, ...] = ("lead", "planner", "reviewer", "builder", "helper")
LEAD_PICKS_SHOWN = 8
_LABEL_MAX = 16_384
FORK_SOURCE_LABEL = "omnigent.fork.source_id"
_ONE_M = "[1m]"
_ALIASES = ("fable", "opus", "sonnet", "haiku")

_ROLE_LABELS = {
    "lead": "Lead",
    "planner": "Planner (design, architecture, unknown root cause)",
    "reviewer": "Reviewer (reviews, verifying a finding, fix checks)",
    "builder": "Builder (code once the plan is pinned)",
    "helper": "Helper (polling, PR watching, screenshots, mechanical commits)",
}


def _fixed(model: str, effort: str) -> dict[str, str]:
    return {"mode": "fixed", "model": model, "effort": effort}


# The Balanced starter for servers without the omnigent-ae package, by tier alias
# since no catalog is known here; ae_omni_policies.role_prefs.STARTERS is canonical.
BALANCED: dict[str, Any] = {
    "id": "balanced",
    "title": "Balanced",
    "when_to_use": "Most tasks: design judgment up front, then a pinned plan built "
    "and checked at a lower cost.",
    "roles": {
        "lead": {"mode": "session"},
        "planner": _fixed("opus", "high"),
        "reviewer": _fixed("sonnet", "medium"),
        "builder": _fixed("sonnet", "medium"),
        "helper": _fixed("haiku", "low"),
    },
    "rules": {
        "raise_or_lower": "tell",
        "lead_steps_down": True,
        "auto_raises": 1,
        "helpers": "any",
    },
}
# Opens every rendered team and roles notice (2026-11-20). The native framework-context hook
# sends the whole notice once per session and a one-line marker after it, and tells the
# notice apart from other context by this prefix.
NOTICE_PREFIX = "Replaces any earlier notice."
SOLO = "solo"
HELPER_KEY = "ae_helper"
HELPER_NOTICE = (
    "You are a helper session started by a lead session. Do the task you were given and "
    "report back to it; do not start other sessions or bring in other agents. Use your own "
    "native subagents only if the task needs them."
)


def _role_prefs() -> Any | None:
    """The omnigent-ae preset store module, or ``None`` when it is not installed."""
    try:
        from ae_omni_policies import role_prefs
    except ImportError:
        return None
    return role_prefs


def _load_prefs(user: str) -> tuple[str, list[dict[str, Any]]]:
    """The user's default preset id and presets; Balanced alone when unavailable."""
    module = _role_prefs()
    if module is not None:
        try:
            state = module.store().get(user).model_dump()
            presets = [p for p in state["presets"] if isinstance(p, dict)]
            if presets:
                return str(state["default_preset"]), presets
        except Exception:  # noqa: BLE001 (a broken prefs file must never block a turn)
            _logger.warning("ae roles: could not read %s's presets", user, exc_info=True)
    return BALANCED["id"], [BALANCED]


def _owner(conv: Conversation, store: ConversationStore) -> str:
    """The session owner (the root's when the session has none), else ``local``."""
    getter = getattr(store, "get_session_owner", None)
    if callable(getter):
        for conversation_id in dict.fromkeys((conv.id, conv.root_conversation_id)):
            if not conversation_id:
                continue
            try:
                owner = getter(conversation_id, owner_only=True)
            except Exception:  # noqa: BLE001 (falls back to the local user)
                _logger.warning("ae roles: owner lookup failed for %s", conversation_id)
                continue
            if isinstance(owner, str) and owner:
                return owner
    return LOCAL_USER


def _label(conv: Conversation) -> dict[str, Any] | None:
    """A well-formed ``ae.team`` label, or ``None``."""
    raw = conv.labels.get(TEAM_LABEL) if isinstance(conv.labels, dict) else None
    if not isinstance(raw, str) or not raw or len(raw) > _LABEL_MAX:
        return None
    try:
        config = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(config, dict) or config.get("version") != 1:
        return None
    return config


def _legacy_solo(conv: Conversation) -> bool:
    """True for a label still saved as mode ``solo`` (written before the Helpers rule)."""
    config = _label(conv)
    return config is not None and config.get("mode") == SOLO


def _label_override(conv: Conversation) -> dict[str, Any] | None:
    """The ``roles`` field of a well-formed ``ae.team`` label, or ``None``."""
    config = _label(conv)
    if config is None:
        return None
    roles = config.get("roles")
    if not isinstance(roles, dict) or not isinstance(roles.get("preset"), str):
        return None
    return roles


def _summary(preset: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": preset.get("id"),
        "title": preset.get("title"),
        "roles": preset.get("roles"),
        "rules": preset.get("rules"),
    }


def helpers_of(roles: object) -> str:
    """``own`` when the resolved preset keeps work with the lead's own subagents, else ``any``."""
    preset = roles.get("preset") if isinstance(roles, dict) else None
    rules = preset.get("rules") if isinstance(preset, dict) else None
    return OWN if isinstance(rules, dict) and rules.get("helpers") == OWN else "any"


def _own_helpers(roles: dict[str, Any]) -> dict[str, Any]:
    """*roles* with the resolved preset's Helpers rule set to ``own``."""
    preset = roles.get("preset")
    if not isinstance(preset, dict):
        return roles
    rules = preset.get("rules") if isinstance(preset.get("rules"), dict) else {}
    return {**roles, "preset": {**preset, "rules": {**rules, "helpers": OWN}}}


def resolve_roles(conv: Conversation, store: ConversationStore) -> dict[str, Any]:
    """The preset in force for *conv*'s next turn, as notice metadata.

    A label still saved as mode ``solo`` keeps work in house: with no ``roles``
    field it reads as the ``solo`` preset (the default when the user has none),
    and the resolved preset's Helpers rule reads as ``own`` either way.

    :returns: ``{"preset": {...}, "custom": bool}``, or ``{"lead_picks": True,
        "presets": [...], "more": n}`` when the session lets the lead choose; either
        with ``current`` (the current catalog id per tier alias).
    """
    roles = _resolve_roles(conv, store)
    roles = _own_helpers(roles) if _legacy_solo(conv) else roles
    roles = ae_reviewers.resolve_agents(roles, _agent_lookup(store))
    roles = ae_reviewers.attach_personas(roles, ae_reviewers.persona_lookup(_owner(conv, store)))
    return {**roles, "current": _current_ids()}


def _resolve_roles(conv: Conversation, store: ConversationStore) -> dict[str, Any]:
    default_id, presets = _load_prefs(_owner(conv, store))
    by_id = {p.get("id"): p for p in presets}
    override = _label_override(conv)
    chosen_id = override["preset"] if override else None
    if chosen_id is None and _legacy_solo(conv) and SOLO in by_id:
        chosen_id = SOLO
    if chosen_id == LEAD_PICKS:
        shown = presets[:LEAD_PICKS_SHOWN]
        picks: dict[str, Any] = {
            "lead_picks": True,
            "presets": [
                {**_summary(p), "when_to_use": str(p.get("when_to_use") or "")[:200]}
                for p in shown
            ],
            "more": len(presets) - len(shown),
        }
        if _advisor_available(_owner(conv, store)):
            picks["advisor"] = True
        return picks
    if chosen_id in by_id:
        preset = _summary(by_id[chosen_id])
        custom = override.get("custom") if override else None
        if custom is not None:
            module = _role_prefs()
            try:
                if module is None:
                    raise ValueError("role presets are not installed")
                checked = module.validate_custom(custom)
            except ValueError:
                checked = None
            if checked is not None:
                return {"preset": {**preset, **checked}, "custom": True}
            # An invalid customization falls back to the default, like an unknown id.
        else:
            return {"preset": preset, "custom": False}
    fallback = by_id.get(default_id) or presets[0]
    return {"preset": _summary(fallback), "custom": False}


def _agent_lookup(store: ConversationStore) -> Callable[[str], str | None]:
    """A function that finds a registered agent's live id by name (``None`` when unknown).

    A built-in agent seeded before the id scheme keeps a random id, so a reviewer slot
    stores the agent's name too. Reads the agent row the way ``list_conversations``
    resolves ``agent_name``; a store without a database answers ``None``.
    """

    def lookup(name: str) -> str | None:
        sql_store: Any = store
        if not callable(getattr(sql_store, "_session", None)):
            return None
        from sqlalchemy import select

        from omnigent.db.db_models import SqlAgent, current_workspace_id
        from omnigent.db.enum_codecs import encode_agent_kind

        with sql_store._session("ae_agent_by_name") as session:
            row = session.execute(
                select(SqlAgent.id).where(
                    SqlAgent.workspace_id == current_workspace_id(),
                    SqlAgent.name == name,
                    SqlAgent.kind == encode_agent_kind("server"),
                )
            ).scalar_one_or_none()
        return str(row) if row else None

    return lookup


def is_family_child(labels: object, parent_session_id: object = None) -> bool:
    """True for a session with a parent or an ``ae.orch`` label holding a session id.

    A fork (``omnigent.fork.source_id``, no parent) copies its source's labels
    but is a top-level session, so it is never a child. ``ae.orch`` of ``"1"``
    marks a standalone handoff chat or an unknown orchestrator, which leads its
    own family. The family view and the child auto-compact window both decide
    with this one rule.

    :param labels: The session's labels, e.g. ``{"ae.orch": "conv_lead"}``; any
        non-dict reads as no labels.
    :param parent_session_id: The session's parent id, or ``None``.
    """
    if parent_session_id:
        return True
    label_map = labels if isinstance(labels, dict) else {}
    if label_map.get(FORK_SOURCE_LABEL):
        return False
    orch = label_map.get(ORCH_LABEL)
    return isinstance(orch, str) and orch.strip() not in ("", "1")


def _is_child(conv: Conversation) -> bool:
    """True when *conv* is a family child (see :func:`is_family_child`)."""
    return is_family_child(conv.labels, getattr(conv, "parent_conversation_id", None))


def with_roles(
    notice: dict[str, object] | None, conv: Conversation, store: ConversationStore
) -> dict[str, object]:
    """*notice* (or a new one) with the resolved roles under ``ae_roles``; never raises.

    A child session is a helper, not a lead: its notice is replaced by the
    helper marker that renders as :data:`HELPER_NOTICE`.
    The ``ae_team`` mode becomes the one the preset and label call for (see
    :func:`effective_mode`).
    """
    if _is_child(conv):
        return {HELPER_KEY: True}
    try:
        roles = resolve_roles(conv, store)
    except Exception:  # noqa: BLE001 (the notice must never break a message)
        _logger.warning("ae roles: could not resolve the preset; using Balanced", exc_info=True)
        roles = {"preset": _summary(BALANCED), "custom": False}
    roles = {**roles, "lead_session": _lead_session(conv)}
    unplaced = _progress_unplaced(store, conv.id)
    if unplaced > 0:
        roles["progress_unplaced"] = unplaced
    git_mode = _git_mode_line(store, conv.id)
    if git_mode:
        roles["git_mode"] = git_mode
    return {**effective_mode(notice, roles), "ae_roles": roles}


def _lead_session(conv: Conversation) -> dict[str, object]:
    """What the session runs (its own model and effort, when set) and whether it is Claude.

    ``claude`` is ``None`` when nothing on the row says which harness runs it.
    """
    model = getattr(conv, "model_override", None)
    effort = getattr(conv, "reasoning_effort", None)
    labels = conv.labels if isinstance(conv.labels, dict) else {}
    hints = [
        hint.lower()
        for hint in (
            getattr(conv, "harness_override", None),
            labels.get("omnigent.wrapper"),
            model,
            getattr(conv, "reported_model", None),
        )
        if isinstance(hint, str) and hint.strip()
    ]
    agent = getattr(conv, "agent_id", None)
    agent = agent.lower() if isinstance(agent, str) else ""
    claude: bool | None = None
    if any(word in hint for hint in hints for word in ("claude", *_ALIASES)):
        claude = True
    elif hints or "codex" in agent:
        claude = False
    elif "claude" in agent:
        claude = True
    return {
        "model": model if isinstance(model, str) else None,
        "effort": effort if isinstance(effort, str) else None,
        "claude": claude,
    }


def _current_ids() -> dict[str, str]:
    """The current catalog id per tier alias, from the omnigent-ae package (else none).

    The package's ``current_ids()`` comes first (2026-12-22): it gives each tier's newest
    served model, so a row moved to Opus 5.6 by Update reads as ``opus`` rather than its full
    id. Its constants (``OPUS`` and the rest) are the fallback.
    """
    module = _role_prefs()
    if module is None:
        return {}
    getter = getattr(module, "current_ids", None)
    if callable(getter):
        try:
            found = getter()
        except Exception:  # noqa: BLE001 (the constants below still answer)
            found = None
        if isinstance(found, dict):
            served = {a: v for a, v in found.items() if a in _ALIASES and isinstance(v, str)}
            if served:
                return served
    current = {alias: getattr(module, alias.upper(), None) for alias in _ALIASES}
    return {alias: value for alias, value in current.items() if isinstance(value, str)}


def effective_mode(notice: dict[str, object] | None, roles: object) -> dict[str, object]:
    """*notice* with its ``ae_team`` mode set from the preset (a copy; never raises).

    Solo when the preset's Helpers rule is ``own`` (its sessions, if any, wait
    unused until another preset is picked); else Team when the label lists
    sessions that still resolve; else Solo for a legacy mode ``solo`` label; else Auto.
    """
    team = notice.get("ae_team") if isinstance(notice, dict) else None
    if not isinstance(team, dict):
        if helpers_of(roles) == OWN:
            # No readable team notice, but the preset keeps work in house.
            return {**(notice or {}), "ae_team": {"mode": SOLO, "members": []}}
        return dict(notice or {})
    mode = team.get("mode")
    if helpers_of(roles) == OWN:
        mode = SOLO
    elif mode == "team" and team.get("members"):
        return dict(notice or {})
    elif mode != SOLO:
        mode = "auto"
    return {**(notice or {}), "ae_team": {"mode": mode, "members": []}}


def solo_opening(metadata: object) -> str:
    """The Solo notice's first clause, naming the preset that keeps work in house."""
    roles = metadata.get("ae_roles") if isinstance(metadata, dict) else None
    preset = roles.get("preset") if isinstance(roles, dict) else None
    title = _text(preset.get("title"), 40) if isinstance(preset, dict) else ""
    if not title:
        return "This session keeps work in house"
    return f'This session\'s preset ("{title}") keeps work in house'


_text = ae_text.text


def _comparable(model: str) -> str:
    """*model* without the 1M context suffix, lower case."""
    model = model.strip().lower()
    return model[: -len(_ONE_M)] if model.endswith(_ONE_M) else model


def _named(model: str, current: object) -> str:
    """The tier alias when *model* is its tier's current id (or the alias), else *model*."""
    plain = _comparable(model)
    if plain in _ALIASES:
        return plain
    ids = current if isinstance(current, dict) else {}
    for alias, value in ids.items():
        target = _comparable(str(value))
        if target and (
            plain == target or (plain.endswith(target) and not plain[-len(target) - 1].isalnum())
        ):
            return str(alias)
    return model


def _with_effort(model: str, effort: str, current: object) -> str:
    named = _named(model, current)
    return f"{named}, {effort}" if effort else named


def _model(setting: object, current: object = None) -> str:
    if not isinstance(setting, dict):
        return "your pick"
    mode = setting.get("mode")
    if mode == "session":
        return "the session model"
    if mode != "fixed":
        return "your pick"
    # The tier alias is what a native subagent takes, but only the current version
    # answers to it; an older version keeps its full id.
    return _with_effort(
        _text(setting.get("model"), 128), _text(setting.get("effort"), 16), current
    )


def _lead_line(lead: object, session: object, current: object) -> str:
    """The lead line: what the session runs, and the preset's model when it differs."""
    session = session if isinstance(session, dict) else {}
    model = _text(session.get("model"), 128)
    effort = _text(session.get("effort"), 16)
    actual = _with_effort(model, effort, current) if model else ""
    lead = lead if isinstance(lead, dict) else {}
    if lead.get("mode") == "fixed":
        asked = _model(lead, current)
        wanted = _comparable(_text(lead.get("model"), 128))
        same_model = bool(model) and _named(_comparable(model), current) == _named(wanted, current)
        same_effort = not effort or effort == _text(lead.get("effort"), 16)
        if not model or (same_model and same_effort):
            return f"- Lead: you, on {asked}."
        return f"- Lead: you, on {actual} (the preset asks for {asked})."
    if lead.get("mode") == "auto":
        now = f" (now {actual})" if actual else ""
        return f"- Lead: you, on the model of your pick{now}."
    if actual:
        return f"- Lead: you, on {actual} (the session model)."
    return "- Lead: you, on the session model."


def _rules_short(rules: object) -> str:
    """The model change rules in a few words, for a lead-picks line."""
    rules = rules if isinstance(rules, dict) else {}
    change = {
        "tell": "tell after",
        "ask": "ask first",
        "off": "no changes",
    }.get(str(rules.get("raise_or_lower")), "ask first")
    raises = rules.get("auto_raises")
    raises = raises if isinstance(raises, int) and not isinstance(raises, bool) else 0
    down = "steps down" if rules.get("lead_steps_down") is True else "no step down"
    helpers = "own subagents only" if rules.get("helpers") == OWN else "any agent or session"
    return f"{change}, {down}, {raises} raise{'' if raises == 1 else 's'}, {helpers}"


_RAISE_TOOL = (
    "Model changes: use set_session_model to raise a stuck helper or step yourself down; "
)
# A native subagent has no live model switch, and a START ON line may not have been applied.
_CHANGE_TAIL = (
    "A native subagent cannot change model mid-run: stop it and start a new one a tier up, "
    "and treat it like a raise under the same rule. If the first message has a START ON: "
    "line this chat is not on yet, switch yourself with set_session_model."
)


def _rules(rules: object) -> str:
    rules = rules if isinstance(rules, dict) else {}
    down = "on" if rules.get("lead_steps_down") is True else "off"
    raises = rules.get("auto_raises")
    raises = raises if isinstance(raises, int) and not isinstance(raises, bool) else 0
    mode = rules.get("raise_or_lower")
    if mode == "off":
        return (
            "Model changes: do not raise a helper or lower yourself; set_session_model refuses. "
            f"Step down for mechanical work: {down}. Automatic raises per child: {raises}."
        )
    if mode == "tell":
        change = (
            f"{_RAISE_TOOL}it applies at once up to {raises} automatic "
            f"raise{'' if raises == 1 else 's'} per helper, then asks the user."
        )
    else:
        change = (
            f"{_RAISE_TOOL}every change asks the user first, "
            "except going back to the model you started on."
        )
    return f"{change} Step down for mechanical work: {down}. {_CHANGE_TAIL}"


_TOOLS = (
    "Native subagents (Claude's Agent tool) take a tier alias (opus, sonnet, haiku, fable) "
    "and an effort. For a separate session, name its role in the brief."
)
_TOOLS_OTHER = (
    "Give a native subagent the role's model and effort where your harness supports it. "
    "For a separate session, name its role in the brief."
)


_SESSION_ROLE = "Pass `role` (and nothing else when the preset sets it) on every create_session."
_SUBAGENT_ROLE = (
    "Start every native subagent's description with its role (`Builder: fix the login test`)."
)


# Feeds the preset run log (the report_review tool is the fork's, packages/ae_omni_policies).
_REPORT_REVIEW = (
    "After the final review, call report_review with the reviewers run, findings returned "
    "and findings fixed, plus pr (the pull request URL), head_sha (the full 40-character head "
    "SHA reviewed) and reviewer_sessions (the ids of the reviewer-role child sessions you "
    "started after the latest push), or merge_pr can never count the review."
)


# Feeds the session progress record (packages/ae_omni_policies/progress.py).
_PROGRESS_RECORD = (
    "For work of three or more steps, keep the progress record with set_progress: one ask "
    "per user request, each checkpoint tied to its helper, child session or pull request. "
    "Update it as steps start and end, and answer status questions from get_progress."
)


def _progress_unplaced(store: ConversationStore, session_id: str) -> int:
    """User messages the lead has not filed in its progress record (0 without a record)."""
    try:
        from ae_omni_policies import progress

        return int(progress.unplaced_count(store, session_id))
    except Exception:  # noqa: BLE001 (a missing or broken record must never block a turn)
        return 0


def _git_mode_line(store: ConversationStore, session_id: str) -> str | None:
    """``Git mode: <words>`` for the lead's notice, or ``None`` without the omnigent-ae store."""
    try:
        from ae_omni_policies import git_mode

        line = git_mode.notice_line(session_id, store)
    except Exception:  # noqa: BLE001 (a missing or broken store must never block a turn)
        return None
    return line if isinstance(line, str) and line.startswith("Git mode: ") else None


# The only lines the claude_native hook strips from the notice hash; anything else adds no line.
_GIT_MODE_LINES = frozenset(
    f"Git mode: {label}" for label in ("Ask me to merge", "Merge when ready", "Through to main")
)


def _git_mode_text(line: object) -> str | None:
    """The per-turn ``- Git mode:`` line; the hook leaves it out of the notice hash."""
    if not isinstance(line, str) or line not in _GIT_MODE_LINES:
        return None
    return f"- {line}."


def _progress_line(count: object) -> str | None:
    """The per-turn reminder line; the hook leaves it out of the notice hash."""
    if not isinstance(count, int) or isinstance(count, bool) or count < 1:
        return None
    if count == 1:
        what, how = "message is", "file it"
    else:
        what, how = "messages are", "file each"
    return (
        f"- Progress: {count} new {what} not placed in the record; {how} as an ask or a "
        "reply with set_progress."
    )


def _advisor_available(owner: str) -> bool:
    """Whether the Decision-1 advisor is on for this owner (server side: the host has no env)."""
    try:
        from ae_omni_policies import decision_advisor

        return bool(decision_advisor.available(owner))
    except Exception:  # noqa: BLE001 (a missing or broken advisor must never block a turn)
        return False


def _advisor_line(roles: dict[str, Any]) -> str | None:
    """The line telling the lead to ask the Decision-1 advisor first, when the flag is set.

    The server decides availability when it builds the roles; this only reads the flag, because
    a terminal-mode host renders the notice with no AE_DECISION_* settings.
    """
    if roles.get("advisor") is not True:
        return None
    return (
        "Step 1, for every task including small ones: before you pick a preset or start work, "
        "call advise_preset with a one-line neutral summary of the task that describes the kind "
        "of work, not its subject (no client, person or product names, no quoted text) and "
        "rough counts. In Claude Code it is a deferred tool: "
        'load it first with ToolSearch query "select:mcp__ae__advise_preset" (Codex has no '
        "ToolSearch; call it directly). If it answers use, take that preset and say "
        '"Decision-1 picked X"; if decide_yourself, or the tool is missing or fails, pick as '
        "below and say so in one line."
    )


def _tools(roles: dict[str, Any]) -> str:
    """The Agent tool sentence for the lead, plus how to name a role on each start."""
    session = roles.get("lead_session")
    base = _TOOLS_OTHER if isinstance(session, dict) and session.get("claude") is False else _TOOLS
    # Native subagents apply under "own" too; create_session does not.
    named = [_SUBAGENT_ROLE] if helpers_of(roles) == OWN else [_SESSION_ROLE, _SUBAGENT_ROLE]
    return " ".join([base, *named, _REPORT_REVIEW, _PROGRESS_RECORD])


def render_roles(roles: object) -> str | None:
    """The lead's roles block for ``ae_roles`` metadata, or ``None``.

    At most 13 lines, counting the ``- Git mode:`` line and the ``- Progress:`` line shown
    while messages are unplaced.
    """
    if not isinstance(roles, dict):
        return None
    current = roles.get("current")
    tools = _tools(roles)
    # Never the block's last line: stripping it must leave the hashed text unchanged.
    progress = _progress_line(roles.get("progress_unplaced"))
    git_mode = _git_mode_text(roles.get("git_mode"))
    progress = "\n".join(line for line in (progress, git_mode) if line) or None
    if roles.get("lead_picks") is True:
        presets = [p for p in roles.get("presets") or [] if isinstance(p, dict)]
        if not presets:
            return None
        lines = []
        advisor = _advisor_line(roles)
        if advisor:
            lines.append(advisor)
        lines.append(
            "Roles preset: lead picks. Pick the preset below that fits this task and say "
            "which in one line, then name a role for each helper you start and give a "
            f"native subagent that role's model and effort. {tools}"
        )
        if progress:
            lines.append(progress)
        for preset in presets[:LEAD_PICKS_SHOWN]:
            setting = preset.get("roles") if isinstance(preset.get("roles"), dict) else {}
            parts = [
                ae_reviewers.reviewers_short(
                    setting.get(role), preset.get("rules"), current, _model, roles.get("personas")
                )
                if role == "reviewer"
                else f"{role} "
                + ae_reviewers.worker_text(
                    role, setting.get(role), preset.get("rules"), current, _model, brief=True
                )
                for role in ROLES
                if role != "lead"
                or not isinstance(setting.get(role), dict)
                or setting[role].get("mode") != "session"
            ]
            when = _text(preset.get("when_to_use"), 200)
            lines.append(
                f"- {_text(preset.get('title'), 40)}: {when + ' ' if when else ''}"
                f"({'; '.join(parts)}; changes: {_rules_short(preset.get('rules'))})."
            )
        more = roles.get("more")
        if isinstance(more, int) and not isinstance(more, bool) and more > 0:
            lines.append(f"({more} more presets are not shown.)")
        if any(
            isinstance(p.get("roles"), dict) and ae_reviewers.explained(p["roles"].get("reviewer"))
            for p in presets[:LEAD_PICKS_SHOWN]
        ):
            lines.append(ae_reviewers.MANY_PICKS)
        lines += ae_reviewers.picks_personas_block(
            presets[:LEAD_PICKS_SHOWN], roles.get("personas")
        )
        return "\n".join(lines)
    preset = roles.get("preset")
    if not isinstance(preset, dict):
        return None
    title = _text(preset.get("title"), 40) or "Balanced"
    if roles.get("custom") is True:
        title += " (customized for this session)"
    setting = preset.get("roles") if isinstance(preset.get("roles"), dict) else {}
    lines = [
        f"Roles preset: {title}. Name a role for each helper you start and give a native "
        f"subagent that role's model and effort. {tools}"
    ]
    lines.append(_lead_line(setting.get("lead"), roles.get("lead_session"), current))
    if progress:
        lines.append(progress)
    for role in ROLES[1:]:
        if role == "reviewer":
            lines += ae_reviewers.reviewer_lines(
                setting.get(role), preset.get("rules"), current, _model, roles.get("personas")
            )
            continue
        shown = (
            _model(setting.get(role), current)
            if role == "lead"
            else ae_reviewers.worker_text(
                role, setting.get(role), preset.get("rules"), current, _model
            )
        )
        lines.append(f"- {_ROLE_LABELS[role]}: {shown}.")
    lines.append(_rules(preset.get("rules")))
    return "\n".join(lines)


def append_roles(text: str | None, metadata: Any) -> str | None:
    """*text* with the roles block from *metadata* appended (either may be missing).

    A child session's metadata carries only the helper marker and reads as
    :data:`HELPER_NOTICE` alone.
    """
    if isinstance(metadata, dict) and metadata.get(HELPER_KEY) is True:
        return HELPER_NOTICE
    block = render_roles(metadata.get("ae_roles")) if isinstance(metadata, dict) else None
    if text and block:
        return f"{text}\n\n{block}"
    return text or block
