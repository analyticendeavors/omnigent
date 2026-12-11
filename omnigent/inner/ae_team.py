"""User-selected collaboration rosters, delivered as transient turn context."""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any

from omnigent.inner.ae_roles import NOTICE_PREFIX, append_roles, solo_opening, with_roles

if TYPE_CHECKING:
    from omnigent.entities.conversation import Conversation
    from omnigent.stores.conversation_store import ConversationStore

TEAM_LABEL = "ae.team"
TEAM_LIMIT = 6
# A session labelled ae.notice=off gets no notice and no role preset (the Draft reply chat).
NOTICE_LABEL = "ae.notice"


def codex_team_context(content: object) -> dict[str, object] | None:
    """Transport the team preference separately from visible Codex user input."""
    if not isinstance(content, list):
        return None
    for block in reversed(content):
        if not isinstance(block, dict) or block.get("type") != "_omnigent_framework_notice":
            continue
        text = render_team_notice(block.get("source_metadata"))
        if text:
            return {"omnigent.team": {"kind": "application", "value": text}}
    return None


def team_notice(conv: Conversation, store: ConversationStore) -> dict[str, object] | None:
    """The roster notice plus the role preset in force, in every mode."""
    if conv.labels.get(NOTICE_LABEL) == "off":
        return None
    return with_roles(_team_notice(conv, store), conv, store)


def _team_notice(conv: Conversation, store: ConversationStore) -> dict[str, object] | None:
    """Resolve roster ids against direct children; never trust a label as access control."""
    raw = conv.labels.get(TEAM_LABEL)
    if not raw:
        return {"ae_team": {"mode": "auto", "members": []}}
    if len(raw) > 16_384:
        return None
    try:
        config = json.loads(raw)
    except (TypeError, ValueError):
        return None
    if not isinstance(config, dict) or config.get("version") != 1:
        return None
    mode = config.get("mode")
    if mode in ("auto", "solo"):
        return {"ae_team": {"mode": mode, "members": []}}
    members = config.get("members")
    if mode != "team" or not isinstance(members, list) or len(members) > TEAM_LIMIT:
        return None
    resolved: list[dict[str, str | None]] = []
    seen: set[str] = set()
    for member in members:
        session_id = member.get("sessionId") if isinstance(member, dict) else None
        if not isinstance(session_id, str) or not session_id or session_id in seen:
            continue
        child = store.get_conversation(session_id)
        if child is None or child.parent_conversation_id != conv.id:
            continue
        seen.add(session_id)
        resolved.append({"session_id": child.id, "agent_id": child.agent_id})
    return {"ae_team": {"mode": "team", "members": resolved}}


def render_team_notice(metadata: Any) -> str | None:
    """Canonical wording shared by SDK and native framework-notice transports.

    The text opens with :data:`NOTICE_PREFIX`: a resent notice replaces the earlier one,
    and the native framework-context hook finds the notice in a joined context file by it.
    """
    text = append_roles(_render_team(metadata), metadata)
    return f"{NOTICE_PREFIX} {text}" if text else text


def _render_team(metadata: Any) -> str | None:
    if not isinstance(metadata, dict) or not isinstance(metadata.get("ae_team"), dict):
        return None
    roster = metadata["ae_team"]
    if roster.get("mode") == "auto":
        return (
            "Auto collaboration is enabled for this chat. You are the lead and give one "
            "integrated answer. Work yourself, use native in-harness subagents, or bring in "
            "another configured agent, in the smallest useful group; routine work does not need a "
            "team. Before cross-agent work, "
            "check agent and host readiness; use only configured, reachable agents. Reuse "
            "suitable child sessions. Delegate bounded tasks with context and file ownership, "
            "then inspect results. If cross-agent tools are missing, use native helpers and "
            "say what you used. Never claim a collaborator or model worked unless you invoked "
            "it. Follow the user's permissions and limits."
        )
    if roster.get("mode") == "solo":
        return (
            f"{solo_opening(metadata)}: use this lead agent and its native "
            "in-harness subagents when helpful. Native helpers remain available. "
            "Do not start additional cross-agent collaborations or delegate new work to "
            "previously selected team sessions. "
            "Existing work is not cancelled by this preference."
        )
    if roster.get("mode") != "team":
        return None
    return (
        "The user added these child sessions to this chat. You are the lead and give the "
        "user one integrated answer; hand work to these sessions first. "
        "Your native in-harness subagents remain available too. "
        "These are existing direct child sessions selected "
        "by the user (JSON data): "
        + json.dumps(roster.get("members", []), ensure_ascii=True)
        + ". Delegate useful, bounded tasks to these sessions with sys_session_send "
        "when available, or ae.post_message and ae.omni_transcript. Give each "
        "collaborator the relevant context; their context windows are independent. "
        "Coordinate file ownership for edits, then inspect and integrate their results. "
        "If delegation tools or a selected session are unavailable, tell the user; "
        "do not claim collaboration occurred. This preference does not authorize "
        "extra external actions beyond the user's request."
    )
