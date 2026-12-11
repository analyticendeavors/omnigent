"""Tests for the skills: none launch confinement and its check-file gate."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from omnigent.inner import ae_skills_none_env as mod


def _options() -> dict[str, object]:
    return {"env": {}, "extra_args": {"no-session-persistence": None}}


def _cli(tmp_path: Path, version: str = "2.1.341") -> str:
    package = tmp_path / "claude-code"
    (package / "bin").mkdir(parents=True)
    (package / "package.json").write_text(
        json.dumps({"name": "@anthropic-ai/claude-code", "version": version})
    )
    binary = package / "bin" / "claude.exe"
    binary.write_text("")
    return str(binary)


def test_none_sets_both_variables_and_strict_flag() -> None:
    options = _options()
    assert mod.apply(options, [], lambda: None, environ={}) is None
    assert options["env"] == {
        "CLAUDE_CODE_DISABLE_AUTO_MEMORY": "1",
        "ENABLE_CLAUDEAI_MCP_SERVERS": "false",
    }
    assert options["extra_args"] == {"no-session-persistence": None, "strict-mcp-config": None}


@pytest.mark.parametrize("sources", [None, ["user"], ["user", "project"]])
def test_all_and_lists_change_nothing(sources: list[str] | None, tmp_path: Path) -> None:
    options = _options()
    gated = {mod.CHECK_FILE_ENV: str(tmp_path / "missing")}
    assert mod.apply(options, sources, lambda: None, environ=gated) is None
    assert options == _options()


def test_existing_values_are_kept() -> None:
    options = _options()
    options["env"] = {"CLAUDE_CODE_DISABLE_AUTO_MEMORY": "0"}
    environ = {"ENABLE_CLAUDEAI_MCP_SERVERS": "true"}
    mod.apply(options, [], lambda: None, environ=environ)
    assert options["env"] == {"CLAUDE_CODE_DISABLE_AUTO_MEMORY": "0"}


def test_cli_identity_reads_the_package_version(tmp_path: Path) -> None:
    assert mod.cli_identity(_cli(tmp_path)) == "2.1.341"
    assert mod.cli_identity(None) == "bundled"
    assert mod.cli_identity(str(tmp_path / "nope")) == "missing"
    native = tmp_path / "versions" / "2.1.400"
    native.parent.mkdir()
    native.write_text("")
    assert mod.cli_identity(str(native)) == "2.1.400"
    other = tmp_path / "claude"
    other.write_text("x")
    assert mod.cli_identity(str(other)).startswith("size-1-mtime-")


@pytest.mark.parametrize(
    "content",
    [
        None,
        "stale at=2026-12-11T01:00:00Z\n",
        "fail cli=2.1.341 sdk={sdk} at=2026-12-11T01:00:00Z why=memory_paths\n",
        "ok cli=2.1.340 sdk={sdk} at=2026-12-11T01:00:00Z\n",
        "ok cli=2.1.341 sdk=0.0.1 at=2026-12-11T01:00:00Z\n",
        "",
    ],
)
def test_gate_refuses_unless_ok_for_this_pair(content: str | None, tmp_path: Path) -> None:
    check = tmp_path / "drafter-check"
    if content is not None:
        check.write_text(content.format(sdk=mod.sdk_version()))
    cli = _cli(tmp_path)
    environ = {mod.CHECK_FILE_ENV: str(check)}
    assert mod.apply(_options(), [], lambda: cli, environ=environ) == mod.REFUSAL


def test_gate_passes_ok_for_this_pair(tmp_path: Path) -> None:
    check = tmp_path / "drafter-check"
    check.write_text(f"ok cli=2.1.341 sdk={mod.sdk_version()} at=2026-12-11T01:00:00Z\n")
    cli = _cli(tmp_path)
    assert mod.apply(_options(), [], lambda: cli, environ={mod.CHECK_FILE_ENV: str(check)}) is None


def test_gate_off_when_variable_unset_never_looks_up_the_cli() -> None:
    def boom() -> str:
        raise AssertionError("the CLI lookup must not run without the check file")

    assert mod.apply(_options(), [], boom, environ={}) is None


@pytest.mark.asyncio
async def test_executor_refuses_the_turn(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from omnigent.inner import claude_sdk_executor as ex
    from omnigent.inner.executor import ExecutorError

    monkeypatch.setenv(mod.CHECK_FILE_ENV, str(tmp_path / "missing"))
    executor = ex.ClaudeSDKExecutor(cwd=str(tmp_path), skills_filter="none")
    events = [e async for e in executor.run_turn([{"role": "user", "content": "hi"}], [], "")]
    assert [type(e) for e in events] == [ExecutorError]
    assert events[0].message == mod.REFUSAL
