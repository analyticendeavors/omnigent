"""Pane scope validation and kill, against a fake cgroupfs and procfs."""

from __future__ import annotations

import os
import subprocess
import sys
import time
from collections.abc import Iterable, Iterator
from pathlib import Path
from types import SimpleNamespace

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


def test_kill_scope_terms_then_writes_cgroup_kill(
    tree: SimpleNamespace, sleeper: subprocess.Popen[bytes]
) -> None:
    directory = tree.make_dir(SCOPE, [sleeper.pid])
    assert _pane_cgroup.kill_scope(SCOPE, grace_s=0.1) == 1
    assert _gone(sleeper)
    # The fake cgroup.procs still lists the pid, so the kill step runs.
    assert (directory / "cgroup.kill").read_text() == "1"


def test_kill_scope_refuses_non_scopes_and_own_process(
    tree: SimpleNamespace, sleeper: subprocess.Popen[bytes]
) -> None:
    other = tree.make_dir(f"{SERVICE}/run-u1.scope", [sleeper.pid])
    assert _pane_cgroup.kill_scope(f"{SERVICE}/run-u1.scope", grace_s=0.1) == 0
    scope = tree.make_dir(SCOPE, [sleeper.pid, os.getpid()])
    assert _pane_cgroup.kill_scope(SCOPE, grace_s=0.1) == 0
    assert sleeper.poll() is None
    assert (other / "cgroup.kill").read_text() == ""
    assert (scope / "cgroup.kill").read_text() == ""


def test_scope_has_work_outside_the_pane_tree(
    tree: SimpleNamespace, sleeper: subprocess.Popen[bytes]
) -> None:
    pane = subprocess.Popen(["sleep", "600"])
    try:
        tree.make_dir(SCOPE, [pane.pid])
        assert not _pane_cgroup.scope_has_work_outside(SCOPE, pane.pid)
        tree.make_dir(SCOPE, [pane.pid, sleeper.pid])
        assert _pane_cgroup.scope_has_work_outside(SCOPE, pane.pid)
        assert not _pane_cgroup.scope_has_work_outside(HOST, pane.pid)
    finally:
        pane.kill()
        pane.wait()


def test_descendants_fallback_kills_by_identity(sleeper: subprocess.Popen[bytes]) -> None:
    found = _pane_cgroup.descendants(os.getpid())
    assert sleeper.pid in found
    _pane_cgroup.kill_identities({sleeper.pid: found[sleeper.pid]}, grace_s=1.0)
    assert _gone(sleeper)


def test_scope_record_round_trip(tmp_path: Path) -> None:
    assert _pane_cgroup.read_scope_record(tmp_path) is None
    _pane_cgroup.record_scope(tmp_path, SCOPE)
    assert _pane_cgroup.read_scope_record(tmp_path) == SCOPE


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
