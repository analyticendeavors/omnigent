"""Hooks that save a user message on the server instead of holding its request open.

The input gate (:func:`omnigent.server.routes._sessions.orchestration._evaluate_input_policy`)
parks the sender's request while a policy asks. A page that closes ends that request, and the
gate reads the end as a refusal, so the words are gone. An out-of-tree module can register two
async hooks here to keep the message instead:

* ``before`` runs first, for every user message and slash command. It may answer a repeated
  send or add the message to one that already waits, so order is kept.
* ``on_ask`` runs where the gate would open, with the composed ASK result. It may save the
  message, let it through once (:data:`PASS`), or refuse it.

Each returns ``None`` for "go on as before" or a verdict dict: ``held`` (with ``hold_id`` and
``line_id``), ``duplicate``, ``hold_refused`` (with ``reason``), ``deny`` (with ``reason``) or
:data:`PASS`. The registry is process-local and empty until something registers, like
:mod:`omnigent.server.ae_turn_edges`; empty, nothing changes.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING, Any

from omnigent.errors import ErrorCode, OmnigentError
from omnigent.runtime import session_stream

if TYPE_CHECKING:
    from fastapi import Request

    from omnigent.policies.types import PolicyResult
    from omnigent.server.schemas import SessionEventInput

_log = logging.getLogger(__name__)

Verdict = dict[str, Any]
BeforeHook = Callable[["Request", str, "SessionEventInput"], Awaitable[Verdict | None]]
AskHook = Callable[
    ["Request", str, "SessionEventInput", "PolicyResult"], Awaitable[Verdict | None]
]

#: ``on_ask``: apply this ASK's labels and state as an accept would, and forward the message.
PASS: Verdict = {"verdict": "pass"}

_before: BeforeHook | None = None
_on_ask: AskHook | None = None


def register_input_hold(before: BeforeHook, on_ask: AskHook) -> None:
    """Install both hooks, replacing any pair already there."""
    global _before, _on_ask
    _before, _on_ask = before, on_ask


def reset_input_hold() -> None:
    """Remove the hooks (server shutdown, tests)."""
    global _before, _on_ask
    _before = _on_ask = None


async def before(request: Request, session_id: str, body: SessionEventInput) -> Verdict | None:
    """The ``before`` hook's verdict; a hook that fails refuses, so no message overtakes one
    that waits and the sender gets the words back."""
    if _before is None:
        return None
    try:
        return await _before(request, session_id, body)
    except Exception:  # noqa: BLE001 -- the sender must hear about it, not get a policy denial
        _log.exception("input hold: the before hook failed for session=%s", session_id)
        return {
            "verdict": "hold_refused",
            "reason": "The server could not save this message. Try again.",
        }


async def on_ask(
    request: Request, session_id: str, body: SessionEventInput, result: PolicyResult
) -> Verdict | None:
    """The ``on_ask`` hook's verdict; a hook that fails leaves the ordinary approval gate."""
    if _on_ask is None:
        return None
    try:
        return await _on_ask(request, session_id, body, result)
    except Exception:  # noqa: BLE001 -- the ordinary gate still asks
        _log.exception("input hold: the ask hook failed for session=%s", session_id)
        return None


def route_answer(
    verdict: Verdict, session_id: str, live_status: str | None
) -> dict[str, Any] | None:
    """What ``POST /events`` answers for a hold verdict; ``None`` for a denial.

    ``held`` and ``duplicate`` start no turn, so both end the sender's optimistic "working" state:
    the chat's present status goes out on its stream again. Pages alone hear it; nothing
    happened, so the status cache and the turn edges stay as they are.

    :raises OmnigentError: 409 for ``hold_refused``, which makes the client restore the words.
    """
    kind = verdict.get("verdict")
    if kind == "hold_refused":
        raise OmnigentError(str(verdict["reason"]), code=ErrorCode.CONFLICT)
    if kind not in ("held", "duplicate"):
        return None
    from omnigent.server.routes._sessions.common import (
        _session_blocked_on_cache,
        _session_status_cache,
    )
    from omnigent.server.schemas import SessionStatusEvent

    event = SessionStatusEvent(
        type="session.status",
        conversation_id=session_id,
        status=_session_status_cache.get(session_id, live_status) or "idle",
        blocked_on=_session_blocked_on_cache.get(session_id),
    )
    session_stream.publish(session_id, event.model_dump(exclude_none=True))
    if kind == "duplicate":
        return {"queued": True, "duplicate": True}
    return {
        "queued": False,
        "held": True,
        "hold_id": verdict["hold_id"],
        "line_id": verdict["line_id"],
    }


__all__ = [
    "PASS",
    "before",
    "on_ask",
    "register_input_hold",
    "reset_input_hold",
    "route_answer",
]
