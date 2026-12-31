"""Post a scheduled orchestrator check-in straight into the session it names.

The check-in prompt (written by the ``schedule_checkin`` tool) tells a fresh
session to relay one message to an orchestrator session. When that prompt names
a live session (or the lead that took it over), the fire posts the message itself, as the
owner's next user turn, and creates no session. When the named session is gone (deleted or
archived with no live hand-off), the row is paused and that one fire runs in a new session.
A check-in that names no session is paused and opens nothing; a failed post is retried at
the next fire. Only a task that is not a check-in (by name and by prompt) runs the ordinary
fresh-session fire. Edits through the API keep a check-in row's owner (:func:`owned_prompt`),
so a hand-written prompt cannot turn it into an ordinary task. Before posting, the AE wake
gate may answer that nothing changed; the fire then ends as handled with no post.
"""

from __future__ import annotations

import asyncio
import logging
import re
import unicodedata
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

import httpx

from omnigent.entities import ScheduledTask
from omnigent.errors import ErrorCode, OmnigentError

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
    owned = _owner_and_note(prompt)
    if owned is None:
        return None
    session_id, note = owned
    return session_id, f"{CHECKIN_TEXT} Focus: {note}" if note else CHECKIN_TEXT


def _owner_and_note(prompt: str) -> tuple[str, str | None] | None:
    """The session a managed check-in prompt names and its Focus note, or None."""
    match = _PROMPT.match(prompt)
    if match is None or prompt.count(_CLAUSE_MARK) != 1:
        return None
    return match["session_id"], match["note"]


# The row name ``schedule_checkin`` writes: the bare prefix, or ``prefix: chat title``.
_CHECKIN_NAME = "AE orchestrator check-in"
# What a hand-written prompt may open with, copied from the managed prompt or the posted text.
_OPENINGS = re.compile(
    r"^(?:\s*(?:Scheduled orchestrator check-in\.|" + re.escape(CHECKIN_TEXT) + r"|Focus:))+"
)
_NOTE_REFUSED = ("session_id", "hand it to")
_CHECKIN_NAMED = re.compile(re.escape(_CHECKIN_NAME.casefold()) + r"(?!\w)")


def is_checkin_name(name: str) -> bool:
    """Whether *name* starts with the check-in prefix, however it is spaced or punctuated.

    The same rule as ``ae_omni_policies.schedules.is_checkin_name``.
    """
    plain = " ".join(unicodedata.normalize("NFKC", name).split()).casefold()
    return _CHECKIN_NAMED.match(plain) is not None


def managed_prompt(session_id: str, note: str | None) -> str:
    """The managed check-in prompt, the same words as ``ae_omni_policies`` writes."""
    note = " ".join((note or "").split())
    focus = f" Focus: {note}" if note else ""
    return (
        f"Scheduled orchestrator check-in.{focus} {_CLAUSE_MARK} the person talks to: call "
        f'post_message once with session_id {session_id} and the text "{CHECKIN_TEXT}" '
        "Then stop. Only if that call fails, run the check-in yourself as your instructions "
        "describe."
    )


def owned_prompt(
    name: str, prompt: str, *, old_name: str | None = None, old_prompt: str | None = None
) -> str:
    """The prompt to store for a task being created or edited.

    A task that is not a check-in keeps *prompt* as given. A check-in keeps its owner: a
    prompt without the hand-off clause becomes the Focus note of the managed prompt for the
    session the row already names.

    :param old_name: The stored name, or None when the task is being created.
    :param old_prompt: The stored prompt, or None when the task is being created.
    :raises OmnigentError: ``invalid_input`` when no owner is known, or the text imitates
        the hand-off clause.
    """
    if not is_checkin_name(name):
        return prompt
    was_checkin = old_name is not None and is_checkin_name(old_name)
    if was_checkin and prompt == old_prompt:
        return prompt  # a pause or rename of a row stored before this rule stays possible
    # Collapsed first: a double space or a line wrap must not hide a refused phrase.
    text = " ".join(prompt.split())
    owned = _owner_and_note(text)
    if owned is not None:
        owner, note = owned[0], owned[1] or ""
    else:
        held = _owner_and_note(old_prompt) if old_prompt is not None else None
        if held is None:
            raise OmnigentError(
                "This check-in names no chat to return to. Set it with the schedule_checkin "
                "tool from the chat that owns it, or give the task another name.",
                code=ErrorCode.INVALID_INPUT,
            )
        owner, note = held[0], _OPENINGS.sub("", text).strip()
    stored = managed_prompt(owner, note)
    kept = _owner_and_note(stored)
    if any(word in note.casefold() for word in _NOTE_REFUSED) or kept is None or kept[0] != owner:
        raise OmnigentError(
            "A check-in's text may not contain 'session_id' or 'Hand it to': the server adds "
            "that line itself. Give only the focus note, or use the schedule_checkin tool.",
            code=ErrorCode.INVALID_INPUT,
        )
    return stored


def _orphan_prompt(session_id: str, note: str | None) -> str:
    """What the one new session is told when the owning session is gone."""
    focus = f" Focus: {note}" if note else ""
    return (
        f"Scheduled orchestrator check-in.{focus} The chat that owned this check-in (session "
        f"{session_id}) is deleted or archived, so it runs here this once and the schedule is "
        "now paused. Do not post to that chat. Run the check-in yourself as your instructions "
        "describe."
    )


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
    # For ``fresh``: the prompt the new session gets instead of the row's own.
    prompt: str | None = None


POSTED = RelayResult("posted")
FRESH = RelayResult("fresh")


def _skip(detail: str) -> RelayResult:
    return RelayResult("skip", detail)


async def _live_target(deps: Any, session_id: str) -> tuple[str | None, Any | None]:
    """The session a check-in for *session_id* goes to, following ``ae.handoff_to``.

    :returns: The last session reached and its conversation, or ``None`` when it is missing
        or archived. ``(None, None)`` when the hop limit ran out, so the end was never read.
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
    return None, None


async def _pause(deps: Any, task: ScheduledTask) -> bool:
    """Pause the row; False unless the store hands back the paused row.

    A row deleted since the fire read it comes back as ``None``. A store error is logged.
    """
    try:
        row = await asyncio.to_thread(deps.scheduled_task_store.update, task.id, state="paused")
    except Exception:  # noqa: BLE001 - the skip is recorded either way; the next fire retries
        _logger.warning("check-in %s: could not pause the row", task.id, exc_info=True)
        return False
    return row is not None and row.state == "paused"


async def relay_checkin(deps: Any, task: ScheduledTask) -> RelayResult:
    """Post the check-in into its named session.

    :returns: ``posted`` when the message was accepted. ``fresh`` with a replacement prompt
        when the named session is missing or archived with no live hand-off (the row is
        paused first, so this happens once). ``skip`` when the check-in names no session
        (the row is paused) or when the post failed (the next fire retries). ``fresh`` for a
        task that is not a check-in, or when no poster is wired.
    """
    poster: PostSessionMessage | None = getattr(deps, "post_session_message", None)
    if poster is None:
        return FRESH
    parsed = parse_checkin(task.prompt)
    if parsed is None:
        if _CHECKIN_SHAPED.match(task.prompt) or is_checkin_name(task.name):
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
        if target is None:
            return _skip("hand-off chain is longer than the hop limit; nothing posted")
        if conv is None:
            if not await _pause(deps, task):
                # An unpaused row would open a new session at every fire.
                return _skip(f"session {target} is missing or archived; row not paused")
            _logger.info(
                "check-in %s: session %s is missing or archived; row paused, running in a new "
                "session",
                task.id,
                target,
            )
            # The id and note come from the row's own prompt: a hand-off label is free text.
            # A launch that fails from here on is not retried, because the row is already
            # paused; the failed run is in the task's run log, and resuming the row retries.
            owned = _owner_and_note(task.prompt)
            note = owned[1] if owned else None
            return RelayResult("fresh", prompt=_orphan_prompt(session_id, note))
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
