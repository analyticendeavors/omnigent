"""Post a scheduled orchestrator check-in straight into the session it names.

The check-in prompt (written by the ``schedule_checkin`` tool) tells a fresh
session to relay one message to an orchestrator session. When that prompt names
a live session (or the lead that took it over), the fire posts the message itself, as the
owner's next user turn, and creates no session. A row that names a gone session, or none,
is paused; a failed post is retried at the next fire. Only a prompt that is not a check-in
runs the ordinary fresh-session fire. Before posting, the AE wake gate may answer that nothing
changed; the fire then ends as handled with no post.
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

import httpx

from omnigent.entities import ScheduledTask

_logger = logging.getLogger(__name__)

CHECKIN_TEXT = "Check-in: run your check-in now."
_MINT_TTL_S = 300
_POST_TIMEOUT_S = 30.0
_CLAUSE_MARK = "Hand it to the orchestrator session"
# The managed hand-off clause, anchored at the end of the prompt: a Focus note cannot supply it.
_PROMPT = re.compile(
    r"^Scheduled orchestrator check-in\.(?: Focus: (?P<note>.*?))?"
    r" Hand it to the orchestrator session (?:the person|\w+) talks to: call post_message once"
    r" with session_id (?P<session_id>\S+) and the text \"[^\"]*\""
    r" Then stop\. Only if that call fails, run the check-in yourself as your instructions"
    r" describe\.$",
    re.DOTALL,
)

# ``(owner user id, session id, text)``; raises when the post is not accepted.
PostSessionMessage = Callable[[str | None, str, str], Awaitable[None]]


def parse_checkin(prompt: str) -> tuple[str, str] | None:
    """The target session id and the message to post, or None for any other prompt."""
    match = _PROMPT.match(prompt)
    if match is None or prompt.count(_CLAUSE_MARK) != 1:
        return None
    text = CHECKIN_TEXT
    if match["note"]:
        text = f"{text} Focus: {match['note']}"
    return match["session_id"], text


def build_session_poster(app: Any, auth_provider: Any | None) -> PostSessionMessage:
    """A poster that sends a user message through the server's own events route.

    Going through the route keeps every rule a typed message has: access check,
    policies, and queueing behind a turn that is still running. The returned poster also
    carries ``wake``: whether the session needs this check-in at all.
    """

    def _client(user_id: str | None) -> httpx.AsyncClient:
        headers: dict[str, str] = {}
        if auth_provider is not None and user_id:
            token = auth_provider.mint_runner_token(user_id, _MINT_TTL_S)
            if token:
                headers["Authorization"] = f"Bearer {token}"
        return httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://checkin.internal",
            headers=headers,
            timeout=_POST_TIMEOUT_S,
        )

    async def post(user_id: str | None, session_id: str, text: str) -> None:
        event = {
            "type": "message",
            "data": {"role": "user", "content": [{"type": "input_text", "text": text}]},
        }
        async with _client(user_id) as client:
            response = await client.post(f"/v1/sessions/{session_id}/events", json=event)
        response.raise_for_status()

    async def wake(user_id: str | None, session_id: str) -> bool:
        """Ask ``GET /v1/ae/fleet-state/gate``; only a clean ``{"wake": false}`` says no.

        Any error, a non-200 answer or a route that is not there (an install without the AE
        policies) means yes: a check-in is never lost to a broken gate.
        """
        try:
            async with _client(user_id) as client:
                response = await client.get(
                    "/v1/ae/fleet-state/gate", params={"session_id": session_id}
                )
            return not (response.status_code == 200 and response.json().get("wake") is False)
        except Exception:  # noqa: BLE001 - fail open: a broken gate posts the check-in
            _logger.warning("check-in wake gate failed for %s; posting", session_id, exc_info=True)
            return True

    post.wake = wake  # type: ignore[attr-defined]
    return post


_HANDOFF_LABEL = "ae.handoff_to"
_HANDOFF_HOPS = 5
_CHECKIN_SHAPED = re.compile(r"^Scheduled orchestrator check-in\.")


@dataclass(frozen=True)
class RelayResult:
    """What a check-in fire did: ``posted``, ``skip`` (row paused or retried) or ``fresh``."""

    kind: str
    detail: str | None = None


POSTED = RelayResult("posted")
FRESH = RelayResult("fresh")


def _skip(detail: str) -> RelayResult:
    return RelayResult("skip", detail)


async def _live_target(deps: Any, session_id: str) -> tuple[str, Any | None]:
    """The session a check-in for *session_id* goes to, following ``ae.handoff_to``.

    :returns: The last session reached and its conversation, or ``None`` when it is missing
        or archived.
    """
    seen = {session_id}
    current = session_id
    for _ in range(_HANDOFF_HOPS):
        conv = await asyncio.to_thread(deps.conversation_store.get_conversation, current)
        if conv is None:
            return current, None
        held = getattr(conv, "labels", None)
        nxt = str(held.get(_HANDOFF_LABEL) or "").strip() if isinstance(held, dict) else ""
        if not nxt or nxt in seen:
            return current, None if getattr(conv, "archived", False) else conv
        seen.add(nxt)
        current = nxt
    return current, None


async def _pause(deps: Any, task: ScheduledTask) -> None:
    """Pause the row; a store failure is logged and the fire still ends as a skip."""
    try:
        await asyncio.to_thread(deps.scheduled_task_store.update, task.id, state="paused")
    except Exception:  # noqa: BLE001 - the skip is recorded either way; the next fire retries
        _logger.warning("check-in %s: could not pause the row", task.id, exc_info=True)


async def relay_checkin(deps: Any, task: ScheduledTask) -> RelayResult:
    """Post the check-in into its named session; never start a fresh session for it.

    :returns: ``posted`` when the message was accepted. ``skip`` when the row names a session
        that is missing or archived with no live hand-off (the row is paused), when it is a
        check-in that names no session (an older row; paused), or when the post failed (the
        next fire retries). ``fresh`` for any prompt that is not a check-in, or when no poster
        is wired.
    """
    poster: PostSessionMessage | None = getattr(deps, "post_session_message", None)
    if poster is None:
        return FRESH
    parsed = parse_checkin(task.prompt)
    if parsed is None:
        if _CHECKIN_SHAPED.match(task.prompt):
            await _pause(deps, task)
            if task.prompt.count(_CLAUSE_MARK) > 1:
                _logger.warning(
                    "check-in %s holds more than one hand-off clause; nothing posted, row paused",
                    task.id,
                )
                return _skip("check-in holds more than one hand-off clause; row paused")
            _logger.warning("check-in %s names no session; row paused", task.id)
            return _skip("check-in names no session; row paused")
        return FRESH
    session_id, text = parsed
    try:
        target, conv = await _live_target(deps, session_id)
        if conv is None:
            await _pause(deps, task)
            _logger.info(
                "check-in %s: session %s is missing or archived; row paused", task.id, target
            )
            return _skip(f"session {target} is missing or archived; row paused")
        gate = getattr(poster, "wake", None)
        if gate is not None and not await gate(task.user_id, target):
            return POSTED  # nothing changed: no post and no model turn; the fire is handled
        await poster(task.user_id, target, text)
    except Exception:  # noqa: BLE001 - a failed post is retried at the next fire, never fresh
        _logger.warning(
            "check-in %s: could not post to session %s; will retry at the next fire",
            task.id,
            session_id,
            exc_info=True,
        )
        return _skip(f"could not post to session {session_id}; the next fire retries")
    return POSTED
