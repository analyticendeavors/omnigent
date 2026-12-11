"""Find and kill everything a tmux pane started, setsid'd grandchildren included.

tmux built with systemd support puts every pane in its own transient
``tmux-spawn-<uuid>.scope`` under ``user@<uid>.service``, outside the cgroup of
the process that runs tmux. ``tmux kill-server`` only hangs up the pane's
session, so a command that called ``setsid`` (an agent CLI's shell tool, a
Playwright browser) survives it and lives on in that scope. Killing the scope
ends them all.

Every path is validated before it is read for pids or killed, and validation
fails closed: only a ``tmux-spawn-*.scope`` under this uid's
``user@<uid>.service``, owned by this uid, that is neither this process's own
cgroup nor an ancestor of it. Without a scope (tmux built without systemd, or
not Linux) the fallback kills the pane process's descendants by pid plus
creation time.
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import signal
import time
from collections.abc import Callable, Iterable
from pathlib import Path

from omnigent._platform import IS_LINUX

from . import _proc

logger = logging.getLogger(__name__)

# Module globals so tests can point them at a fake tree.
CGROUP_ROOT = Path("/sys/fs/cgroup")
PROC_ROOT = Path("/proc")
# File in a terminal's private dir that records its pane scope, so the
# startup sweep can kill it after the host restarted.
SCOPE_RECORD_NAME = "pane.cgroup"

_SCOPE_NAME_RE = re.compile(r"tmux-spawn-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.scope")
_USER_SERVICE_RE = re.compile(r"user@(\d+)\.service")
_POLL_S = 0.05
# tmux moves a new pane into its scope just after new-session returns; wait this
# long for the move once, and stop waiting for good if a pane never moves.
_SETTLE_S = 0.5
_panes_never_move = False


def _cgroup_path_of(pid: int | str) -> str | None:
    """Return the cgroup v2 path (``0::`` line) of ``pid``, or ``None``."""
    try:
        text = (PROC_ROOT / str(pid) / "cgroup").read_text()
    except OSError:
        return None
    for line in text.splitlines():
        if line.startswith("0::"):
            return line[3:].strip() or None
    return None


def validate_scope(path: str | None, *, uid: int | None = None) -> Path | None:
    """
    Return the cgroupfs directory for ``path`` when it is a pane scope this
    process may kill, else ``None``.

    :param path: A cgroup v2 path, e.g.
        ``"/user.slice/user-1000.slice/user@1000.service/app.slice/tmux-spawn-<uuid>.scope"``.
    :param uid: The uid the scope must belong to; defaults to this process's.
    :returns: The directory under ``CGROUP_ROOT``, or ``None`` when any check fails.
    """
    if not path or not path.startswith("/") or "\x00" in path:
        return None
    parts = path.strip("/").split("/")
    if any(part in ("", ".", "..") for part in parts):
        return None
    if not _SCOPE_NAME_RE.fullmatch(parts[-1]):
        return None
    want_uid = os.getuid() if uid is None else uid
    service_at = [
        i
        for i, part in enumerate(parts[:-1])
        if (m := _USER_SERVICE_RE.fullmatch(part)) and int(m.group(1)) == want_uid
    ]
    if not service_at:
        return None
    own = _cgroup_path_of("self")
    if own is None:
        return None
    normalized = "/" + "/".join(parts)
    if own == normalized or own.startswith(normalized + "/"):
        return None
    root = CGROUP_ROOT.resolve()
    directory = root.joinpath(*parts)
    try:
        resolved = directory.resolve(strict=True)
        if not resolved.is_relative_to(root) or resolved != directory:
            return None
        info = resolved.stat()
    except OSError:
        return None
    if not resolved.is_dir() or info.st_uid != want_uid:
        return None
    return resolved


def _settled_cgroup_path(pid: int) -> str | None:
    """Return ``pid``'s cgroup path once tmux has moved it out of this process's cgroup."""
    global _panes_never_move
    path = _cgroup_path_of(pid)
    own = _cgroup_path_of("self")
    if _panes_never_move or own is None or not _USER_SERVICE_RE.search(own):
        return path
    deadline = time.monotonic() + _SETTLE_S
    while path == own and time.monotonic() < deadline:
        time.sleep(_POLL_S / 2)
        path = _cgroup_path_of(pid)
    if path == own:
        _panes_never_move = True
    return path


def pane_scope(pid: int | None, *, settle: bool = False) -> str | None:
    """
    Return the validated scope path holding ``pid``, or ``None``.

    :param pid: The pane process id from ``#{pane_pid}``.
    :param settle: Wait for tmux to move a just-launched pane into its scope.
    :returns: The cgroup path, e.g. ``"/user.slice/.../tmux-spawn-<uuid>.scope"``.
    """
    if pid is None or pid <= 1 or not IS_LINUX:
        return None
    path = _settled_cgroup_path(pid) if settle else _cgroup_path_of(pid)
    if validate_scope(path) is None:
        return None
    return path


def scope_pids(directory: Path) -> list[int]:
    """Return the pids in a scope directory's ``cgroup.procs`` (empty on error)."""
    try:
        text = (directory / "cgroup.procs").read_text()
    except OSError:
        return []
    return [int(tok) for tok in text.split() if tok.isdigit()]


def _signal_pids(pids: Iterable[int], sig: int) -> None:
    me = os.getpid()
    for pid in pids:
        if pid <= 1 or pid == me:
            continue
        try:
            os.kill(pid, sig)
        except (ProcessLookupError, PermissionError):
            continue


def kill_scope(path: str | None, *, grace_s: float = 2.0) -> int:
    """
    SIGTERM every process in a pane scope, then ``cgroup.kill`` what is left.

    Blocking (it polls for up to ``grace_s``); call it off the event loop.

    :param path: The scope's cgroup path, as :func:`pane_scope` returned it.
    :param grace_s: Seconds to wait after SIGTERM before killing outright.
    :returns: How many processes the scope held when the kill started.
    """
    directory = validate_scope(path)
    if directory is None:
        if path:
            logger.warning("refusing to kill cgroup %s: not a pane scope of this user", path)
        return 0
    pids = scope_pids(directory)
    if not pids:
        return 0
    if os.getpid() in pids:
        logger.warning("refusing to kill cgroup %s: it holds this process", path)
        return 0
    _signal_pids(pids, signal.SIGTERM)
    deadline = time.monotonic() + grace_s
    while scope_pids(directory) and time.monotonic() < deadline:
        time.sleep(_POLL_S)
    left = scope_pids(directory)
    if not left:
        return len(pids)
    # Re-validate right before the kill: the path must still be a pane scope
    # and must not have come to hold this process.
    directory = validate_scope(path)
    if directory is None or os.getpid() in left:
        logger.warning("refusing to kill cgroup %s after SIGTERM: validation changed", path)
        return len(pids)
    try:
        (directory / "cgroup.kill").write_text("1")
    except OSError:
        _signal_pids(left, signal.SIGKILL)
    return len(pids)


def descendants(pid: int | None) -> dict[int, float]:
    """
    Snapshot ``pid``'s descendants as ``{pid: create_time}``, the no-scope fallback.

    :param pid: The pane process id.
    :returns: Descendant identities, without ``pid`` itself or this process.
    """
    if pid is None or pid <= 1:
        return {}
    found = _proc._snapshot_identities(pid)
    found.pop(pid, None)
    return found


def kill_identities(identities: dict[int, float], *, grace_s: float = 2.0) -> None:
    """
    SIGTERM, then SIGKILL, processes whose pid and creation time still match.

    Blocking; call it off the event loop.
    """
    if not identities:
        return
    _proc._signal_identities(identities, force=False)
    deadline = time.monotonic() + grace_s
    while time.monotonic() < deadline:
        if not any(_proc.process_alive(pid) for pid in identities):
            return
        time.sleep(_POLL_S)
    _proc._signal_identities(identities, force=True)


def scope_has_work_outside(path: str | None, pane_pid: int | None) -> bool:
    """
    Return whether a pane scope holds processes outside the pane process's tree.

    Background work (a server or browser a command left running, reparented
    away from the pane process) lives in the scope but not in the tree.

    :param path: The scope's cgroup path.
    :param pane_pid: The pane process id; ``None`` counts the whole scope.
    """
    directory = validate_scope(path)
    if directory is None:
        return False
    tree = set(descendants(pane_pid))
    if pane_pid is not None:
        tree.add(pane_pid)
    return any(pid not in tree for pid in scope_pids(directory))


def record_scope(private_dir: Path, path: str) -> None:
    """Write ``path`` to the terminal's scope record (best effort)."""
    try:
        (private_dir / SCOPE_RECORD_NAME).write_text(path + "\n")
    except OSError as exc:
        logger.debug("could not record pane scope in %s (%s)", private_dir, exc)


async def find_and_record(pane_pid: Callable[[], int | None], private_dir: Path) -> str | None:
    """
    Resolve a just-launched pane's scope off the event loop and record it.

    :param pane_pid: Blocking probe for the pane pid, e.g. ``pane_pid_sync``.
    :param private_dir: The terminal's private dir, where the record goes.
    :returns: The validated scope path, or ``None``.
    """

    def _find() -> str | None:
        scope = pane_scope(pane_pid(), settle=True)
        if scope is not None:
            record_scope(private_dir, scope)
        return scope

    return await asyncio.to_thread(_find)


def read_scope_record(private_dir: Path) -> str | None:
    """Return the scope path a terminal's private dir recorded, or ``None``."""
    try:
        text = (private_dir / SCOPE_RECORD_NAME).read_text().strip()
    except OSError:
        return None
    return text or None
