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
from typing import Any, TypedDict

from omnigent.inner._proc import remember_process_group, spawn_kwargs
from omnigent.inner._subprocess_lifecycle import terminate_subprocess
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
    """The probe's own empty folder, so no project's servers or settings apply."""
    cache = Path(os.environ.get("XDG_CACHE_HOME") or (Path.home() / ".cache"))
    path = cache / "omnigent" / "ae-claude-connectors"
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    return path


def _child_env(account_env: dict[str, str]) -> dict[str, str]:
    env = {
        key: value
        for key, value in strip_runner_auth_secrets(dict(os.environ)).items()
        if key not in _SESSION_ENV_VARS and not key.startswith(("CLAUDE_CODE_", "OMNIGENT_"))
    }
    env.update(account_env)
    return env


def _signed_out(account: object) -> bool:
    """Claude 2.1.333 signed out answers ``tokenSource: "none"`` and no key source."""
    if not isinstance(account, dict) or not account:
        return True
    return account.get("tokenSource") == "none" and account.get("apiKeySource") in (None, "none")


async def _ask_claude(binary: str, env: dict[str, str]) -> tuple[bool, list[Any]]:
    """Return ``(signed_in, server rows)`` from one throwaway ``claude``."""
    process = await asyncio.create_subprocess_exec(
        binary,
        *_ARGS,
        cwd=_cwd(),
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
            async with asyncio.timeout(PROBE_TIMEOUT_SECONDS):
                account = (await request("initialize")).get("account")
                if _signed_out(account):
                    return False, []
                polls = 0
                while True:
                    await asyncio.sleep(POLL_SECONDS)
                    listed = (await request("mcp_status")).get("mcpServers")
                    if not isinstance(listed, list):
                        raise ValueError("Claude sent no server list")
                    servers = listed
                    polls += 1
                    if (
                        polls >= MIN_POLLS
                        and servers
                        and not any(
                            isinstance(s, dict) and s.get("status") in ("pending", "connecting")
                            for s in servers
                        )
                    ):
                        break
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


def _account() -> tuple[str, dict[str, str]]:
    """The host's active Claude account name (``""``: the CLI login) and its label."""
    from omnigent.onboarding import claude_accounts

    name = claude_accounts._read()["active"] or ""
    if not name:
        return "", {"label": "Claude Code login", "kind": "cli_login"}
    return name, {"label": claude_accounts.account_label(name)[:MAX_NAME], "kind": "token"}


def _account_env() -> dict[str, str]:
    from omnigent.onboarding.claude_accounts import account_env_for_launch

    # The token, if any, goes into the child's environment and nowhere else.
    env = account_env_for_launch(dict(os.environ), account_name=None)
    if env and not env.get("CLAUDE_CODE_OAUTH_TOKEN", "").strip():
        raise RuntimeError("the account has no token")
    return env


class HostClaudeConnectors:
    """One probe at a time per host, with a short cache per account."""

    def __init__(self) -> None:
        self._flight: tuple[str, asyncio.Task[ClaudeConnectorsResult]] | None = None
        self._cache: dict[str, tuple[float, ClaudeConnectorsResult]] = {}

    def _cached(self, name: str, max_age: float) -> ClaudeConnectorsResult | None:
        entry = self._cache.get(name)
        if entry is None or time.monotonic() - entry[0] >= max_age:
            return None
        return entry[1]

    async def probe(self, *, refresh: bool = False) -> ClaudeConnectorsResult:
        """Return the connectors list; raise when Claude could not be asked."""
        name, account = await asyncio.to_thread(_account)
        max_age = REFRESH_FLOOR_SECONDS if refresh else PROBE_CACHE_SECONDS
        while True:
            if cached := self._cached(name, max_age):
                return cached
            if self._flight is None or self._flight[1].done():
                self._flight = (name, asyncio.create_task(self._read_and_cache(name, account)))
            flying, task = self._flight
            if flying == name:
                # A caller that joins gets the same answer, or the same failure.
                return await asyncio.shield(task)
            await asyncio.wait([task])

    async def _read_and_cache(self, name: str, account: dict[str, str]) -> ClaudeConnectorsResult:
        result = await self._read_once(account)
        self._cache[name] = (time.monotonic(), result)
        return result

    async def _read_once(self, account: dict[str, str]) -> ClaudeConnectorsResult:
        state, signed_in, servers = "ok", False, []
        env: dict[str, str] | None = None
        with contextlib.suppress(Exception):  # an account error never leaves the host
            env = await asyncio.to_thread(_account_env)
        if env is None:
            state = "account_unavailable"
        else:
            binary = os.environ.get("OMNIGENT_CLAUDE_PATH") or shutil.which("claude")
            if not binary:
                raise FileNotFoundError("claude is not installed")
            signed_in, servers = await _ask_claude(binary, _child_env(env))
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
