"""Signing a server in from the UI: a fake ``claude mcp login`` in a real pseudo-terminal."""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

from omnigent.host import ae_claude_connectors as probe_module
from omnigent.host import ae_mcp_login as login_module
from omnigent.host.ae_mcp_login import (
    HostMcpLogin,
    find_link,
    parse_callback,
    parse_link,
    resolve_name,
)
from omnigent.host.connect import HostProcess
from omnigent.host.frames import (
    HostAeMcpLoginFrame,
    HostAeMcpLoginResultFrame,
    decode_host_frame,
    encode_host_frame,
)

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="needs a POSIX terminal")

_PORT = 54321
_STATE = "made-up-state_123"
_LINK = (
    "https://auth.example.com/authorize?response_type=code&client_id=abc"
    f"&redirect_uri=http%3A%2F%2Flocalhost%3A{_PORT}%2Fcallback&state={_STATE}"
)
_SECRET = "terminal-only-detail"
_SERVERS = [
    {"name": "example-docs", "status": "needs-auth", "scope": "user"},
    {"name": "claude.ai example", "status": "needs-auth", "scope": "claudeai"},
    {"name": "example-ok", "status": "connected", "scope": "user"},
]
# Prints like the CLI: colours, the link, the prompt; then reads one line.
_FAKE = """#!{python}
import json, os, sys
from pathlib import Path
out = Path({out!r})
mode = json.loads((out / "mode.json").read_text())
(out / "argv.json").write_text(json.dumps({{"argv": sys.argv[1:], "cwd": os.getcwd(),
    "env": sorted(os.environ), "tty": os.isatty(0), "pid": os.getpid()}}))
if mode.get("slow"):
    import time
    time.sleep(30)
print("\\x1b[1mOpen this link to sign in ({secret}):\\x1b[0m", flush=True)
if not mode.get("no_link"):
    print("\\x1b[36m" + mode["link"] + "\\x1b[39m", flush=True)
if mode.get("exit_early"):
    sys.exit(3)
sys.stdout.write("Or paste the redirect URL here: ")
sys.stdout.flush()
line = sys.stdin.readline()
(out / "pasted.txt").write_text(line)
if mode.get("fail"):
    print("\\x1b[31mError: token exchange failed {secret}\\x1b[39m", flush=True)
    sys.exit(1)
if not mode.get("quiet"):
    print('Authenticated with "' + sys.argv[-1] + '"', flush=True)
"""


class _Fake:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.servers: list = list(_SERVERS)
        self.set()

    def set(self, **mode: object) -> None:
        mode.setdefault("link", _LINK)
        (self.root / "mode.json").write_text(json.dumps(mode))

    def call(self) -> dict | None:
        path = self.root / "argv.json"
        return json.loads(path.read_text()) if path.exists() else None

    def pasted(self) -> str | None:
        path = self.root / "pasted.txt"
        return path.read_text() if path.exists() else None


@pytest.fixture
def fake(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> _Fake:
    script = tmp_path / "claude"
    script.write_text(_FAKE.format(python=sys.executable, out=str(tmp_path), secret=_SECRET))
    script.chmod(0o755)
    state = _Fake(tmp_path)
    monkeypatch.setenv("OMNIGENT_CLAUDE_PATH", str(script))
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    monkeypatch.setenv("CLAUDECODE", "1")
    monkeypatch.setattr(
        probe_module,
        "_snapshot",
        lambda: probe_module._Snapshot("", {"label": "x", "kind": "cli_login"}, {}),
    )

    async def servers(binary: str, env: dict[str, str]) -> tuple[bool, list]:
        return True, state.servers

    monkeypatch.setattr(login_module, "_list_servers", servers)
    return state


def _callback(code: str = "abc-123", state: str = _STATE, port: int = _PORT) -> str:
    return f"http://localhost:{port}/callback?code={code}&state={state}"


async def _started(login: HostMcpLogin) -> str:
    result = await login.start("example-docs")
    assert result["status"] == "started", result
    return result["run_id"]


async def test_sign_in_end_to_end(fake: _Fake) -> None:
    login = HostMcpLogin()
    result = await login.start("example-docs")
    assert result == {
        "status": "started",
        "run_id": result["run_id"],
        "link": _LINK,
        "expires_in": 600,
    }
    call = fake.call()
    assert call["argv"] == ["mcp", "login", "--no-browser", "--", "example-docs"]
    assert call["cwd"] == str(fake.root / "cache" / "omnigent" / "ae-claude-connectors")
    assert call["tty"] is True
    assert "CLAUDECODE" not in call["env"]
    # Extra parameters are dropped: the host types an address it builds itself.
    done = await login.paste(result["run_id"], _callback() + "&extra=x%0D")
    assert done == {"status": "connected"}
    assert fake.pasted() == f"http://localhost:{_PORT}/callback?code=abc-123&state={_STATE}\n"
    assert login._run is None
    assert _SECRET not in json.dumps([result, done])


@pytest.mark.parametrize(
    "paste",
    [
        _callback() + "\r",
        _callback() + "\rsecond line",
        "\x1b[2~" + _callback(),
        _callback().replace("abc", "a\x03bc"),
        _callback().replace("abc", "a\x1abc"),
        "\t" + _callback(),
        _callback() + " ",
        _callback().replace("abc", "a\x7fbc"),
        _callback().replace("abc", "a bc"),
        _callback().replace("abc", "abc\x00"),
    ],
)
async def test_control_characters_and_whitespace_are_refused(fake: _Fake, paste: str) -> None:
    login = HostMcpLogin()
    run_id = await _started(login)
    assert await login.paste(run_id, paste) == {"status": "invalid"}
    assert fake.pasted() is None
    assert login._run is not None and login._run.process.returncode is None
    await login.close()


@pytest.mark.parametrize(
    "paste,status",
    [
        (_callback(state="other-state"), "mismatch"),
        (_callback(port=_PORT + 1), "mismatch"),
        (_callback() + f"&state={_STATE}", "mismatch"),
        (f"http://localhost:{_PORT}/callback?code=x", "mismatch"),
        (f"http://localhost:{_PORT}/callback?error=access_denied&state={_STATE}", "denied"),
        (_callback(code="x" * 2049), "invalid"),
        (_callback() + "&code=two", "invalid"),
        (_callback().replace("http:", "https:"), "invalid"),
        (_callback().replace("localhost", "evil.example.com"), "invalid"),
        (_callback().replace("/callback", "/other"), "invalid"),
        ("not a url", "invalid"),
        ("", "invalid"),
    ],
)
async def test_a_wrong_paste_keeps_the_run(fake: _Fake, paste: str, status: str) -> None:
    login = HostMcpLogin()
    run_id = await _started(login)
    assert await login.paste(run_id, paste) == {"status": status}
    assert fake.pasted() is None
    # The right address still works afterwards.
    assert await login.paste(run_id, _callback()) == {"status": "connected"}


def test_code_is_quoted_when_typed_back() -> None:
    assert parse_callback(_callback(code="a%20b%26c"), _PORT, _STATE) == ("ok", "a b&c")


async def test_a_plus_in_the_code_is_kept(fake: _Fake) -> None:
    # parse_qs would turn a raw "+" into a space; the provider's code must arrive as sent.
    assert parse_callback(_callback(code="ab+cd"), _PORT, _STATE) == ("ok", "ab+cd")
    login = HostMcpLogin()
    run_id = await _started(login)
    assert await login.paste(run_id, _callback(code="ab+cd")) == {"status": "connected"}
    assert "?code=ab%2Bcd&" in fake.pasted()


@pytest.mark.parametrize(
    "query", ["code&state=" + _STATE, "=x&code=a&state=" + _STATE, "code=%ff&state=" + _STATE]
)
def test_a_malformed_query_is_invalid(query: str) -> None:
    text = f"http://localhost:{_PORT}/callback?{query}"
    assert parse_callback(text, _PORT, _STATE)[0] in ("invalid", "mismatch")


@pytest.mark.parametrize(
    "link",
    [
        _LINK.replace("https:", "http:"),
        "javascript:alert(1)//?redirect_uri=http://localhost:1/callback&state=s",
        _LINK.replace("https://", "https://user:pw@"),
        _LINK.replace("authorize", "author ize"),
        _LINK + "\x1b",
        _LINK.replace("localhost", "evil.example.com"),
        _LINK.replace("%2Fcallback", "%2Fother"),
        _LINK.replace(f"&state={_STATE}", ""),
        _LINK.replace(f"%3A{_PORT}", ""),
    ],
)
def test_unsafe_links_are_refused(link: str) -> None:
    assert parse_link(link) is None


def test_the_last_redirect_and_state_count() -> None:
    hostile = (
        "https://auth.example.com/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1%2Fcallback"
        "&state=theirs&x=1"
    )
    found = find_link(
        (
            hostile + f"&redirect_uri=http%3A%2F%2Flocalhost%3A{_PORT}%2Fcallback&state={_STATE}"
        ).encode()
    )
    assert found is not None and found[1:] == (_PORT, _STATE)


@pytest.mark.parametrize("mode", [{"link": _LINK.replace("https:", "http:")}, {"no_link": True}])
async def test_start_fails_without_a_safe_link(
    fake: _Fake, mode: dict, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(login_module, "LINK_SECONDS", 1.0)
    fake.set(**mode)
    login = HostMcpLogin()
    assert await login.start("example-docs") == {"status": "failed"}
    assert login._run is None


async def test_start_fails_when_the_cli_exits_early(fake: _Fake) -> None:
    fake.set(exit_early=True)
    assert await HostMcpLogin().start("example-docs") == {"status": "failed"}


@pytest.mark.parametrize(
    "name,servers",
    [
        ("claude.ai example", _SERVERS),
        ("example-ok", _SERVERS),
        ("missing", _SERVERS),
        # Two raw names that show as one: refused, never guessed.
        (
            "example-docs",
            [*_SERVERS, {"name": "example-\x00docs", "status": "needs-auth", "scope": "user"}],
        ),
        (
            "example-docs",
            [*_SERVERS, {"name": "example-docs", "status": "needs-auth", "scope": "claudeai"}],
        ),
    ],
)
async def test_only_one_local_server_waiting_for_sign_in_is_eligible(
    fake: _Fake, name: str, servers: list
) -> None:
    fake.servers = servers
    assert await HostMcpLogin().start(name) == {"status": "not_eligible"}
    assert fake.call() is None


async def test_an_ineligible_start_keeps_the_open_sign_in(fake: _Fake) -> None:
    login = HostMcpLogin()
    run_id = await _started(login)
    assert await login.start("missing") == {"status": "not_eligible"}
    assert await login.paste(run_id, _callback()) == {"status": "connected"}


async def test_a_cancelled_start_ends_the_child(fake: _Fake) -> None:
    fake.set(slow=True)
    login = HostMcpLogin()
    task = asyncio.create_task(login.start("example-docs"))
    for _ in range(100):
        if fake.call():
            break
        await asyncio.sleep(0.05)
    pid = fake.call()["pid"]
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    with pytest.raises(ProcessLookupError):
        os.kill(pid, 0)
    assert login._run is None
    await login.close()


def test_the_module_loads_where_there_is_no_terminal() -> None:
    # Windows has no fcntl, pty or termios: every host imports this module.
    script = (
        "import asyncio, sys\n"
        "for name in ('fcntl', 'pty', 'termios'):\n"
        "    sys.modules[name] = None\n"
        "from omnigent.host.ae_mcp_login import HostMcpLogin\n"
        "print(asyncio.run(HostMcpLogin().start('example-docs')))\n"
    )
    done = subprocess.run(
        [sys.executable, "-c", script], capture_output=True, text=True, timeout=60, check=False
    )
    assert done.returncode == 0, done.stderr[-2000:]
    assert done.stdout.strip() == "{'status': 'unavailable'}"


def test_resolve_name_maps_back_to_the_raw_name() -> None:
    raw = "example\x1b-docs"
    assert resolve_name("example-docs", [{"name": raw, "status": "needs-auth"}]) == raw


async def test_no_claude_or_no_account_starts_nothing(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(probe_module, "_snapshot", lambda: probe_module._Snapshot("", {}, None))
    assert await HostMcpLogin().start("example-docs") == {"status": "unavailable"}
    assert fake.call() is None


@pytest.mark.parametrize("run_id", ["", "wrong-run-id-value-x"])
async def test_a_missing_or_wrong_run_id_finds_nothing(fake: _Fake, run_id: str) -> None:
    login = HostMcpLogin()
    await _started(login)
    assert await login.paste(run_id, _callback()) == {"status": "expired"}
    assert await login.cancel(run_id) == {"status": "cancelled"}
    assert login._run is not None
    await login.close()


async def test_cancel_ends_the_run(fake: _Fake) -> None:
    login = HostMcpLogin()
    run_id = await _started(login)
    run = login._run
    assert await login.cancel(run_id) == {"status": "cancelled"}
    assert login._run is None and run.process.returncode is not None
    assert not run.output
    assert await login.paste(run_id, _callback()) == {"status": "expired"}


async def test_a_new_start_ends_the_one_before(fake: _Fake) -> None:
    login = HostMcpLogin()
    first = await _started(login)
    old = login._run
    second = await _started(login)
    assert first != second and old.process.returncode is not None
    assert await login.paste(first, _callback()) == {"status": "expired"}
    await login.close()


async def test_the_run_expires(fake: _Fake, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(login_module, "LOGIN_SECONDS", 0.3)
    login = HostMcpLogin()
    run_id = await _started(login)
    run = login._run
    await asyncio.sleep(0.6)
    assert login._run is None and run.process.returncode is not None
    assert await login.paste(run_id, _callback()) == {"status": "expired"}


async def test_exit_zero_is_success_whatever_it_prints(fake: _Fake) -> None:
    fake.set(quiet=True)
    login = HostMcpLogin()
    run_id = await _started(login)
    assert await login.paste(run_id, _callback()) == {"status": "connected"}


async def test_a_failed_exchange_says_only_failed(fake: _Fake) -> None:
    fake.set(fail=True)
    login = HostMcpLogin()
    run_id = await _started(login)
    result = await login.paste(run_id, _callback())
    assert result == {"status": "failed"}
    assert _SECRET not in json.dumps(result) and login._run is None


async def test_host_shutdown_ends_the_run(fake: _Fake) -> None:
    login = HostMcpLogin()
    await _started(login)
    run = login._run
    await login.close()
    assert run.process.returncode is not None and run.closed
    with pytest.raises(OSError):
        os.fstat(run.master)


async def test_the_host_handler_sends_fixed_statuses(
    fake: _Fake, monkeypatch: pytest.MonkeyPatch
) -> None:
    host = SimpleNamespace(_ae_mcp_login=HostMcpLogin())
    frame = HostAeMcpLoginFrame("r1", action="start", name="example-docs")
    reply = await HostProcess._handle_ae_mcp_login(host, frame)
    assert reply.status == "started" and reply.link == _LINK
    finish = HostAeMcpLoginFrame("r2", action="finish", run_id=reply.run_id, callback=_callback())
    assert await HostProcess._handle_ae_mcp_login(host, finish) == HostAeMcpLoginResultFrame(
        "r2", status="connected"
    )
    assert await HostProcess._handle_ae_mcp_login(
        host, HostAeMcpLoginFrame("r3", action="other")
    ) == HostAeMcpLoginResultFrame("r3", status="failed")

    async def broken(name: str) -> dict:
        raise RuntimeError(_SECRET)

    monkeypatch.setattr(host._ae_mcp_login, "start", broken)
    reply = await HostProcess._handle_ae_mcp_login(host, frame)
    assert reply == HostAeMcpLoginResultFrame("r1", status="failed")
    assert _SECRET not in encode_host_frame(reply)


def test_frames_round_trip() -> None:
    frame = HostAeMcpLoginFrame("r1", action="finish", run_id="x", callback=_callback())
    assert decode_host_frame(encode_host_frame(frame)) == frame
    result = HostAeMcpLoginResultFrame(
        "r1", status="started", run_id="x", link=_LINK, expires_in=9
    )
    assert decode_host_frame(encode_host_frame(result)) == result
    bad = json.loads(encode_host_frame(result))
    bad["expires_in"] = "soon"
    assert decode_host_frame(json.dumps(bad)) == HostAeMcpLoginResultFrame("r1", status="failed")
