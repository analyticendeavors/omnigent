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
creation time, and only while the pane process captured at launch is alive.

The scope a terminal resolved at launch is recorded, with the cgroup directory's
inode, in a host-only folder beside the terminal dirs (a sandboxed pane gets a
private ``/tmp`` and cannot write there), so the startup sweep can kill it after
the host restarted. Every kill re-checks that inode and fails closed.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
import signal
import stat
import subprocess
import time
from collections.abc import Awaitable, Callable, Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

import psutil  # type: ignore[import-untyped]

from omnigent._platform import IS_LINUX
from omnigent.native import owner_claim

from . import _proc

logger = logging.getLogger(__name__)

# Module globals so tests can point them at a fake tree.
CGROUP_ROOT = Path("/sys/fs/cgroup")
PROC_ROOT = Path("/proc")
# Host-only folder under the terminals' temp root holding one record dir per
# terminal (keyed by its private dir's name): owner claim plus scope.json.
RECORDS_DIRNAME = "omnigent-pane-scopes"
_RECORD_FILE = "scope.json"
_ENTRY_RE = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._-]{0,127}")
# SIGTERM grace inside close(), which the terminal registry bounds at 5 s.
CLOSE_GRACE_S = 0.5
# Bound for the one tmux probe close() or the busy check may make.
TMUX_PROBE_TIMEOUT_S = 1.0
# Bound for close()'s kill-server, so a hung tmux cannot use up the close budget
# before the recorded scope is killed.
KILL_SERVER_TIMEOUT_S = 1.5
# Background work in a pane's scope keeps the pane from being idle-reaped for at
# most this long, so a leaked agent or language server cannot pin it forever.
BACKGROUND_BUSY_CAP_S = 6 * 60 * 60

_SCOPE_NAME_RE = re.compile(r"tmux-spawn-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.scope")
_USER_SERVICE_RE = re.compile(r"user@(\d+)\.service")
_POLL_S = 0.05
# tmux moves a new pane into its scope just after new-session returns; wait this
# long for the move. After a pane that never moved, launches stop waiting until
# a later lookup sees a pane in a scope again.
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
    global _panes_never_move
    if pid is None or pid <= 1 or not IS_LINUX:
        return None
    path = _settled_cgroup_path(pid) if settle else _cgroup_path_of(pid)
    if validate_scope(path) is None:
        return None
    _panes_never_move = False
    return path


def scope_inode(path: str | None) -> int | None:
    """Return the inode of a validated scope's directory (its cgroup id), or ``None``."""
    directory = validate_scope(path)
    if directory is None:
        return None
    try:
        return directory.stat().st_ino
    except OSError:
        return None


def _validate_identity(path: str | None, inode: int | None) -> Path | None:
    """Validate ``path`` and require its directory to still be the one recorded."""
    if inode is None:
        return None
    directory = validate_scope(path)
    if directory is None:
        return None
    try:
        if directory.stat().st_ino != inode:
            return None
    except OSError:
        return None
    return directory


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


def kill_scope(path: str | None, *, inode: int | None, grace_s: float = CLOSE_GRACE_S) -> int:
    """
    SIGTERM every process in a pane scope, then ``cgroup.kill`` what is left.

    Blocking (it polls for up to ``grace_s``); call it off the event loop.

    :param path: The scope's cgroup path, as :func:`pane_scope` returned it.
    :param inode: The scope directory's inode when it was recorded; a scope
        removed and recreated at the same path is refused.
    :param grace_s: Seconds to wait after SIGTERM before killing outright.
    :returns: How many processes the scope held when the kill started.
    """
    directory = _validate_identity(path, inode)
    if directory is None:
        if path:
            logger.warning("refusing to kill cgroup %s: not this terminal's pane scope", path)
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
    # Re-validate right before the kill: still the recorded pane scope, and not
    # one that has come to hold this process.
    directory = _validate_identity(path, inode)
    if directory is None or os.getpid() in left:
        logger.warning("refusing to kill cgroup %s after SIGTERM: validation changed", path)
        return len(pids)
    try:
        (directory / "cgroup.kill").write_text("1")
    except OSError:
        _signal_pids(left, signal.SIGKILL)
    return len(pids)


def _create_time(pid: int | None) -> float | None:
    if pid is None or pid <= 1:
        return None
    try:
        return float(psutil.Process(pid).create_time())
    except (psutil.Error, OSError):
        return None


def descendants(pid: int | None, create_time: float | None) -> dict[int, float]:
    """
    Snapshot ``pid``'s descendants as ``{pid: create_time}``, the no-scope fallback.

    :param pid: The pane process id captured at launch.
    :param create_time: Its creation time captured at launch; a pid that now
        belongs to another process returns nothing.
    :returns: Descendant identities, without ``pid`` itself or this process.
    """
    if pid is None or create_time is None or _create_time(pid) != create_time:
        return {}
    found = _proc._snapshot_identities(pid)
    found.pop(pid, None)
    return found


def kill_identities(identities: dict[int, float], *, grace_s: float = CLOSE_GRACE_S) -> None:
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


def live_pane_pid(
    tmux_cmd: Sequence[str], target: str, *, timeout_s: float = TMUX_PROBE_TIMEOUT_S
) -> int | None:
    """
    Return the pane's pid while its process is alive, else ``None``.

    A remain-on-exit pane keeps reporting its dead process's pid, which the
    kernel may have reused; ``#{pane_dead}`` tells the two apart.

    :param tmux_cmd: The ``tmux -S <socket>`` prefix for this terminal.
    :param target: The tmux session, e.g. ``"main"``.
    :param timeout_s: Bound for the tmux call.
    """
    cmd = [*tmux_cmd, "list-panes", "-t", target, "-F", "#{pane_pid} #{pane_dead}"]
    try:
        proc = subprocess.run(cmd, capture_output=True, check=False, timeout=timeout_s)
    except (OSError, subprocess.TimeoutExpired):
        return None
    fields = proc.stdout.decode(errors="replace").split()
    if proc.returncode != 0 or len(fields) < 2 or fields[1] != "0" or not fields[0].isdigit():
        return None
    return int(fields[0])


def records_root(tmp_root: Path) -> Path | None:
    """Return the host-only records folder, creating it 0700; ``None`` if it is not ours."""
    root = tmp_root / RECORDS_DIRNAME
    try:
        root.mkdir(mode=0o700)
    except FileExistsError:
        pass
    except OSError:
        return None
    try:
        info = os.lstat(root)
    except OSError:
        return None
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        return None
    return root


def _record_dir(root: Path | None, entry: str) -> Path | None:
    if root is None or not _ENTRY_RE.fullmatch(entry):
        return None
    return root / entry


def _read_record(record: Path) -> tuple[str, int] | None:
    try:
        data = json.loads((record / _RECORD_FILE).read_text())
        path, inode = data["scope"], data["inode"]
    except (OSError, ValueError, KeyError, TypeError):
        return None
    if not isinstance(path, str) or not isinstance(inode, int) or isinstance(inode, bool):
        return None
    return path, inode


def _write_record(root: Path | None, entry: str, path: str, inode: int) -> None:
    record = _record_dir(root, entry)
    if record is None:
        return
    try:
        record.mkdir(mode=0o700, exist_ok=True)
        owner_claim.write_owner_claim(record)
        staged = record / f".{_RECORD_FILE}.tmp"
        staged.write_text(json.dumps({"scope": path, "inode": inode}))
        os.replace(staged, record / _RECORD_FILE)
    except OSError as exc:
        logger.debug("could not record pane scope for %s (%s)", entry, exc)


def _remove_record(root: Path | None, entry: str) -> None:
    record = _record_dir(root, entry)
    if record is not None:
        shutil.rmtree(record, ignore_errors=True)


def _claimed_by_other(root: Path | None, entry: str, path: str) -> bool:
    """Whether another terminal's record names ``path``; unreadable roots count as claimed."""
    if root is None:
        return True
    try:
        others = [d for d in root.iterdir() if d.name != entry]
    except OSError:
        return True
    return any((rec := _read_record(d)) is not None and rec[0] == path for d in others)


def sweep_records(tmp_root: Path, *, process_alive: Callable[[int], bool]) -> int:
    """
    Kill the recorded scopes of terminals whose owner process is gone.

    A record kills only while its scope's directory is still the inode recorded;
    a missing or unreadable owner claim keeps the record.

    :returns: How many records were settled and removed.
    """
    root = tmp_root / RECORDS_DIRNAME
    try:
        info = os.lstat(root)
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            return 0
        records = list(root.iterdir())
    except OSError:
        return 0
    settled = 0
    for record in records:
        claim = owner_claim.read_owner_claim(record)
        if claim is None or not owner_claim.owner_is_gone(claim, process_alive=process_alive):
            continue
        recorded = _read_record(record)
        if recorded is not None:
            kill_scope(recorded[0], inode=recorded[1])
        shutil.rmtree(record, ignore_errors=True)
        settled += 1
    return settled


async def bounded(awaitable: Awaitable[object], timeout_s: float) -> None:
    """Await ``awaitable`` for at most ``timeout_s``; raises ``TimeoutError`` past it."""
    async with asyncio.timeout(timeout_s):
        await awaitable


async def run_blocking(fn: Callable[[], None]) -> None:
    """Run ``fn`` off the event loop (callers' modules may stub their own asyncio)."""
    await asyncio.to_thread(fn)


@dataclass(frozen=True)
class _CloseTargets:
    scope: str | None
    inode: int | None
    identities: dict[int, float]


class PaneTracker:
    """
    What one terminal's pane started: resolved at launch, killed at close.

    :param tmux_cmd: The ``tmux -S <socket>`` prefix for the terminal.
    :param target: The tmux session name, e.g. ``"main"``.
    :param entry: The terminal's private dir name, the record key.
    :param tmp_root: The temp root that holds the terminal dirs.
    """

    def __init__(self, tmux_cmd: Sequence[str], target: str, entry: str, tmp_root: Path) -> None:
        self._tmux_cmd = list(tmux_cmd)
        self._target = target
        self._entry = entry
        self._root = records_root(tmp_root) if IS_LINUX else None
        self.scope: str | None = None
        self.inode: int | None = None
        self.pid: int | None = None
        self.pid_created: float | None = None
        self._busy_since: float | None = None

    def _resolve(self, pid: int, *, settle: bool) -> None:
        scope = pane_scope(pid, settle=settle)
        if scope is not None and _claimed_by_other(self._root, self._entry, scope):
            logger.warning("pane scope %s is recorded by another terminal; not adopting it", scope)
            scope = None
        inode = scope_inode(scope)
        if scope is not None and inode is not None:
            self.scope, self.inode = scope, inode
            _write_record(self._root, self._entry, scope, inode)

    def launched(self) -> None:
        """Capture the new pane's pid and scope; blocking, call it off the loop."""
        pid = live_pane_pid(self._tmux_cmd, self._target)
        self.pid, self.pid_created = pid, _create_time(pid)
        if pid is not None:
            self._resolve(pid, settle=True)
        if self.scope is None:
            # A relaunch without a scope must not leave the old scope recorded.
            _remove_record(self._root, self._entry)

    def _retry(self) -> int | None:
        """Look the scope up again when launch found none; returns the live pane pid."""
        pid = live_pane_pid(self._tmux_cmd, self._target)
        if self.scope is None and pid is not None:
            self._resolve(pid, settle=False)
        return pid

    def has_background_work(self, now: float | None = None) -> bool:
        """
        Whether the scope holds processes outside the live pane process's tree,
        for at most :data:`BACKGROUND_BUSY_CAP_S`. Blocking.
        """
        pid = self._retry()
        directory = _validate_identity(self.scope, self.inode)
        tree = set(descendants(pid, _create_time(pid))) | {pid} if pid is not None else set()
        work = directory is not None and any(p not in tree for p in scope_pids(directory))
        now = time.monotonic() if now is None else now
        if not work:
            self._busy_since = None
            return False
        if self._busy_since is None:
            self._busy_since = now
        return now - self._busy_since < BACKGROUND_BUSY_CAP_S

    def _close_targets(self) -> _CloseTargets:
        if self.scope is not None:
            return _CloseTargets(self.scope, self.inode, {})
        # Nothing recorded: one bounded probe, and nothing at all for a dead pane.
        pid = self._retry()
        if self.scope is not None:
            return _CloseTargets(self.scope, self.inode, {})
        if pid is None or pid != self.pid:
            return _CloseTargets(None, None, {})
        return _CloseTargets(None, None, descendants(pid, self.pid_created))

    async def prepare_close(self) -> _CloseTargets | None:
        """Resolve what close() must kill, before kill-server ends the pane. Never raises."""
        try:
            return await asyncio.to_thread(self._close_targets)
        except Exception:  # noqa: BLE001 - a failed lookup must not block close.
            logger.warning("could not resolve pane processes for %s", self._entry, exc_info=True)
            return None

    def _kill(self, targets: _CloseTargets) -> None:
        if targets.scope is not None:
            kill_scope(targets.scope, inode=targets.inode)
        else:
            kill_identities(targets.identities)
        # Only after the kill: a record left behind lets the sweep retry.
        _remove_record(self._root, self._entry)

    async def kill(self, targets: _CloseTargets | None) -> None:
        """Kill what :meth:`prepare_close` found, within about 0.5 s. Never raises."""
        if targets is None:
            return
        try:
            await asyncio.to_thread(self._kill, targets)
        except Exception:  # noqa: BLE001 - teardown must still run.
            logger.warning("could not kill pane processes for %s", self._entry, exc_info=True)
