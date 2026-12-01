"""Which connectors Claude on this host can reach, read with no chat open.

A throwaway ``claude`` answers ``mcp_status`` over the stream-json control
protocol, as a running session does (``runner/ae_context_usage.py``). No user
turn is ever sent. Everything Claude says (the ``initialize`` answer names the
account's email, organisation and plan; each server row carries its config)
stays in this process: only the fields :func:`sanitize` names leave it.

No value from a request reaches argv, the environment or the working folder.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import shutil
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, NamedTuple, TypedDict

from omnigent.inner._proc import remember_process_group, spawn_kwargs
from omnigent.inner._subprocess_lifecycle import terminate_subprocess
from omnigent.onboarding.claude_accounts import CLAUDE_PROVIDER_ENV_KEYS
from omnigent.runner.identity import strip_runner_auth_secrets

PROBE_TIMEOUT_SECONDS = 25.0
PROBE_CACHE_SECONDS = 300.0
REFRESH_FLOOR_SECONDS = 30.0
POLL_SECONDS = 0.5
# Claude lists servers a moment after ``initialize``; do not trust an early list.
MIN_POLLS = 4
MAX_ROWS = 200
MAX_NAME = 120
_LINE_LIMIT = 8 * 1024 * 1024
_ARGS = (
    "-p",
    "--no-session-persistence",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--settings",
    '{"disableAllHooks": true}',
)
_SESSION_ENV_VARS = ("CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT")
_TOKEN_VAR = "CLAUDE_CODE_OAUTH_TOKEN"
# The ``CLAUDE_CODE_*`` variables that say how Claude signs in, not which session this is.
_KEPT_ENV_VARS = (*CLAUDE_PROVIDER_ENV_KEYS, _TOKEN_VAR)
_CLI_LOGIN_LABEL = "Claude Code login"


class ClaudeConnectorsResult(TypedDict):
    account: dict[str, str]
    state: str
    checked_at: str
    account_connectors_readable: bool
    connectors: list[dict[str, str]]
    truncated: bool


def sanitize(servers: list[Any]) -> tuple[list[dict[str, str]], bool]:
    """Reduce Claude's server rows to name, source and status."""
    rows: list[dict[str, str]] = []
    for server in servers:
        if not isinstance(server, dict) or server.get("status") == "disabled":
            continue
        raw = server.get("name")
        if not isinstance(raw, str):
            continue
        name = "".join(c for c in raw if c.isprintable())[:MAX_NAME]
        if not name:
            continue
        status = server.get("status")
        rows.append(
            {
                "name": name,
                "source": "claude_account"
                if server.get("scope") == "claudeai"
                else "this_machine",
                "status": "connected"
                if status == "connected"
                else "needs_sign_in"
                if status == "needs-auth"
                else "failed",
            }
        )
    return rows[:MAX_ROWS], len(rows) > MAX_ROWS


def _cwd() -> Path:
    """The probe's own folder, emptied, so nothing left in it changes a read.

    The path is fixed so Claude's own bookkeeping gains one project, not one per read.
    """
    cache = Path(os.environ.get("XDG_CACHE_HOME") or (Path.home() / ".cache"))
    path = cache / "omnigent" / "ae-claude-connectors"
    if path.is_symlink() or (path.exists() and not path.is_dir()):
        path.unlink()
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    for entry in path.iterdir():
        if entry.is_dir() and not entry.is_symlink():
            shutil.rmtree(entry)
        else:
            entry.unlink()
    path.chmod(0o700)
    return path


def _child_env(account_env: dict[str, str], *, ambient_token: bool = True) -> dict[str, str]:
    env = {
        key: value
        for key, value in strip_runner_auth_secrets(dict(os.environ)).items()
        if key in _KEPT_ENV_VARS
        or (key not in _SESSION_ENV_VARS and not key.startswith(("CLAUDE_CODE_", "OMNIGENT_")))
    }
    if not ambient_token:
        # A chat with no chosen account signs in with the default login, not this value.
        env.pop(_TOKEN_VAR, None)
    env.update(account_env)
    return env


def _signed_out(account: object) -> bool:
    """Claude 2.1.333 signed out answers ``tokenSource: "none"`` and no key source."""
    if not isinstance(account, dict) or not account:
        return True
    return account.get("tokenSource") == "none" and account.get("apiKeySource") in (None, "none")


async def _ask_claude(
    binary: str, env: dict[str, str], *, timeout: float | None = None
) -> tuple[bool, list[Any]]:
    """Return ``(signed_in, server rows)`` from one throwaway ``claude``."""
    process = await asyncio.create_subprocess_exec(
        binary,
        *_ARGS,
        cwd=await asyncio.to_thread(_cwd),
        env=env,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
        limit=_LINE_LIMIT,
        **spawn_kwargs(),
    )
    remember_process_group(process)
    sequence = 0

    async def request(subtype: str) -> dict[str, Any]:
        nonlocal sequence
        assert process.stdin is not None and process.stdout is not None
        sequence += 1
        request_id = str(sequence)
        message = {
            "type": "control_request",
            "request_id": request_id,
            "request": {"subtype": subtype},
        }
        process.stdin.write((json.dumps(message) + "\n").encode())
        await process.stdin.drain()
        while line := await process.stdout.readline():
            try:
                reply = json.loads(line)
            except ValueError:
                continue
            response = reply.get("response") if isinstance(reply, dict) else None
            if (
                not isinstance(response, dict)
                or reply.get("type") != "control_response"
                or response.get("request_id") != request_id
            ):
                continue
            body = response.get("response")
            if response.get("subtype") != "success" or not isinstance(body, dict):
                raise ValueError("Claude refused a control request")
            return body
        raise ValueError("Claude stopped early")

    servers: list[Any] = []
    try:
        # The deadline also covers a server that never leaves "pending": what
        # was last listed is reported, with that server as failed.
        try:
            async with asyncio.timeout(PROBE_TIMEOUT_SECONDS if timeout is None else timeout):
                account = (await request("initialize")).get("account")
                if _signed_out(account):
                    return False, []
                polls = 0
                previous: set[tuple[str, str]] | None = None
                while True:
                    await asyncio.sleep(POLL_SECONDS)
                    listed = (await request("mcp_status")).get("mcpServers")
                    if not isinstance(listed, list):
                        raise ValueError("Claude sent no server list")
                    servers = listed
                    polls += 1
                    seen = {
                        (str(s.get("name")), str(s.get("status")))
                        for s in servers
                        if isinstance(s, dict)
                    }
                    # Account connectors can join the list late, so it must also hold still.
                    if (
                        polls >= MIN_POLLS
                        and servers
                        and seen == previous
                        and not any(status in ("pending", "connecting") for _, status in seen)
                    ):
                        break
                    previous = seen
                    # A host with no servers at all never lists one.
                    if polls >= MIN_POLLS * 3 and not servers:
                        break
        except TimeoutError:
            if not servers:
                raise
        return True, servers
    finally:
        remember_process_group(process)
        await terminate_subprocess(
            process, label="Claude connectors probe", terminate_timeout=0.5, kill_timeout=0.5
        )


class _Snapshot(NamedTuple):
    """The host's active account, read once for the cache key, the answer and the child."""

    name: str
    account: dict[str, str]
    # ``None``: the chosen account could not be used.
    env: dict[str, str] | None
    # True: no account chosen, no provider key, and the host carries a token of its own.
    fallback: bool = False


def _snapshot() -> _Snapshot:
    from omnigent.onboarding import claude_accounts

    name = claude_accounts._read()["active"] or ""
    # A provider key (an API key, Bedrock, Vertex) outranks the account choice.
    provider = any(os.environ.get(key) for key in CLAUDE_PROVIDER_ENV_KEYS)
    env: dict[str, str] | None = None
    with contextlib.suppress(Exception):  # an account error never leaves the host
        # Naming the account just read keeps a switch from slipping in between.
        env = claude_accounts.account_env_for_launch(
            dict(os.environ), account_name=None if provider else name
        )
        if env and not env.get(_TOKEN_VAR, "").strip():
            env = None
    label = _CLI_LOGIN_LABEL
    if name and not provider:
        label = claude_accounts.account_label(name)[:MAX_NAME]
    # The token, if any, goes into the child's environment and nowhere else.
    kind = "token" if (env or {}).get(_TOKEN_VAR) else "cli_login"
    fallback = not name and not provider and bool(os.environ.get(_TOKEN_VAR, "").strip())
    return _Snapshot(name, {"label": label, "kind": kind}, env, fallback)


class HostClaudeConnectors:
    """One probe at a time per host, with a short cache per account."""

    def __init__(self) -> None:
        self._flight: tuple[str, asyncio.Task[ClaudeConnectorsResult]] | None = None
        self._cache: dict[str, tuple[float, ClaudeConnectorsResult]] = {}

    def _cached(
        self, name: str, max_age: float, *, fallback: bool = False
    ) -> ClaudeConnectorsResult | None:
        entry = self._cache.get(name)
        if entry is None:
            return None
        if entry[1]["state"] != "ok" or (fallback and entry[1]["account"]["kind"] == "token"):
            # Bad news, or an answer read with the host's own value, is soon out
            # of date: someone is probably signing in to the default login.
            max_age = min(max_age, REFRESH_FLOOR_SECONDS)
        if time.monotonic() - entry[0] >= max_age:
            return None
        return entry[1]

    async def probe(self, *, refresh: bool = False) -> ClaudeConnectorsResult:
        """Return the connectors list; raise when Claude could not be asked."""
        snapshot = await asyncio.to_thread(_snapshot)
        name = snapshot.name
        max_age = REFRESH_FLOOR_SECONDS if refresh else PROBE_CACHE_SECONDS
        while True:
            if cached := self._cached(name, max_age, fallback=snapshot.fallback):
                return cached
            if self._flight is None or self._flight[1].done():
                reading = asyncio.create_task(self._read_and_cache(snapshot))
                # Read a failure nobody waited for, so asyncio never logs its text.
                reading.add_done_callback(lambda done: done.cancelled() or done.exception())
                self._flight = (name, reading)
            flying, task = self._flight
            if flying == name:
                # A caller that joins gets the same answer, or the same failure.
                return await asyncio.shield(task)
            await asyncio.wait([task])

    async def _read_and_cache(self, snapshot: _Snapshot) -> ClaudeConnectorsResult:
        result = await self._read_once(snapshot)
        self._cache[snapshot.name] = (time.monotonic(), result)
        return result

    async def _read_once(self, snapshot: _Snapshot) -> ClaudeConnectorsResult:
        state, signed_in, servers = "ok", False, []
        account, env = snapshot.account, snapshot.env
        if env is None:
            state = "account_unavailable"
        else:
            binary = os.environ.get("OMNIGENT_CLAUDE_PATH") or shutil.which("claude")
            if not binary:
                raise FileNotFoundError("claude is not installed")
            # No account chosen: read as a chat does, with the default login first.
            ambient = not snapshot.fallback
            started = time.monotonic()
            signed_in, servers = await _ask_claude(binary, _child_env(env, ambient_token=ambient))
            if not signed_in and snapshot.fallback:
                # Both reads share one limit, so the caller's wait is not passed.
                left = max(PROBE_TIMEOUT_SECONDS - (time.monotonic() - started), 1.0)
                signed_in, servers = await _ask_claude(binary, _child_env(env), timeout=left)
                if signed_in:
                    account = {**account, "kind": "token"}
            if not signed_in:
                state = "not_signed_in"
        rows, truncated = sanitize(servers)
        return {
            "account": account,
            "state": state,
            "checked_at": datetime.now(UTC).isoformat(timespec="seconds"),
            "account_connectors_readable": not (
                account["kind"] == "token"
                and not any(row["source"] == "claude_account" for row in rows)
            ),
            "connectors": rows,
            "truncated": truncated,
        }
