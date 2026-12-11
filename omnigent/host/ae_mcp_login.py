"""Sign a server added on this machine in to its OAuth, from the UI.

``claude mcp login --no-browser -- <name>`` runs in a pseudo-terminal: it prints
an authorize link, then waits for the address the browser tab ends on. The
host reads out only the link, checks the pasted address against that link's
``redirect_uri`` and ``state``, and types back an address it builds itself.
Nothing the terminal prints leaves this module: callers get fixed statuses.
"""

from __future__ import annotations

import asyncio
import contextlib
import importlib
import os
import re
import secrets
import shutil
import struct
import time
from dataclasses import dataclass, field
from types import ModuleType
from typing import Any, TypedDict
from urllib.parse import parse_qs, quote, unquote, urlsplit

from omnigent.host import ae_claude_connectors as _probe
from omnigent.inner._proc import remember_process_group, spawn_kwargs
from omnigent.inner._subprocess_lifecycle import terminate_subprocess

LOGIN_SECONDS = 600.0
LINK_SECONDS = 20.0
FINISH_SECONDS = 30.0
MAX_OUTPUT = 256 * 1024
MAX_LINK = 4096
MAX_PASTE = 4096
MAX_CODE = 2048
MAX_STATE = 512
# Wide enough that the link is never wrapped across lines.
_COLUMNS = 4000
_ANSI = re.compile(rb"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-_]")
_URL = re.compile(r"https://[^\s\"'<>]+")
# RFC 6749 ``code`` and ``state`` are VSCHAR: printable ASCII and space.
_VSCHAR = re.compile(r"[\x20-\x7e]+")
_PROMPT = "paste"
_LOOPBACK = ("localhost", "127.0.0.1")


class LoginResult(TypedDict, total=False):
    status: str
    run_id: str
    link: str
    expires_in: int


def _visible_ascii(text: str) -> bool:
    """True when every character is printable ASCII with no space or control."""
    return all("\x21" <= c <= "\x7e" for c in text)


def parse_link(url: str) -> tuple[int, str] | None:
    """Return ``(port, state)`` of an https authorize link, or ``None``.

    The last ``redirect_uri`` and ``state`` count: an endpoint can carry its own.
    """
    if not url or len(url) > MAX_LINK or not _visible_ascii(url):
        return None
    try:
        parts = urlsplit(url)
        if parts.scheme != "https" or not parts.hostname or "@" in parts.netloc:
            return None
        query = parse_qs(parts.query, keep_blank_values=True)
        redirect = urlsplit(query["redirect_uri"][-1])
        state = query["state"][-1]
        port = redirect.port
    except (KeyError, IndexError, ValueError):
        return None
    if (
        redirect.scheme != "http"
        or redirect.hostname not in _LOOPBACK
        or redirect.path != "/callback"
        or not port
        or not 0 < len(state) <= MAX_STATE
        or not _VSCHAR.fullmatch(state)
    ):
        return None
    return port, state


def find_link(output: bytes) -> tuple[str, int, str] | None:
    """The last valid authorize link in terminal output, with its port and state."""
    text = _ANSI.sub(b"", output).decode("utf-8", "replace")
    for url in reversed(_URL.findall(text)):
        if parsed := parse_link(url):
            return url, *parsed
    return None


def _query(raw: str) -> dict[str, list[str]]:
    """Split a query by hand: unlike ``parse_qs``, a raw ``+`` stays a ``+``."""
    fields: dict[str, list[str]] = {}
    for item in raw.split("&"):
        key, sep, value = item.partition("=")
        if not sep or not key:
            raise ValueError("malformed query")
        fields.setdefault(unquote(key, errors="strict"), []).append(
            unquote(value, errors="strict")
        )
    return fields


def parse_callback(text: str, port: int, state: str) -> tuple[str, str]:
    """Return ``("ok", code)`` or a status for a pasted callback address.

    Control characters and whitespace are refused before any parsing, so
    nothing a URL parser would quietly drop reaches the terminal.
    """
    if not text or len(text) > MAX_PASTE or not _visible_ascii(text):
        return "invalid", ""
    try:
        parts = urlsplit(text)
        query = _query(parts.query)
        pasted_port = parts.port
    except ValueError:
        return "invalid", ""
    if parts.scheme != "http" or parts.hostname not in _LOOPBACK or parts.path != "/callback":
        return "invalid", ""
    states = query.get("state", [])
    if pasted_port != port or len(states) != 1 or not secrets.compare_digest(states[0], state):
        return "mismatch", ""
    codes = query.get("code", [])
    if not codes and "error" in query:
        return "denied", ""
    if len(codes) != 1 or len(codes[0]) > MAX_CODE or not _VSCHAR.fullmatch(codes[0]):
        return "invalid", ""
    return "ok", codes[0]


def resolve_name(name: str, servers: list[Any]) -> str | None:
    """The one raw server name that shows as ``name``, if it can sign in here.

    Refused when two servers show under the same name, or the one that does is
    a claude.ai connector or is not waiting for sign-in.
    """
    found: list[tuple[str, dict[str, str]]] = []
    for server in servers:
        rows, _ = _probe.sanitize([server])
        if rows and rows[0]["name"] == name:
            found.append((server["name"], rows[0]))
    if len(found) != 1:
        return None
    raw, row = found[0]
    if row["source"] != "this_machine" or row["status"] != "needs_sign_in":
        return None
    return raw


@dataclass
class _Run:
    run_id: str
    process: asyncio.subprocess.Process
    master: int
    deadline: float
    port: int = 0
    state: str = ""
    output: bytearray = field(default_factory=bytearray)
    changed: asyncio.Event = field(default_factory=asyncio.Event)
    eof: bool = False
    finishing: bool = False
    closed: bool = False
    timer: asyncio.Task[None] | None = None

    def read(self) -> None:
        try:
            data = os.read(self.master, 65536)
        except OSError:
            data = b""
        if not data:
            self.eof = True
            asyncio.get_running_loop().remove_reader(self.master)
        elif len(self.output) < MAX_OUTPUT:
            self.output += data[: MAX_OUTPUT - len(self.output)]
        self.changed.set()

    async def wait(self, ready: Any, seconds: float) -> bool:  # type: ignore[explicit-any]
        """Wait until ``ready()`` holds or the child stops printing; False on timeout."""
        with contextlib.suppress(TimeoutError):
            async with asyncio.timeout(seconds):
                while not ready():
                    if self.eof:
                        await self.process.wait()
                        return bool(ready())
                    self.changed.clear()
                    # Polled too: a grandchild holding the terminal open hides the exit.
                    with contextlib.suppress(TimeoutError):
                        await asyncio.wait_for(self.changed.wait(), 0.5)
                return True
        return False

    async def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        if self.timer is not None and self.timer is not asyncio.current_task():
            self.timer.cancel()
        with contextlib.suppress(Exception):
            asyncio.get_running_loop().remove_reader(self.master)
        try:
            remember_process_group(self.process)
            await terminate_subprocess(
                self.process, label="MCP sign-in", terminate_timeout=1.0, kill_timeout=1.0
            )
        finally:
            with contextlib.suppress(OSError):
                os.close(self.master)
            self.output[:] = bytes(len(self.output))
            self.output.clear()


def _pty_modules() -> tuple[ModuleType, ModuleType, ModuleType] | None:
    """``fcntl``, ``pty`` and ``termios``, or None where there is no PTY (Windows)."""
    try:
        fcntl = importlib.import_module("fcntl")
        pty = importlib.import_module("pty")
        termios = importlib.import_module("termios")
    except ImportError:
        return None
    return fcntl, pty, termios


class HostMcpLogin:
    """One sign-in at a time per host; a new start ends the one before."""

    def __init__(self) -> None:
        self._run: _Run | None = None
        self._start_lock = asyncio.Lock()

    async def start(self, name: str) -> LoginResult:
        async with self._start_lock:
            modules = _pty_modules()
            if modules is None:
                return {"status": "unavailable"}
            snapshot = await asyncio.to_thread(_probe._snapshot)
            binary = os.environ.get("OMNIGENT_CLAUDE_PATH") or shutil.which("claude")
            if snapshot.env is None or not binary:
                return {"status": "unavailable"}
            env = _probe._child_env(snapshot.env, ambient_token=not snapshot.fallback)
            signed_in, servers = await _list_servers(binary, env)
            raw = resolve_name(name, servers) if signed_in else None
            if raw is None:
                return {"status": "not_eligible"}
            await self._end(self._run)
            run = await _spawn(modules, binary, env, raw)
            try:
                await run.wait(lambda: _ready(run.output), LINK_SECONDS)
                link = find_link(bytes(run.output)) if _ready(run.output) else None
            except BaseException:
                # A cancelled start still ends its child and closes the terminal.
                await asyncio.shield(run.close())
                raise
            if link is None:
                await run.close()
                return {"status": "failed"}
            url, run.port, run.state = link
            run.timer = asyncio.create_task(self._expire(run))
            self._run = run
            return {
                "status": "started",
                "run_id": run.run_id,
                "link": url,
                "expires_in": int(LOGIN_SECONDS),
            }

    async def paste(self, run_id: str, callback: str) -> LoginResult:
        run = self._current(run_id)
        if run is None:
            return {"status": "expired"}
        if run.finishing:
            return {"status": "busy"}
        verdict, code = parse_callback(callback, run.port, run.state)
        if verdict != "ok":
            return {"status": verdict}
        run.finishing = True
        address = (
            f"http://localhost:{run.port}/callback"
            f"?code={quote(code, safe='')}&state={quote(run.state, safe='')}\r"
        )
        try:
            os.write(run.master, address.encode())
            await run.wait(lambda: run.process.returncode is not None, FINISH_SECONDS)
            ok = run.process.returncode == 0
        except OSError:
            ok = False
        finally:
            await self._end(run)
        return {"status": "connected" if ok else "failed"}

    async def cancel(self, run_id: str) -> LoginResult:
        await self._end(self._current(run_id))
        return {"status": "cancelled"}

    async def close(self) -> None:
        """Host shutdown: end any sign-in still waiting."""
        await self._end(self._run)

    def _current(self, run_id: str) -> _Run | None:
        run = self._run
        if run is None or not secrets.compare_digest(run.run_id, run_id):
            return None
        if run.closed or time.monotonic() >= run.deadline:
            return None
        return run

    async def _expire(self, run: _Run) -> None:
        await asyncio.sleep(max(run.deadline - time.monotonic(), 0))
        await self._end(run)

    async def _end(self, run: _Run | None) -> None:
        if run is None:
            return
        if self._run is run:
            self._run = None
        await run.close()


def _ready(output: bytearray) -> bool:
    """The prompt is up after some link: read it now, safe or not."""
    text = _ANSI.sub(b"", bytes(output)).decode("utf-8", "replace").lower()
    return "://" in text and _PROMPT in text[text.index("://") :]


async def _list_servers(binary: str, env: dict[str, str]) -> tuple[bool, list[Any]]:
    """The same read the connectors list makes, so a name means the same server."""
    return await _probe._ask_claude(binary, env)


async def _spawn(
    modules: tuple[ModuleType, ModuleType, ModuleType], binary: str, env: dict[str, str], raw: str
) -> _Run:
    fcntl, pty, termios = modules
    master, slave = pty.openpty()
    try:
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 50, _COLUMNS, 0, 0))
        process = await asyncio.create_subprocess_exec(
            binary,
            "mcp",
            "login",
            "--no-browser",
            "--",
            raw,
            cwd=await asyncio.to_thread(_probe._cwd),
            env=env,
            stdin=slave,
            stdout=slave,
            stderr=slave,
            **spawn_kwargs(),
        )
    except BaseException:
        os.close(master)
        raise
    finally:
        os.close(slave)
    remember_process_group(process)
    run = _Run(
        run_id=secrets.token_urlsafe(18),
        process=process,
        master=master,
        deadline=time.monotonic() + LOGIN_SECONDS,
    )
    os.set_blocking(master, False)
    asyncio.get_running_loop().add_reader(master, run.read)
    return run
