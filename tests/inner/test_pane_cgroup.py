"""Pane scope validation and kill, against a fake cgroupfs and procfs."""

from __future__ import annotations

import os
import subprocess
import sys
import time
from collections.abc import Iterable, Iterator
from pathlib import Path
from types import SimpleNamespace
from typing import NoReturn

import pytest

from omnigent.inner import _pane_cgroup

pytestmark = pytest.mark.skipif(sys.platform != "linux", reason="cgroup v2 is Linux only")

UID = os.getuid()
SERVICE = f"/user.slice/user-{UID}.slice/user@{UID}.service/app.slice"
HOST = f"{SERVICE}/ae-omnigent-host.service"
SCOPE = f"{SERVICE}/tmux-spawn-00000000-0000-4000-a000-000000000000.scope"
UUID = "11111111-1111-4111-a111-111111111111"


def _fake_tree(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """Point the module at a fake cgroupfs and procfs; this process sits in HOST."""
    cg = tmp_path / "cg"
    proc = tmp_path / "proc"
    monkeypatch.setattr(_pane_cgroup, "CGROUP_ROOT", cg)
    monkeypatch.setattr(_pane_cgroup, "PROC_ROOT", proc)

    def set_cgroup(pid: int | str, path: str) -> None:
        (proc / str(pid)).mkdir(parents=True, exist_ok=True)
        (proc / str(pid) / "cgroup").write_text(f"0::{path}\n")

    def make_dir(path: str, procs: Iterable[int] = ()) -> Path:
        directory = cg.joinpath(*path.strip("/").split("/"))
        directory.mkdir(parents=True, exist_ok=True)
        (directory / "cgroup.procs").write_text("".join(f"{pid}\n" for pid in procs))
        (directory / "cgroup.kill").write_text("")
        return directory

    set_cgroup("self", HOST)
    return SimpleNamespace(cg=cg, set_cgroup=set_cgroup, make_dir=make_dir)


@pytest.fixture
def tree(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    return _fake_tree(tmp_path, monkeypatch)


@pytest.fixture
def sleeper() -> Iterator[subprocess.Popen[bytes]]:
    """A ``sleep`` this test owns; the only process any test here may signal."""
    proc = subprocess.Popen(["sleep", "600"])
    try:
        yield proc
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.wait()


def _gone(proc: subprocess.Popen[bytes], timeout: float = 5.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            return True
        time.sleep(0.02)
    return False


def test_accepts_a_pane_scope_of_this_user(tree: SimpleNamespace) -> None:
    directory = tree.make_dir(SCOPE)
    assert _pane_cgroup.validate_scope(SCOPE) == directory.resolve()


@pytest.mark.parametrize(
    "path",
    [
        HOST,
        SERVICE,
        f"{SERVICE}/run-u123.scope",
        f"{SERVICE}/tmux-spawn-notauuid.scope",
        f"/user.slice/user@{UID + 1}.service/app.slice/tmux-spawn-{UUID}.scope",
        f"/system.slice/tmux-spawn-{UUID}.scope",
        f"{SERVICE}/../../tmux-spawn-{UUID}.scope",
        f"{SERVICE}/./tmux-spawn-{UUID}.scope",
        f"{SERVICE}//tmux-spawn-{UUID}.scope",
        f"user.slice/user@{UID}.service/tmux-spawn-{UUID}.scope",
        f"{SERVICE}/tmux-spawn-{UUID}.scope\x00",
        "",
        None,
    ],
)
def test_refuses_anything_but_a_pane_scope(tree: SimpleNamespace, path: str | None) -> None:
    if path:
        tree.make_dir(path.replace("\x00", "").replace("/../..", "").replace("/./", "/"))
    assert _pane_cgroup.validate_scope(path) is None


def test_refuses_own_cgroup_and_its_ancestors(tree: SimpleNamespace) -> None:
    tree.make_dir(SCOPE)
    tree.set_cgroup("self", SCOPE)
    assert _pane_cgroup.validate_scope(SCOPE) is None
    tree.set_cgroup("self", f"{SCOPE}/inner")
    assert _pane_cgroup.validate_scope(SCOPE) is None


def test_refuses_when_own_cgroup_is_unreadable(tree: SimpleNamespace) -> None:
    tree.make_dir(SCOPE)
    (_pane_cgroup.PROC_ROOT / "self" / "cgroup").unlink()
    assert _pane_cgroup.validate_scope(SCOPE) is None


def test_refuses_other_uid_missing_dir_and_symlink(tree: SimpleNamespace, tmp_path: Path) -> None:
    assert _pane_cgroup.validate_scope(SCOPE) is None  # no such directory
    tree.make_dir(SCOPE)
    assert _pane_cgroup.validate_scope(SCOPE, uid=UID + 1) is None
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    linked = SCOPE.replace("00000000-", "00000001-")
    link = tree.cg.joinpath(*linked.strip("/").split("/"))
    link.symlink_to(elsewhere)
    assert _pane_cgroup.validate_scope(linked) is None


def test_pane_scope_returns_only_validated_paths(tree: SimpleNamespace) -> None:
    tree.make_dir(SCOPE)
    tree.set_cgroup(4242, SCOPE)
    tree.set_cgroup(4243, HOST)
    assert _pane_cgroup.pane_scope(4242) == SCOPE
    assert _pane_cgroup.pane_scope(4243) is None
    assert _pane_cgroup.pane_scope(4244) is None
    assert _pane_cgroup.pane_scope(None) is None


def _inode(directory: Path) -> int:
    return directory.stat().st_ino


def test_kill_scope_terms_then_writes_cgroup_kill(
    tree: SimpleNamespace, sleeper: subprocess.Popen[bytes]
) -> None:
    directory = tree.make_dir(SCOPE, [sleeper.pid])
    assert _pane_cgroup.kill_scope(SCOPE, inode=_inode(directory), grace_s=0.1) == 1
    assert _gone(sleeper)
    # The fake cgroup.procs still lists the pid, so the kill step runs.
    assert (directory / "cgroup.kill").read_text() == "1"


def test_kill_scope_refuses_non_scopes_own_process_and_other_inodes(
    tree: SimpleNamespace, sleeper: subprocess.Popen[bytes]
) -> None:
    other = tree.make_dir(f"{SERVICE}/run-u1.scope", [sleeper.pid])
    assert _pane_cgroup.kill_scope(f"{SERVICE}/run-u1.scope", inode=_inode(other)) == 0
    scope = tree.make_dir(SCOPE, [sleeper.pid, os.getpid()])
    assert _pane_cgroup.kill_scope(SCOPE, inode=_inode(scope), grace_s=0.1) == 0
    tree.make_dir(SCOPE, [sleeper.pid])
    assert _pane_cgroup.kill_scope(SCOPE, inode=None) == 0
    assert _pane_cgroup.kill_scope(SCOPE, inode=_inode(scope) + 1) == 0
    assert sleeper.poll() is None
    assert (other / "cgroup.kill").read_text() == ""
    assert (scope / "cgroup.kill").read_text() == ""


def test_descendants_need_the_launch_create_time(sleeper: subprocess.Popen[bytes]) -> None:
    created = _pane_cgroup._create_time(os.getpid())
    assert _pane_cgroup.descendants(os.getpid(), None) == {}
    assert _pane_cgroup.descendants(os.getpid(), (created or 0) + 1) == {}
    found = _pane_cgroup.descendants(os.getpid(), created)
    assert sleeper.pid in found
    _pane_cgroup.kill_identities({sleeper.pid: found[sleeper.pid]}, grace_s=1.0)
    assert _gone(sleeper)


def test_live_pane_pid_is_none_for_a_dead_pane(monkeypatch: pytest.MonkeyPatch) -> None:
    answers = iter([(0, b"4242 0\n"), (0, b"4242 1\n"), (1, b""), (0, b"")])

    def _run(cmd: list[str], **kwargs: object) -> SimpleNamespace:
        assert "#{pane_pid} #{pane_dead}" in cmd and kwargs["timeout"] == 1.0
        rc, out = next(answers)
        return SimpleNamespace(returncode=rc, stdout=out)

    monkeypatch.setattr(_pane_cgroup.subprocess, "run", _run)
    assert _pane_cgroup.live_pane_pid(["tmux"], "main") == 4242
    assert _pane_cgroup.live_pane_pid(["tmux"], "main") is None
    assert _pane_cgroup.live_pane_pid(["tmux"], "main") is None
    assert _pane_cgroup.live_pane_pid(["tmux"], "main") is None

    def _hang(cmd: list[str], **kwargs: object) -> NoReturn:
        raise subprocess.TimeoutExpired(cmd, 1.0)

    monkeypatch.setattr(_pane_cgroup.subprocess, "run", _hang)
    assert _pane_cgroup.live_pane_pid(["tmux"], "main") is None


class _Pane:
    """Stands in for the tmux probe: the pane's pid, or None for a dead pane."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, pid: int | None) -> None:
        self.pid = pid
        monkeypatch.setattr(_pane_cgroup, "live_pane_pid", lambda *a, **k: self.pid)


def _tracker(tmp_path: Path, entry: str = "omnigent-terminal-a") -> _pane_cgroup.PaneTracker:
    return _pane_cgroup.PaneTracker(["tmux", "-S", "sock"], "main", entry, tmp_path / "tmp")


def _record(tmp_path: Path, entry: str = "omnigent-terminal-a") -> Path:
    return tmp_path / "tmp" / _pane_cgroup.RECORDS_DIRNAME / entry


@pytest.fixture
def tmp_root(tmp_path: Path) -> Path:
    (tmp_path / "tmp").mkdir()
    return tmp_path / "tmp"


def test_launch_records_scope_and_inode_host_only(
    tree: SimpleNamespace,
    tmp_root: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    sleeper: subprocess.Popen[bytes],
) -> None:
    directory = tree.make_dir(SCOPE, [sleeper.pid])
    tree.set_cgroup(sleeper.pid, SCOPE)
    pane = _Pane(monkeypatch, sleeper.pid)
    tracker = _tracker(tmp_path)
    tracker.launched()
    assert (tracker.scope, tracker.inode) == (SCOPE, _inode(directory))
    root = tmp_root / _pane_cgroup.RECORDS_DIRNAME
    assert root.stat().st_mode & 0o777 == 0o700
    assert _pane_cgroup._read_record(_record(tmp_path)) == (SCOPE, _inode(directory))
    # A relaunch that resolves no scope drops the old record.
    pane.pid = None
    _tracker(tmp_path).launched()
    assert not _record(tmp_path).exists()


def test_records_root_refuses_a_folder_others_can_write(tmp_root: Path) -> None:
    root = tmp_root / _pane_cgroup.RECORDS_DIRNAME
    root.mkdir(mode=0o755)
    root.chmod(0o755)
    assert _pane_cgroup.records_root(tmp_root) is None
    assert _pane_cgroup.sweep_records(tmp_root, process_alive=lambda pid: False) == 0


def test_close_kills_only_the_recorded_scope_when_the_dead_pane_pid_moved(
    tree: SimpleNamespace,
    tmp_root: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    sleeper: subprocess.Popen[bytes],
) -> None:
    other_scope = f"{SERVICE}/tmux-spawn-{UUID}.scope"
    pane = subprocess.Popen(["sleep", "600"])
    try:
        mine = tree.make_dir(SCOPE, [pane.pid])
        tree.set_cgroup(pane.pid, SCOPE)
        _Pane(monkeypatch, pane.pid)
        tracker = _tracker(tmp_path)
        tracker.launched()
        # The pane died and its pid now names a process in another chat's scope.
        theirs = tree.make_dir(other_scope, [sleeper.pid])
        tree.set_cgroup(pane.pid, other_scope)
        targets = tracker._close_targets()
        assert (targets.scope, targets.identities) == (SCOPE, {})
        tracker._kill(targets)
        assert (mine / "cgroup.kill").read_text() == "1"
        assert (theirs / "cgroup.kill").read_text() == ""
        assert sleeper.poll() is None
        assert not _record(tmp_path).exists()
    finally:
        pane.kill()
        pane.wait()


def test_close_without_a_record_skips_a_dead_pane_and_other_terminals_scopes(
    tree: SimpleNamespace,
    tmp_root: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    sleeper: subprocess.Popen[bytes],
) -> None:
    pane = _Pane(monkeypatch, None)
    tracker = _tracker(tmp_path)
    tracker.launched()
    # Dead pane: no live read and no descendants.
    assert tracker._close_targets() == _pane_cgroup._CloseTargets(None, None, {})
    # Live pane whose scope another terminal recorded: not adopted.
    theirs = tree.make_dir(SCOPE, [sleeper.pid])
    tree.set_cgroup(sleeper.pid, SCOPE)
    _pane_cgroup._write_record(
        _pane_cgroup.records_root(tmp_root), "omnigent-terminal-b", SCOPE, _inode(theirs)
    )
    pane.pid = sleeper.pid
    targets = tracker._close_targets()
    assert targets.scope is None
    # Live, but not the pid captured at launch: no descendants either.
    assert targets.identities == {}


def test_sweep_kills_a_dead_owners_scope_only_while_its_identity_matches(
    tree: SimpleNamespace,
    tmp_root: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    sleeper: subprocess.Popen[bytes],
) -> None:
    root = _pane_cgroup.records_root(tmp_root)
    directory = tree.make_dir(SCOPE, [sleeper.pid])
    inode = _inode(directory)
    # Tampered: the record names a scope whose inode is not the one recorded.
    other = f"{SERVICE}/tmux-spawn-{UUID}.scope"
    other_dir = tree.make_dir(other, [sleeper.pid])
    _pane_cgroup._write_record(root, "omnigent-terminal-t", other, inode)
    # Recreated: a new scope at the same path (the old one held aside so the
    # test filesystem cannot hand its inode straight back; cgroupfs never does).
    directory.rename(directory.with_name("gone"))
    recreated = tree.make_dir(SCOPE, [sleeper.pid])
    assert _inode(recreated) != inode
    _pane_cgroup._write_record(root, "omnigent-terminal-r", SCOPE, inode)
    # Live owner: kept and untouched.
    _pane_cgroup._write_record(root, "omnigent-terminal-l", SCOPE, _inode(recreated))

    # The live record names another owner pid, which the probe calls alive.
    claim = _record(tmp_path, "omnigent-terminal-l") / _pane_cgroup.owner_claim.OWNER_PID_FILENAME
    lines = claim.read_text().splitlines()
    claim.write_text("\n".join(["999999", *lines[1:]]) + "\n")
    live = {999999}

    def alive(pid: int) -> bool:
        return pid in live

    assert _pane_cgroup.sweep_records(tmp_root, process_alive=alive) == 2
    assert sleeper.poll() is None
    assert (recreated / "cgroup.kill").read_text() == ""
    assert (other_dir / "cgroup.kill").read_text() == ""
    assert not _record(tmp_path, "omnigent-terminal-t").exists()
    assert _record(tmp_path, "omnigent-terminal-l").exists()
    # Once that owner is gone too, its matching record kills the scope.
    live.clear()
    assert _pane_cgroup.sweep_records(tmp_root, process_alive=alive) == 1
    assert _gone(sleeper)
    assert (recreated / "cgroup.kill").read_text() == "1"


def test_background_work_keeps_a_pane_busy_up_to_the_cap(
    tree: SimpleNamespace,
    tmp_root: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    sleeper: subprocess.Popen[bytes],
) -> None:
    pane = subprocess.Popen(["sleep", "600"])
    try:
        directory = tree.make_dir(SCOPE, [pane.pid])
        tree.set_cgroup(pane.pid, SCOPE)
        _Pane(monkeypatch, pane.pid)
        tracker = _tracker(tmp_path)
        tracker.launched()
        assert not tracker.has_background_work(now=0.0)
        (directory / "cgroup.procs").write_text(f"{pane.pid}\n{sleeper.pid}\n")
        assert tracker.has_background_work(now=10.0)
        cap = _pane_cgroup.BACKGROUND_BUSY_CAP_S
        assert tracker.has_background_work(now=10.0 + cap - 1)
        assert not tracker.has_background_work(now=10.0 + cap)
        # The clock restarts once the work is gone.
        (directory / "cgroup.procs").write_text(f"{pane.pid}\n")
        assert not tracker.has_background_work(now=20.0 + cap)
        (directory / "cgroup.procs").write_text(f"{pane.pid}\n{sleeper.pid}\n")
        assert tracker.has_background_work(now=30.0 + cap)
    finally:
        pane.kill()
        pane.wait()


def test_busy_check_retries_a_scope_launch_missed(
    tree: SimpleNamespace,
    tmp_root: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    sleeper: subprocess.Popen[bytes],
) -> None:
    monkeypatch.setattr(_pane_cgroup, "_SETTLE_S", 0.05)
    monkeypatch.setattr(_pane_cgroup, "_panes_never_move", False)
    tree.make_dir(SCOPE, [sleeper.pid])
    tree.set_cgroup(sleeper.pid, HOST)
    _Pane(monkeypatch, sleeper.pid)
    tracker = _tracker(tmp_path)
    tracker.launched()
    assert tracker.scope is None and _pane_cgroup._panes_never_move
    tree.set_cgroup(sleeper.pid, SCOPE)
    tracker.has_background_work(now=0.0)
    assert tracker.scope == SCOPE
    assert not _pane_cgroup._panes_never_move


def test_settle_waits_for_tmux_to_move_the_pane(
    tree: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    import threading

    monkeypatch.setattr(_pane_cgroup, "_panes_never_move", False)
    tree.make_dir(SCOPE)
    tree.set_cgroup(4242, HOST)
    mover = threading.Timer(0.1, tree.set_cgroup, (4242, SCOPE))
    mover.start()
    try:
        assert _pane_cgroup.pane_scope(4242, settle=True) == SCOPE
    finally:
        mover.cancel()
    # A pane that never leaves this cgroup stops later launches from waiting.
    tree.set_cgroup(4243, HOST)
    assert _pane_cgroup.pane_scope(4243, settle=True) is None
    assert _pane_cgroup._panes_never_move
