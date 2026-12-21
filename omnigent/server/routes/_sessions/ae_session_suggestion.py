"""
Publish the predicted next prompts to the session stream.

After each finished turn a native forwarder may post
``external_session_suggestion`` with up to three ranked one-line guesses at the
user's next message (see ``harnesses/ae_prompt_suggest_core.py``). This
validates the payload and broadcasts it as a transient ``session.suggestion``
event for the composer's ghost text. Nothing reaches the database: the latest
list is held in memory until a clear, the next ``running`` edge, or seven
days, and a new stream subscriber gets it replayed. When the data directory
is anchored (``OMNIGENT_ADMIN_CREDENTIALS_PATH`` is set) each held entry is
also kept as one small file under ``ae-session-suggestions/``, so it
survives a server restart; unset, the store is memory-only. The type string and
bounds come from :mod:`omnigent.util.ae_session_suggestion`, which the
forwarder shares.
"""

from __future__ import annotations

import contextlib
import json
import logging
import math
import os
import re
import stat
import tempfile
import threading
import time
from collections import OrderedDict
from pathlib import Path
from typing import Any

from omnigent.errors import ErrorCode, OmnigentError
from omnigent.server.admin_list import resolve_data_dir
from omnigent.server.routes._sessions.common import _session_status_cache, session_stream
from omnigent.server.schemas import SessionEventInput, SessionSuggestionEvent
from omnigent.util.ae_session_suggestion import (
    EXTERNAL_SESSION_SUGGESTION_TYPE,
    MAX_SUGGESTION_CHARS,
    MAX_SUGGESTIONS,
    SESSION_SUGGESTION_SSE_TYPE,
)

__all__ = [
    "EXTERNAL_SESSION_SUGGESTION_TYPE",
    "forget",
    "publish_external_session_suggestion",
    "reset_for_tests",
    "snapshot_for",
]

_MAX_AGE_S = 7 * 24 * 3600
_MAX_SESSIONS = 1000

_logger = logging.getLogger(__name__)
_DIR_NAME = "ae-session-suggestions"
_SESSION_ID_RE = re.compile(r"[A-Za-z0-9_-]{1,128}")
_TMP_PREFIX = ".ae-suggestion-"
_TMP_SUFFIX = ".tmp"
_MAX_FILE_BYTES = 8192

# Session id to (stored at in wall-clock epoch seconds, ``session.suggestion``
# event). Wall-clock because it is also written to disk and must mean the same
# thing after a restart. A lock guards it because ``_publish_status`` can run off the event loop.
_latest: OrderedDict[str, tuple[float, dict[str, Any]]] = OrderedDict()
# Session id to the monotonic time ``forget`` last ran. A guess whose status
# read began before that stamp may be for a turn that has already started, so
# ``_remember`` refuses it. Same cap and eviction as ``_latest``.
_forgotten_at: OrderedDict[str, float] = OrderedDict()
_lock = threading.Lock()
# True once this process has read the durable files (or tried to).
_loaded = False
# Operation kinds already warned about, so a bad disk logs once per kind.
_warned: set[str] = set()


def _warn_once(kind: str, exc: BaseException) -> None:
    if kind in _warned:
        return
    _warned.add(kind)
    _logger.warning(
        "Prompt suggestion store: %s failed (%s); holding suggestions in memory only.", kind, exc
    )


def _store_dir() -> Path | None:
    """The durable directory, or ``None`` (memory-only) when the data dir is not anchored."""
    if not os.environ.get("OMNIGENT_ADMIN_CREDENTIALS_PATH", "").strip():
        return None
    return resolve_data_dir() / _DIR_NAME


def _file_for(session_id: str) -> Path | None:
    directory = _store_dir()
    if directory is None or not _SESSION_ID_RE.fullmatch(session_id):
        return None
    return directory / f"{session_id}.json"


def _write_file(session_id: str, stored_at: float, event: dict[str, Any]) -> None:
    """Atomically write one entry. Caller holds ``_lock``. Never raises on disk trouble."""
    path = _file_for(session_id)
    if path is None:
        return
    tmp: str | None = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=_TMP_PREFIX, suffix=_TMP_SUFFIX)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"stored_at": stored_at, "event": event}, handle)
        os.replace(tmp, path)
    except (OSError, ValueError, TypeError) as exc:
        _warn_once("write", exc)
        if tmp is not None:
            with contextlib.suppress(OSError):
                os.unlink(tmp)


def _delete_file(session_id: str) -> None:
    """Remove one entry's file. Caller holds ``_lock``. Never raises on disk trouble."""
    path = _file_for(session_id)
    if path is None:
        return
    try:
        path.unlink(missing_ok=True)
    except OSError as exc:
        _warn_once("delete", exc)


def _valid_event(session_id: str, raw: object) -> dict[str, Any] | None:
    """The rebuilt event when ``raw`` is a well-formed suggestion for ``session_id``."""
    if not isinstance(raw, dict):
        return None
    try:
        event = SessionSuggestionEvent(**raw).model_dump()
    except (TypeError, ValueError):
        return None
    suggestions = event.get("suggestions")
    if (
        event.get("type") != SESSION_SUGGESTION_SSE_TYPE
        or event.get("conversation_id") != session_id
        or not isinstance(suggestions, list)
        or not 1 <= len(suggestions) <= MAX_SUGGESTIONS
        or not all(_is_one_line(v) for v in suggestions)
        or event.get("suggestion") != suggestions[0]
    ):
        return None
    return event


def _load_locked() -> None:
    """Read the durable files once per process. Caller holds ``_lock``."""
    global _loaded
    if _loaded:
        return
    directory = _store_dir()
    if directory is None:
        return
    _loaded = True
    now = time.time()
    found: list[tuple[float, str, dict[str, Any]]] = []
    try:
        names = list(directory.iterdir())
    except OSError as exc:
        if not isinstance(exc, FileNotFoundError):
            _warn_once("load", exc)
        return
    for path in names:
        try:
            name = path.name
            if name.startswith(_TMP_PREFIX) and name.endswith(_TMP_SUFFIX):
                path.unlink(missing_ok=True)
                continue
            if not name.endswith(".json") or not _SESSION_ID_RE.fullmatch(path.stem):
                continue
            session_id = path.stem
            # Regular files only: opening a named pipe with no writer would block
            # forever while holding the lock, and a link may point anywhere.
            if not stat.S_ISREG(os.lstat(path).st_mode):
                continue
            try:
                with path.open("rb") as handle:
                    raw = handle.read(_MAX_FILE_BYTES)
            except OSError as exc:
                # Unreadable is not invalid: keep the file, skip it for this process.
                _warn_once("load", exc)
                continue
            entry: tuple[float, dict[str, Any]] | None = None
            clamped = False
            try:
                doc = json.loads(raw)
                stored_at = doc["stored_at"] if isinstance(doc, dict) else None
                event = _valid_event(session_id, doc["event"]) if isinstance(doc, dict) else None
                if (
                    isinstance(stored_at, (int, float))
                    and not isinstance(stored_at, bool)
                    and math.isfinite(stored_at)
                    and event is not None
                ):
                    clamped = stored_at > now
                    stored_at = min(float(stored_at), now)
                    if now - stored_at <= _MAX_AGE_S:
                        entry = (stored_at, event)
            except (ValueError, KeyError):
                entry = None
            if entry is None:
                path.unlink(missing_ok=True)
            else:
                found.append((entry[0], session_id, entry[1]))
                if clamped:
                    # Count the age from this load across later restarts.
                    _write_file(session_id, entry[0], entry[1])
        except Exception as exc:  # noqa: BLE001 (one bad file must not stop the load)
            _warn_once("load", exc)
    found.sort(key=lambda item: item[0])
    for _, session_id, _ in found[: max(0, len(found) - _MAX_SESSIONS)]:
        _delete_file(session_id)
    for stored_at, session_id, event in found[-_MAX_SESSIONS:]:
        _latest[session_id] = (stored_at, event)


def forget(session_id: str) -> None:
    """Drop the held suggestion for ``session_id`` (a clear, or a turn starting)."""
    with _lock:
        # Load first, or a later load would bring back the entry dropped here.
        _load_locked()
        _latest.pop(session_id, None)
        # Always, even with no memory entry: after a failed write or listing,
        # memory and disk can disagree, and a skipped file would replay after a restart.
        _delete_file(session_id)
        _forgotten_at[session_id] = time.monotonic()
        _forgotten_at.move_to_end(session_id)
        while len(_forgotten_at) > _MAX_SESSIONS:
            _forgotten_at.popitem(last=False)


def snapshot_for(session_id: str) -> list[dict[str, Any]]:
    """
    The held ``session.suggestion`` event for a new subscriber, as a list of 0 or 1.

    An entry older than seven days is dropped rather than replayed.
    """
    with _lock:
        _load_locked()
        entry = _latest.get(session_id)
        if entry is None:
            return []
        stored_at, event = entry
        if time.time() - stored_at > _MAX_AGE_S:
            del _latest[session_id]
            _delete_file(session_id)
            return []
        return [dict(event)]


def reset_for_tests() -> None:
    """Clear every held suggestion in memory (durable files stay, as in a restart)."""
    global _loaded
    with _lock:
        _latest.clear()
        _forgotten_at.clear()
        _loaded = False


def _remember(session_id: str, event: dict[str, Any], observed_at: float) -> None:
    """Hold ``event`` unless ``forget`` ran at or after ``observed_at``."""
    with _lock:
        _load_locked()
        if _forgotten_at.get(session_id, float("-inf")) >= observed_at:
            return
        stored_at = time.time()
        _latest[session_id] = (stored_at, dict(event))
        _latest.move_to_end(session_id)
        _write_file(session_id, stored_at, dict(event))
        while len(_latest) > _MAX_SESSIONS:
            evicted, _ = _latest.popitem(last=False)
            _delete_file(evicted)


def _is_one_line(value: object) -> bool:
    return (
        isinstance(value, str)
        and bool(value.strip())
        and len(value) <= MAX_SUGGESTION_CHARS
        and "\n" not in value
        and "\r" not in value
    )


def _ranked_suggestions(data: dict[str, object]) -> list[str] | None:
    """
    The ranked list from ``data.suggestions``, or one from ``data.suggestion``.

    :raises OmnigentError: When a guess is not a non-empty single line within
        :data:`MAX_SUGGESTION_CHARS`, or the list is empty or longer than
        :data:`MAX_SUGGESTIONS`.
    """
    values = data.get("suggestions")
    if values is None:
        single = data.get("suggestion")
        values = None if single is None else [single]
    if values is None:
        return None
    if (
        not isinstance(values, list)
        or not 1 <= len(values) <= MAX_SUGGESTIONS
        or not all(_is_one_line(v) for v in values)
    ):
        raise OmnigentError(
            f"{EXTERNAL_SESSION_SUGGESTION_TYPE} data.suggestions must list 1 to "
            f"{MAX_SUGGESTIONS} non-empty lines of at most {MAX_SUGGESTION_CHARS} "
            "characters each (or data.suggestion one such line), or be null to clear them",
            code=ErrorCode.INVALID_INPUT,
        )
    return [v.strip() for v in values]


def publish_external_session_suggestion(session_id: str, body: SessionEventInput) -> None:
    """
    Broadcast the ranked predicted next prompts, or their clear.

    :param session_id: Session/conversation identifier, e.g. ``"conv_abc123"``.
    :param body: ``POST /events`` body whose type is
        :data:`EXTERNAL_SESSION_SUGGESTION_TYPE`; ``data.suggestions`` lists
        the guesses best first (``data.suggestion`` alone is read as a list of
        one), or both are ``None`` to clear.
    :raises OmnigentError: When the payload breaks the bounds above.
    """
    # Taken before the status read: a running edge after this point makes the
    # guess stale, and ``forget`` stamps it so ``_remember`` can tell.
    observed_at = time.monotonic()
    suggestions = _ranked_suggestions(body.data)
    event = SessionSuggestionEvent(
        type=SESSION_SUGGESTION_SSE_TYPE,
        conversation_id=session_id,
        suggestion=suggestions[0] if suggestions else None,
        suggestions=suggestions,
    )
    payload = event.model_dump()
    if suggestions is None:
        forget(session_id)
    elif _session_status_cache.get(session_id) != "running":
        # A guess posted mid-turn is stale on arrival (the web drops it too).
        _remember(session_id, payload, observed_at)
    session_stream.publish(session_id, payload)
