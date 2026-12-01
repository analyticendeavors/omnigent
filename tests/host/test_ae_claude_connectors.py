"""The connectors probe names, sources and statuses only, from a throwaway claude."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
from pathlib import Path

import pytest

from omnigent.host import ae_claude_connectors as probe_module
from omnigent.host.ae_claude_connectors import HostClaudeConnectors, sanitize

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="the fake claude needs a shebang")

_TOKEN = "made-up-token-value"
_SERVERS = [
    {
        "name": "claude.ai example",
        "status": "needs-auth",
        "scope": "claudeai",
        "config": {"url": "https://example.invalid/private"},
        "error": "private error",
    },
    {"name": "local-docs", "status": "connected", "scope": "user", "tools": [{"name": "x"}]},
]
_FAKE = """#!{python}
import json, os, subprocess, sys, time
from pathlib import Path
out = Path({out!r})
mode = json.loads((out / "mode.json").read_text())
with (out / "runs.jsonl").open("a") as runs:
    runs.write(json.dumps({{"argv": sys.argv[1:], "env": sorted(os.environ),
        "token": os.environ.get("CLAUDE_CODE_OAUTH_TOKEN"), "cwd": os.getcwd()}}) + "\\n")
if mode.get("hang"):
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    (out / "child.pid").write_text(str(child.pid))
    time.sleep(60)
for line in sys.stdin:
    message = json.loads(line)
    subtype = message["request"]["subtype"]
    if subtype == "initialize":
        body = {{"account": mode["account"]}}
    else:
        body = {{"mcpServers": mode["servers"]}}
    print(json.dumps({{"type": "system", "subtype": "noise"}}))
    print(json.dumps({{"type": "control_response", "response": {{"subtype": "success",
        "request_id": message["request_id"], "response": body}}}}), flush=True)
"""


class _Fake:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.active = ""
        self.set()

    def set(self, **mode: object) -> None:
        mode.setdefault("account", {"email": "someone@example.invalid", "tokenSource": "oauth"})
        mode.setdefault("servers", _SERVERS)
        (self.root / "mode.json").write_text(json.dumps(mode))

    def runs(self) -> list[dict]:
        path = self.root / "runs.jsonl"
        return [json.loads(x) for x in path.read_text().splitlines()] if path.exists() else []


@pytest.fixture
def fake(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> _Fake:
    script = tmp_path / "claude"
    script.write_text(_FAKE.format(python=sys.executable, out=str(tmp_path)))
    script.chmod(0o755)
    state = _Fake(tmp_path)
    monkeypatch.setenv("OMNIGENT_CLAUDE_PATH", str(script))
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    monkeypatch.setenv("CLAUDECODE", "1")
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "inherited")
    monkeypatch.setattr(probe_module, "POLL_SECONDS", 0.01)

    def account() -> tuple[str, dict[str, str]]:
        kind = "token" if state.active else "cli_login"
        return state.active, {"label": state.active or "Claude Code login", "kind": kind}

    monkeypatch.setattr(probe_module, "_account", account)
    monkeypatch.setattr(
        probe_module,
        "_account_env",
        lambda: {"CLAUDE_CODE_OAUTH_TOKEN": _TOKEN} if state.active else {},
    )
    return state


def test_sanitize_maps_statuses_and_drops_everything_else() -> None:
    statuses = ["connected", "needs-auth", "failed", "pending", "something-new", None]
    rows, truncated = sanitize(
        [{"name": f"s{i}", "status": s, "url": "private"} for i, s in enumerate(statuses)]
        + [{"name": "off", "status": "disabled"}, {"name": 4}, {"name": "\x00\n"}, "junk"]
    )
    assert [r["status"] for r in rows] == [
        "connected",
        "needs_sign_in",
        "failed",
        "failed",
        "failed",
        "failed",
    ]
    assert all(set(r) == {"name", "source", "status"} for r in rows)
    assert not truncated


def test_sanitize_sources_and_caps() -> None:
    rows, _ = sanitize(
        [
            {"name": "a\x1b" + "b" * 200, "status": "connected", "scope": "claudeai"},
            {"name": "c", "status": "connected", "scope": "user"},
        ]
    )
    assert rows[0]["name"] == "a" + "b" * 119
    assert [r["source"] for r in rows] == ["claude_account", "this_machine"]
    many = [{"name": str(i), "status": "connected"} for i in range(201)]
    assert len(sanitize(many)[0]) == 200
    assert sanitize(many)[1]
    assert not sanitize(many[:200])[1]


async def test_probe_uses_fixed_argv_and_a_clean_environment(fake: _Fake) -> None:
    result = await HostClaudeConnectors().probe()
    assert result["state"] == "ok"
    assert result["connectors"] == [
        {"name": "claude.ai example", "source": "claude_account", "status": "needs_sign_in"},
        {"name": "local-docs", "source": "this_machine", "status": "connected"},
    ]
    assert "private" not in json.dumps(result)
    assert "example.invalid" not in json.dumps(result)
    (run,) = fake.runs()
    assert run["argv"] == list(probe_module._ARGS)
    assert "CLAUDECODE" not in run["env"]
    assert "CLAUDE_CODE_SESSION_ID" not in run["env"]
    assert "OMNIGENT_CLAUDE_PATH" not in run["env"]
    assert Path(run["cwd"]) == fake.root / "cache" / "omnigent" / "ae-claude-connectors"
    assert not list(Path(run["cwd"]).iterdir())


async def test_a_token_reaches_only_the_child(
    fake: _Fake, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    fake.active = "Backup"
    fake.set(servers=_SERVERS[1:])
    result = await HostClaudeConnectors().probe()
    assert fake.runs()[0]["token"] == _TOKEN
    assert result["account"] == {"label": "Backup", "kind": "token"}
    assert result["account_connectors_readable"] is False
    assert _TOKEN not in json.dumps(result)
    assert _TOKEN not in caplog.text


@pytest.mark.parametrize("account", [{"tokenSource": "none", "apiProvider": "firstParty"}, None])
async def test_signed_out(fake: _Fake, account: object) -> None:
    fake.set(account=account)
    result = await HostClaudeConnectors().probe()
    assert (result["state"], result["connectors"]) == ("not_signed_in", [])


async def test_unavailable_account_starts_nothing(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail() -> dict[str, str]:
        raise RuntimeError(_TOKEN)

    monkeypatch.setattr(probe_module, "_account_env", fail)
    result = await HostClaudeConnectors().probe()
    assert result["state"] == "account_unavailable"
    assert _TOKEN not in json.dumps(result)
    assert not fake.runs()


async def test_a_server_stuck_pending_is_reported_as_failed(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(probe_module, "PROBE_TIMEOUT_SECONDS", 2.0)
    fake.set(servers=[{"name": "slow", "status": "pending"}])
    result = await HostClaudeConnectors().probe()
    assert result["connectors"][0]["status"] == "failed"


def _alive(pid: int) -> bool:
    """A zombie waiting for its new parent to reap it counts as dead."""
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    stat = Path(f"/proc/{pid}/stat")
    return not stat.exists() or stat.read_text().rsplit(")", 1)[1].split()[0] != "Z"


async def test_timeout_kills_the_process_group(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(probe_module, "PROBE_TIMEOUT_SECONDS", 2.0)
    fake.set(hang=True)
    host = HostClaudeConnectors()
    with pytest.raises(TimeoutError):
        await host.probe()
    pid = int((fake.root / "child.pid").read_text())
    for _ in range(100):
        if not _alive(pid):
            break
        await asyncio.sleep(0.05)
    assert not _alive(pid)
    assert not host._cache


async def test_cache_single_flight_and_refresh_floor(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = [1000.0]
    monkeypatch.setattr(probe_module.time, "monotonic", lambda: now[0])
    # asyncio's clock is time.monotonic too, so stand in for the child.
    asked: list[str] = []

    async def ask(binary: str, env: dict[str, str]) -> tuple[bool, list]:
        asked.append(env.get("CLAUDE_CODE_OAUTH_TOKEN", ""))
        await asyncio.sleep(0)
        return True, _SERVERS

    monkeypatch.setattr(probe_module, "_ask_claude", ask)
    host = HostClaudeConnectors()
    first, second = await asyncio.gather(host.probe(), host.probe(refresh=True))
    assert first is second and len(asked) == 1
    now[0] += 29
    await host.probe(refresh=True)
    assert len(asked) == 1
    now[0] += 2
    await host.probe()
    assert len(asked) == 1
    await host.probe(refresh=True)
    assert len(asked) == 2
    now[0] += 301
    await host.probe()
    assert len(asked) == 3
    fake.active = "Backup"
    await host.probe()
    assert asked[-1] == _TOKEN and len(asked) == 4


async def test_joined_callers_share_one_failure(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked: list[int] = []

    async def ask(binary: str, env: dict[str, str]) -> tuple[bool, list]:
        asked.append(1)
        await asyncio.sleep(0.05)
        raise ValueError("Claude stopped early")

    monkeypatch.setattr(probe_module, "_ask_claude", ask)
    host = HostClaudeConnectors()
    results = await asyncio.gather(host.probe(), host.probe(), return_exceptions=True)
    assert [type(r) for r in results] == [ValueError, ValueError]
    assert len(asked) == 1
