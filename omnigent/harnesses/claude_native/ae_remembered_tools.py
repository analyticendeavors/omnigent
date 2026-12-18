"""
Record "Approve and don't ask again" clicks as marker files a guard hook can read.

Clicking that button on an OmniGent approval card makes the server answer the permission
hook with a session-scoped ``addRules`` allow rule. Claude Code keeps that rule in memory
only, and a ``PreToolUse`` hook that answers "ask" outranks it, so the card keeps coming
back. This module writes one empty marker file per granted tool so such a guard hook can
see the click.

Layout (the contract shared with the guard hook):

* Directory: ``$AE_REMEMBERED_TOOLS_DIR`` when set and absolute, else
  ``${XDG_STATE_HOME:-$HOME/.local/state}/ae-remembered-tools``.
* Marker: ``<dir>/<claude_session_id>/<tool_name>``, an empty regular file whose mtime is
  the grant time. The session id is Claude Code's session uuid (hook payload
  ``session_id``), never the OmniGent conversation id.
* A marker counts for seven days; the writer prunes older session directories.

Writing is best effort: the caller catches every error and the hook's output never changes.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import stat
import time
from pathlib import Path

_SESSION_ID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
_TOOL_NAME_RE = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,199}")
_MAX_AGE_SECONDS = 7 * 24 * 60 * 60


def remembered_tools_dir() -> Path:
    """
    Return the directory that holds the per-session marker folders.

    A base value that is not an absolute path is ignored and the next rule applies.

    :returns: ``$AE_REMEMBERED_TOOLS_DIR`` when set and absolute, else the XDG state path.
    """
    override = os.environ.get("AE_REMEMBERED_TOOLS_DIR", "")
    if override and os.path.isabs(override):
        return Path(override)
    state_home = os.environ.get("XDG_STATE_HOME", "")
    if not (state_home and os.path.isabs(state_home)):
        state_home = str(Path.home() / ".local" / "state")
    return Path(state_home) / "ae-remembered-tools"


def clear_remembered_tools(claude_session_id: object) -> None:
    """
    Delete one Claude session's marker folder.

    Claude's own session allow rule lives only in the process, so a fresh process for the
    same uuid (``startup`` or a cold ``--resume``) must not inherit the markers. Never follows
    a symlink: a symlinked session folder is left alone, and only regular files inside go.

    :param claude_session_id: ``session_id`` from the hook payload.
    :returns: None. A bad id, a missing folder or a symlink is a no-op.
    :raises OSError: When a file cannot be removed; the caller reports it.
    """
    if not isinstance(claude_session_id, str) or not _SESSION_ID_RE.fullmatch(claude_session_id):
        return
    session_dir = remembered_tools_dir() / claude_session_id
    try:
        info = session_dir.lstat()
    except FileNotFoundError:
        return
    if not stat.S_ISDIR(info.st_mode):
        return
    for entry in session_dir.iterdir():
        if stat.S_ISREG(entry.lstat().st_mode):
            entry.unlink()
    session_dir.rmdir()


def prune_remembered_tools(root: Path, *, now: float | None = None) -> None:
    """
    Remove session directories under ``root`` whose mtime is older than seven days.

    Best effort: an entry that cannot be read or removed is skipped.

    :param root: The remembered-tools directory.
    :param now: Current time in seconds; defaults to ``time.time()``.
    :returns: None.
    """
    current = time.time() if now is None else now
    try:
        entries = list(root.iterdir())
    except OSError:
        return
    for entry in entries:
        try:
            info = entry.lstat()
            if entry.is_symlink() or not entry.is_dir():
                continue
            if current - info.st_mtime > _MAX_AGE_SECONDS:
                shutil.rmtree(entry, ignore_errors=True)
        except OSError:
            continue


def _granted_tool_names(response_text: str) -> list[str]:
    """
    Return the tool names a permission response grants for the session without a rule content.

    :param response_text: The permission-request response body as JSON text.
    :returns: Tool names from allow/session ``addRules`` entries; empty on anything else.
    """
    try:
        body = json.loads(response_text)
    except (json.JSONDecodeError, TypeError):
        return []
    if not isinstance(body, dict):
        return []
    specific = body.get("hookSpecificOutput")
    decision = specific.get("decision") if isinstance(specific, dict) else None
    if not isinstance(decision, dict) or decision.get("behavior") != "allow":
        return []
    updates = decision.get("updatedPermissions")
    if not isinstance(updates, list):
        return []
    names: list[str] = []
    for update in updates:
        if not isinstance(update, dict):
            continue
        if (
            update.get("type") != "addRules"
            or update.get("behavior") != "allow"
            or update.get("destination") != "session"
        ):
            continue
        rules = update.get("rules")
        if not isinstance(rules, list):
            continue
        for rule in rules:
            if not isinstance(rule, dict) or "ruleContent" in rule:
                continue
            name = rule.get("toolName")
            if isinstance(name, str) and _TOOL_NAME_RE.fullmatch(name):
                names.append(name)
    return names


def record_remembered_tools(claude_session_id: object, response_text: str) -> None:
    """
    Write one marker per tool the response grants for the rest of the Claude session.

    :param claude_session_id: ``session_id`` from the hook payload (Claude's uuid).
    :param response_text: The permission-request response body that goes to stdout.
    :returns: None. Nothing is written for a bad session id, a deny or a rule with content.
    :raises OSError: When the directory or a marker cannot be written; the caller reports it.
    """
    if not isinstance(claude_session_id, str) or not _SESSION_ID_RE.fullmatch(claude_session_id):
        return
    names = _granted_tool_names(response_text)
    if not names:
        return
    root = remembered_tools_dir()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    session_dir = root / claude_session_id
    session_dir.mkdir(mode=0o700, exist_ok=True)
    for name in names:
        marker = session_dir / name
        fd = os.open(marker, os.O_CREAT | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0), 0o600)
        os.close(fd)
        os.utime(marker)
    # Refresh the session dir's mtime so a live session is never pruned.
    os.utime(session_dir)
    prune_remembered_tools(root)
