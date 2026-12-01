"""The connectors probe names, sources and statuses only, from a throwaway claude."""

from __future__ import annotations

import asyncio
import gc
import json
import logging
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

from omnigent.host import ae_claude_connectors as probe_module
from omnigent.host.ae_claude_connectors import HostClaudeConnectors, sanitize
from omnigent.host.connect import HostProcess
from omnigent.host.frames import (
    HostAeClaudeConnectorsFrame,
    HostAeClaudeConnectorsResultFrame,
    encode_host_frame,
)
from omnigent.onboarding import claude_accounts
from omnigent.onboarding.claude_accounts import CLAUDE_PROVIDER_ENV_KEYS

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
(out / "cwd.json").write_text(json.dumps(sorted(os.listdir("."))))
if mode.get("hang"):
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    (out / "child.pid").write_text(str(child.pid))
    time.sleep(60)
for line in sys.stdin:
    message = json.loads(line)
    subtype = message["request"]["subtype"]
    if subtype == "initialize":
        account = mode["account"]
        if "account_without_token" in mode and "CLAUDE_CODE_OAUTH_TOKEN" not in os.environ:
            account = mode["account_without_token"]
        body = {{"account": account}}
    else:
        polls = int(message["request_id"]) - 1
        late = mode.get("late", []) if polls >= mode.get("late_from", 0) else []
        body = {{"mcpServers": mode["servers"] + late}}
    print(json.dumps({{"type": "system", "subtype": "noise"}}))
    print(json.dumps({{"type": "control_response", "response": {{"subtype": "success",
        "request_id": message["request_id"], "response": body}}}}), flush=True)
"""


class _Fake:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.active = ""
        self.fallback = False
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

    def snapshot() -> probe_module._Snapshot:
        kind = "token" if state.active else "cli_login"
        account = {"label": state.active or "Claude Code login", "kind": kind}
        env = {"CLAUDE_CODE_OAUTH_TOKEN": _TOKEN} if state.active else {}
        return probe_module._Snapshot(state.active, account, env, state.fallback)

    monkeypatch.setattr(probe_module, "_snapshot", snapshot)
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


_SIGNED_OUT = {"tokenSource": "none", "apiProvider": "firstParty"}


async def test_default_login_is_read_without_the_host_token(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", _TOKEN)
    fake.fallback = True
    result = await HostClaudeConnectors().probe()
    (run,) = fake.runs()
    assert run["token"] is None
    assert result["state"] == "ok"
    assert result["account"] == {"label": "Claude Code login", "kind": "cli_login"}
    assert result["account_connectors_readable"] is True
    assert result["connectors"][0]["source"] == "claude_account"
    assert _TOKEN not in json.dumps(result)


async def test_host_token_is_the_fallback_when_the_default_login_is_signed_out(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", _TOKEN)
    fake.fallback = True
    fake.set(account_without_token=_SIGNED_OUT, servers=_SERVERS[1:])
    result = await HostClaudeConnectors().probe()
    assert [run["token"] for run in fake.runs()] == [None, _TOKEN]
    assert result["state"] == "ok"
    assert result["account"] == {"label": "Claude Code login", "kind": "token"}
    assert result["account_connectors_readable"] is False
    assert _TOKEN not in json.dumps(result)


async def test_both_reads_signed_out(fake: _Fake, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", _TOKEN)
    fake.fallback = True
    fake.set(account=_SIGNED_OUT)
    result = await HostClaudeConnectors().probe()
    assert [run["token"] for run in fake.runs()] == [None, _TOKEN]
    assert (result["state"], result["connectors"]) == ("not_signed_in", [])


@pytest.mark.parametrize("account", [_SIGNED_OUT, None])
async def test_signed_out(fake: _Fake, account: object) -> None:
    fake.set(account=account)
    result = await HostClaudeConnectors().probe()
    assert (result["state"], result["connectors"]) == ("not_signed_in", [])
    assert len(fake.runs()) == 1


async def test_a_failed_first_read_is_not_followed_by_a_second(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", _TOKEN)
    monkeypatch.setattr(probe_module, "PROBE_TIMEOUT_SECONDS", 1.0)
    fake.fallback = True
    fake.set(hang=True)
    with pytest.raises(TimeoutError):
        await HostClaudeConnectors().probe()
    assert len(fake.runs()) == 1


async def test_the_second_read_gets_only_the_time_left(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake.fallback = True
    timeouts: list[float] = []

    async def ask(binary: str, env: dict[str, str], *, timeout: float = 25.0) -> tuple[bool, list]:
        timeouts.append(timeout)
        await asyncio.sleep(0.2)
        return False, []

    monkeypatch.setattr(probe_module, "_ask_claude", ask)
    await HostClaudeConnectors().probe()
    assert len(timeouts) == 2
    assert 1.0 <= timeouts[1] < timeouts[0]


async def test_a_fallback_answer_goes_stale_sooner(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = [1000.0]
    monkeypatch.setattr(probe_module.time, "monotonic", lambda: now[0])
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", _TOKEN)
    fake.fallback = True
    asked: list[bool] = []
    signed_in_without_token = [False]

    async def ask(binary: str, env: dict[str, str], *, timeout: float = 25.0) -> tuple[bool, list]:
        has_token = "CLAUDE_CODE_OAUTH_TOKEN" in env
        asked.append(has_token)
        return has_token or signed_in_without_token[0], _SERVERS

    monkeypatch.setattr(probe_module, "_ask_claude", ask)
    host = HostClaudeConnectors()
    await host.probe()
    assert asked == [False, True]
    now[0] += 29
    await host.probe()
    assert len(asked) == 2
    now[0] += 2
    signed_in_without_token[0] = True
    result = await host.probe()
    assert len(asked) == 3 and result["account"]["kind"] == "cli_login"
    # A default-login answer is still served from the cache.
    now[0] += 60
    await host.probe()
    assert len(asked) == 3


async def test_unavailable_account_starts_nothing(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        probe_module,
        "_snapshot",
        lambda: probe_module._Snapshot("Backup", {"label": "Backup", "kind": "cli_login"}, None),
    )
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


async def test_a_late_server_is_not_missed(fake: _Fake) -> None:
    late = {"name": "claude.ai late", "status": "connected", "scope": "claudeai"}
    # It joins on the poll that would otherwise be the last.
    fake.set(late=[late], late_from=probe_module.MIN_POLLS)
    result = await HostClaudeConnectors().probe()
    assert [r["name"] for r in result["connectors"]][-1] == "claude.ai late"


@pytest.mark.parametrize("planted", ["files", "symlink", "file"])
async def test_the_probe_folder_is_emptied_before_each_read(fake: _Fake, planted: str) -> None:
    path = fake.root / "cache" / "omnigent" / "ae-claude-connectors"
    outside = fake.root / "outside"
    outside.mkdir()
    (outside / "keep").write_text("keep")
    path.parent.mkdir(parents=True)
    if planted == "files":
        (path / ".claude").mkdir(parents=True)
        (path / ".claude" / "settings.json").write_text("{}")
        (path / ".mcp.json").write_text("{}")
        (path / "link").symlink_to(outside)
        path.chmod(0o755)
    elif planted == "symlink":
        path.symlink_to(outside)
    else:
        path.write_text("not a folder")
    await HostClaudeConnectors().probe()
    assert json.loads((fake.root / "cwd.json").read_text()) == []
    assert not path.is_symlink() and path.stat().st_mode & 0o777 == 0o700
    assert (outside / "keep").read_text() == "keep"


async def test_a_failed_folder_clean_up_sends_only_a_fixed_failure(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> Path:
        raise OSError("private folder detail")

    monkeypatch.setattr(probe_module, "_cwd", broken)
    host = SimpleNamespace(_ae_claude_connectors=HostClaudeConnectors())
    frame = HostAeClaudeConnectorsFrame(request_id="r1")
    reply = await HostProcess._handle_ae_claude_connectors(host, frame)
    assert reply == HostAeClaudeConnectorsResultFrame(request_id="r1", status="failed")
    assert "private folder detail" not in encode_host_frame(reply)
    assert fake.runs() == []


def test_child_environment_prefers_the_account_over_ambient_values(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "ambient")
    env = probe_module._child_env({"CLAUDE_CODE_OAUTH_TOKEN": "x"})
    assert env["CLAUDE_CODE_OAUTH_TOKEN"] == "x"
    env = probe_module._child_env({"CLAUDE_CODE_OAUTH_TOKEN": "x"}, ambient_token=False)
    assert env["CLAUDE_CODE_OAUTH_TOKEN"] == "x"


def test_child_environment_can_leave_out_the_host_token(monkeypatch: pytest.MonkeyPatch) -> None:
    for key in (*CLAUDE_PROVIDER_ENV_KEYS, "CLAUDE_CODE_OAUTH_TOKEN"):
        monkeypatch.setenv(key, "set")
    env = probe_module._child_env({}, ambient_token=False)
    assert "CLAUDE_CODE_OAUTH_TOKEN" not in env
    assert all(env[key] == "set" for key in CLAUDE_PROVIDER_ENV_KEYS)


def test_child_environment_keeps_how_claude_signs_in(monkeypatch: pytest.MonkeyPatch) -> None:
    kept = (*CLAUDE_PROVIDER_ENV_KEYS, "CLAUDE_CODE_OAUTH_TOKEN")
    for key in (*kept, "CLAUDE_CODE_ENTRYPOINT", "CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT"):
        monkeypatch.setenv(key, "set")
    env = probe_module._child_env({})
    assert all(env[key] == "set" for key in kept)
    assert not {"CLAUDE_CODE_ENTRYPOINT", "CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT"} & set(env)


@pytest.mark.parametrize(
    "active,provider,ambient,label,kind,usable,fallback",
    [
        ("", False, False, "Claude Code login", "cli_login", True, False),
        ("", False, True, "Claude Code login", "cli_login", True, True),
        ("Backup", False, False, "Backup label", "token", True, False),
        ("Backup", True, False, "Claude Code login", "cli_login", True, False),
        ("Gone", False, False, "Gone label", "cli_login", False, False),
    ],
)
def test_snapshot_says_what_the_child_will_use(
    monkeypatch: pytest.MonkeyPatch,
    active: str,
    provider: bool,
    ambient: bool,
    label: str,
    kind: str,
    usable: bool,
    fallback: bool,
) -> None:
    for key in (*CLAUDE_PROVIDER_ENV_KEYS, "CLAUDE_CODE_OAUTH_TOKEN"):
        monkeypatch.delenv(key, raising=False)
    if provider:
        monkeypatch.setenv("CLAUDE_CODE_USE_BEDROCK", "1")
    if ambient:
        monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", _TOKEN)
    reads: list[str] = []

    def read() -> dict:
        # A switch right after the first read must change nothing.
        reads.append(active if not reads else "Switched")
        return {"active": reads[-1], "accounts": ["Backup", "Switched"]}

    monkeypatch.setattr(claude_accounts, "_read", read)
    monkeypatch.setattr(claude_accounts, "is_shared", lambda name: False)
    monkeypatch.setattr(claude_accounts, "account_label", lambda name: f"{name} label")
    monkeypatch.setattr(claude_accounts.secrets, "load_secret", lambda key: f"{_TOKEN}:{key}")
    snapshot = probe_module._snapshot()
    assert snapshot.name == active
    assert snapshot.account == {"label": label, "kind": kind}
    assert (snapshot.env is not None) is usable
    assert snapshot.fallback is fallback
    if active == "Backup" and not provider:
        assert snapshot.env["CLAUDE_CODE_OAUTH_TOKEN"].endswith("claude-oauth-Backup")


@pytest.mark.parametrize("state", ["ok", "not_signed_in", "account_unavailable"])
async def test_bad_news_is_cached_briefly(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch, state: str
) -> None:
    now = [1000.0]
    monkeypatch.setattr(probe_module.time, "monotonic", lambda: now[0])
    host = HostClaudeConnectors()
    reads: list[int] = []

    async def read_once(snapshot: object) -> dict:
        reads.append(1)
        return {"state": state}

    monkeypatch.setattr(host, "_read_once", read_once)
    await host.probe()
    now[0] += 29
    await host.probe()
    assert len(reads) == 1
    now[0] += 2
    await host.probe()
    assert len(reads) == (1 if state == "ok" else 2)
    now[0] += 301
    await host.probe()
    assert len(reads) == (2 if state == "ok" else 3)


async def test_a_failure_nobody_waited_for_is_read(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    started, release = asyncio.Event(), asyncio.Event()

    async def ask(binary: str, env: dict[str, str]) -> tuple[bool, list]:
        started.set()
        await release.wait()
        raise ValueError("synthetic-private-error")

    monkeypatch.setattr(probe_module, "_ask_claude", ask)
    unread: list[dict] = []
    loop = asyncio.get_running_loop()
    previous = loop.get_exception_handler()
    loop.set_exception_handler(lambda _loop, context: unread.append(context))
    try:
        host = HostClaudeConnectors()
        caller = asyncio.create_task(host.probe())
        await started.wait()
        caller.cancel()
        with pytest.raises(asyncio.CancelledError):
            await caller
        release.set()
        assert host._flight is not None
        await asyncio.wait([host._flight[1]])
        host._flight = None
        gc.collect()
        assert not unread
    finally:
        loop.set_exception_handler(previous)
