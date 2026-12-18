"""Tests for the remembered-tool marker writer."""

from __future__ import annotations

import json
import os
import stat
import time
from pathlib import Path

import pytest

from omnigent.harnesses.claude_native.ae_remembered_tools import (
    clear_remembered_tools,
    prune_remembered_tools,
    record_remembered_tools,
    remembered_tools_dir,
)

SID = "abababab-abab-abab-abab-abababababab"
TOOL = "mcp__m365__m365_email_reply"


def _grant(*rules: dict[str, object], behavior: str = "allow") -> str:
    return json.dumps(
        {
            "hookSpecificOutput": {
                "hookEventName": "PermissionRequest",
                "decision": {
                    "behavior": behavior,
                    "updatedPermissions": [
                        {
                            "type": "addRules",
                            "behavior": "allow",
                            "destination": "session",
                            "rules": list(rules),
                        }
                    ],
                },
            }
        }
    )


@pytest.fixture
def root(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    target = tmp_path / "marks"
    monkeypatch.setenv("AE_REMEMBERED_TOOLS_DIR", str(target))
    return target


def test_dir_override_and_default(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("AE_REMEMBERED_TOOLS_DIR", str(tmp_path / "x"))
    assert remembered_tools_dir() == tmp_path / "x"
    monkeypatch.setenv("AE_REMEMBERED_TOOLS_DIR", "")
    monkeypatch.setenv("XDG_STATE_HOME", str(tmp_path / "state"))
    assert remembered_tools_dir() == tmp_path / "state" / "ae-remembered-tools"


def test_grant_writes_marker(root: Path) -> None:
    record_remembered_tools(SID, _grant({"toolName": TOOL}))
    marker = root / SID / TOOL
    assert marker.is_file()
    assert marker.stat().st_size == 0


def test_rule_content_skipped(root: Path) -> None:
    record_remembered_tools(SID, _grant({"toolName": "WebFetch", "ruleContent": "domain:x.com"}))
    assert not root.exists() or not any(root.iterdir())


def test_deny_or_no_updated_permissions_writes_nothing(root: Path) -> None:
    record_remembered_tools(SID, _grant({"toolName": TOOL}, behavior="deny"))
    plain = json.dumps({"hookSpecificOutput": {"decision": {"behavior": "allow"}}})
    record_remembered_tools(SID, plain)
    assert not root.exists() or not any(root.iterdir())


@pytest.mark.parametrize("sid", ["../x", "conv_abc123", "", None])
def test_bad_session_id_writes_nothing(root: Path, sid: object) -> None:
    record_remembered_tools(sid, _grant({"toolName": TOOL}))
    assert not root.exists()


@pytest.mark.parametrize("name", ["../evil", "a/b", "", "-lead", "x" * 201])
def test_bad_tool_name_writes_nothing(root: Path, name: str) -> None:
    record_remembered_tools(SID, _grant({"toolName": name}))
    assert not root.exists() or not any(root.iterdir())


def test_dir_mode_0700(root: Path) -> None:
    record_remembered_tools(SID, _grant({"toolName": TOOL}))
    assert stat.S_IMODE(root.stat().st_mode) == 0o700
    assert stat.S_IMODE((root / SID).stat().st_mode) == 0o700


def test_mtime_refreshed_on_second_grant(root: Path) -> None:
    record_remembered_tools(SID, _grant({"toolName": TOOL}))
    marker = root / SID / TOOL
    old = time.time() - 3600
    os.utime(marker, (old, old))
    record_remembered_tools(SID, _grant({"toolName": TOOL}))
    assert marker.stat().st_mtime > old + 3000


def test_prune_removes_old_session_dir_keeps_fresh(root: Path) -> None:
    stale = root / "11111111-1111-1111-1111-111111111111"
    stale.mkdir(parents=True)
    (stale / TOOL).touch()
    old = time.time() - 8 * 86400
    os.utime(stale, (old, old))
    record_remembered_tools(SID, _grant({"toolName": TOOL}))
    assert not stale.exists()
    assert (root / SID / TOOL).exists()
    prune_remembered_tools(root)
    assert (root / SID).exists()


def test_malformed_json_is_noop(root: Path) -> None:
    record_remembered_tools(SID, "{not json")
    record_remembered_tools(SID, "[]")
    assert not root.exists()


def test_clear_removes_session_dir_and_keeps_others(root: Path) -> None:
    other = "cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd"
    record_remembered_tools(SID, _grant({"toolName": TOOL}))
    record_remembered_tools(other, _grant({"toolName": TOOL}))
    clear_remembered_tools(SID)
    assert not (root / SID).exists()
    assert (root / other / TOOL).exists()


@pytest.mark.parametrize("sid", ["../x", "conv_abc123", "", None])
def test_clear_bad_id_is_noop(root: Path, sid: object) -> None:
    record_remembered_tools(SID, _grant({"toolName": TOOL}))
    clear_remembered_tools(sid)
    assert (root / SID / TOOL).exists()


def test_clear_does_not_follow_symlinked_session_dir(root: Path, tmp_path: Path) -> None:
    victim = tmp_path / "victim"
    victim.mkdir()
    (victim / "keep").touch()
    root.mkdir()
    (root / SID).symlink_to(victim, target_is_directory=True)
    clear_remembered_tools(SID)
    assert (victim / "keep").exists()
    assert (root / SID).is_symlink()


def test_relative_env_values_are_ignored(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("AE_REMEMBERED_TOOLS_DIR", "relative/dir")
    monkeypatch.setenv("XDG_STATE_HOME", str(tmp_path / "state"))
    assert remembered_tools_dir() == tmp_path / "state" / "ae-remembered-tools"
    monkeypatch.setenv("XDG_STATE_HOME", "also/relative")
    assert remembered_tools_dir() == Path.home() / ".local" / "state" / "ae-remembered-tools"
