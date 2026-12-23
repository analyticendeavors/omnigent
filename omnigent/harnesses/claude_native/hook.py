"""Claude Code hook recorder for the native Omnigent wrapper."""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import math
import os
import re
import secrets
import sys
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import TYPE_CHECKING

from omnigent.harnesses.claude_native.bridge import (
    BRIDGE_ID_LABEL_KEY,
    CLAUDE_FRAMEWORK_CONTEXT_FILE,
    CLAUDE_FRAMEWORK_LAST_FILE,
    CLAUDE_FRAMEWORK_LOCK_FILE,
    CLAUDE_FRAMEWORK_STATE_FILE,
    CLAUDE_NOTICE_OFF_MARKER,
    FRAMEWORK_REFRESH_EVERY,
    approval_wait_marker_path,
    hold_approval_wait_marker,
    read_active_session_id,
    read_bridge_id,
    read_claude_session_id,
    read_claude_status_model,
    read_permission_hook_config,
    read_seen_claude_session_ids,
    record_hook_event,
    transcript_has_forked_from_marker,
    transcript_has_recent_local_command,
    url_component,
    write_active_session_id,
)

# The observer path (the default, most frequent invocation — Claude blocks
# on it per Stop/UserPromptSubmit/TaskCreated/...) must not pay the
# httpx/policy import cost; those are imported inside the subcommands and
# helpers that actually speak HTTP.
if TYPE_CHECKING:
    import httpx

# Client-side budget for the permission-request long-poll to AP. Held
# at one day so the hook subprocess waits ~indefinitely for a verdict
# from the web UI (or for Claude to close the connection when the user
# answers in the terminal). Kept in lockstep with the server-side
# ``_CLAUDE_NATIVE_PERMISSION_HOOK_TIMEOUT_S`` and Claude Code's own
# command-hook ``timeout`` so no single layer caps the wait early.
#
# NOTE: this bounds a SINGLE long-poll (a slow human), NOT the retry loop.
# Re-POST attempts after a *failure* are bounded separately by
# ``_PERMISSION_MAX_CONSECUTIVE_FAILURES`` — see :func:`_post_hook_with_reattach`.
# Before #1782 the retry deadline was also one day, so a persistently
# sick/unreachable server made the hook re-POST (each re-driving the turn and
# respawning harness/tool subprocesses) every ≤30s for 24h — the spin-loop half
# of the zombie pileup.
_PERMISSION_TIMEOUT_S = 86400.0
# Every retry after a held-poll sever must land inside the server's
# re-park grace (proxies sever idle long-polls); only hard failures
# back off.
_PERMISSION_RETRY_INITIAL_BACKOFF_S = 1.0
_PERMISSION_RETRY_MAX_BACKOFF_S = 30.0
# Fail unreachable-server connects fast into the backoff loop instead
# of inheriting the day-long read budget.
_PERMISSION_CONNECT_TIMEOUT_S = 30.0


def _env_int(name: str, default: int) -> int:
    """Read an int env override, ignoring a malformed value.

    A non-integer value must not crash the hook subprocess at import time —
    that would defeat the terminal-fallback design elsewhere in this file. Bad
    input logs a diagnostic and falls back to *default*.

    :param name: Environment variable name.
    :param default: Value used when unset or unparseable.
    :returns: The parsed int, or *default*.
    """
    raw = os.environ.get(name)
    if raw is None:
        return default
    try:
        return int(raw)
    except ValueError:
        print(
            f"omnigent hook: ignoring non-integer {name}={raw!r}; using {default}",
            file=sys.stderr,
        )
        return default


def _env_float(name: str, default: float) -> float:
    """Read a float env override, ignoring a malformed value.

    Float sibling of :func:`_env_int`; a bad value logs and falls back to
    *default* rather than crashing the hook at import time.

    :param name: Environment variable name.
    :param default: Value used when unset or unparseable.
    :returns: The parsed float, or *default*.
    """
    raw = os.environ.get(name)
    if raw is None:
        return default
    try:
        value = float(raw)
    except ValueError:
        value = math.nan
    # Reject non-finite too: ``float("inf"/"nan")`` parses without ValueError,
    # but an ``inf`` floor would classify every sever as a held poll (disabling
    # flap detection) and ``nan`` makes every ``held_s < floor`` comparison
    # False — both silent footguns, so treat them as malformed.
    if not math.isfinite(value):
        print(
            f"omnigent hook: ignoring non-finite {name}={raw!r}; using {default}",
            file=sys.stderr,
        )
        return default
    return value


# Cap on CONSECUTIVE HARD failures before the reattach loop gives up and lets
# the caller fail-ask. A "hard failure" is the server being sick or unreachable
# (5xx, or a connection that never established) — i.e. the #1782 spin. It is
# distinguished from a proxy severing a *held* poll (a connection that WAS
# established and then dropped mid-wait), which is the re-park mechanism working
# as intended and does NOT count — see :func:`_post_hook_with_reattach`. So a
# legitimately-parked approval behind a severing proxy is never capped, while a
# down server can no longer re-POST for a day. Overridable for operators who
# want more slack against a flaky upstream.
_PERMISSION_MAX_CONSECUTIVE_FAILURES = max(1, _env_int("OMNIGENT_HOOK_MAX_RETRIES", 8))


def _never_connected_errors() -> tuple[type[Exception], ...]:
    """httpx errors meaning the request never reached a live server.

    No response was ever begun — unambiguous hard failures (the server is
    down / unreachable), not a held poll. Everything else under
    ``httpx.HTTPError`` that is not a 4xx/5xx status (RemoteProtocolError,
    ReadError, ReadTimeout, …) means the connection was established and
    then severed mid-poll. A function, not a module constant, so the
    hook's hot observer path never imports httpx.
    """
    import httpx

    return (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout, httpx.ProxyError)


# An established connection that drops in under this many seconds is treated as
# a flapping/crash-looping server (a hard failure), NOT a genuinely-parked poll
# a proxy severed. Comfortably below any real idle-proxy timeout (typically
# 30-60s+) but above an instant accept-then-reset crash drop, so it tells a
# legitimate long-poll sever from a tight establish-drop spin. Operators behind
# an unusually aggressive proxy/LB whose idle timeout is under 10s can lower
# this via OMNIGENT_HOOK_HELD_POLL_FLOOR_S so their legitimate slow-human severs
# stay classified as held polls (not flaps) and are never capped; the default
# suits typical proxies. Floored at 0 (a negative would make every sever a
# held poll, disabling flap detection).
_PERMISSION_HELD_POLL_FLOOR_S = max(0.0, _env_float("OMNIGENT_HOOK_HELD_POLL_FLOOR_S", 10.0))
# Fail-fast budget for the synchronous ``/clear`` and ``/fork`` session
# rotations that run inside the SessionStart hook to gate Claude's
# welcome banner. Unlike the permission long-poll these are quick
# request/reply calls, so they must NOT inherit the day-long permission
# budget — an unresponsive Omnigent server would otherwise hang the banner.
# On timeout the rotation returns ``None`` and the background forwarder
# performs it from the recorded hook event instead.
_SESSION_ROTATION_TIMEOUT_S = 70.0
# Evaluate-policy hooks normally return immediately, but a TOOL_CALL
# ASK now parks server-side (URL-based elicitation) until a human
# resolves it via the approve URL — so the client must wait as long as
# the permission long-poll. Held at one day; the server caps the real
# wait via the deciding policy's ``ask_timeout``.
_EVALUATE_POLICY_TIMEOUT_S = 86400.0
_FORK_COMMAND_NAMES = frozenset({"/branch", "/fork"})
_FORK_TRANSCRIPT_WAIT_S = 1.0
_FORK_TRANSCRIPT_POLL_S = 0.05


def main(argv: list[str] | None = None) -> int:
    """
    Record one Claude Code hook payload from stdin.

    :param argv: Optional argv override excluding program name.
        ``None`` reads :data:`sys.argv`.
    :returns: Process exit code. Returns ``0`` for malformed input
        after writing a diagnostic to stderr so Claude Code itself
        is not blocked by an observer failure.
    """
    raw_argv = sys.argv[1:] if argv is None else argv
    if raw_argv and raw_argv[0] == "observe-tool":
        from omnigent.native.tool_observer_hook import main as observe_main

        return observe_main(raw_argv[1:])
    if raw_argv and raw_argv[0] == "permission-request":
        return _main_permission_request(raw_argv[1:])
    if raw_argv and raw_argv[0] == "mcp-elicitation":
        from omnigent.harnesses.claude_native.ae_mcp_elicitation_hook import main as mcp_main

        return mcp_main(raw_argv[1:])
    if raw_argv and raw_argv[0] == "ask-user-question":
        # Retired PreToolUse forwarder: settings written before the upgrade
        # still name it until the terminal restarts. Exit 0 with no output so
        # Claude proceeds to the PermissionRequest hook. Remove in 0.16.0.
        sys.stdin.read()
        return 0
    if raw_argv and raw_argv[0] == "evaluate-policy":
        return _main_evaluate_policy(raw_argv[1:])
    if raw_argv and raw_argv[0] == "route-turn":
        return _main_route_turn(raw_argv[1:])
    if raw_argv and raw_argv[0] == "framework-context":
        return _main_framework_context(raw_argv[1:])
    if raw_argv and raw_argv[0] == "framework-context-session-start":
        return _main_framework_session_start(raw_argv[1:])
    # Backwards compat: older bridge dirs may still reference the
    # pre-tool-use subcommand before the terminal is restarted.
    if raw_argv and raw_argv[0] == "pre-tool-use":
        return _main_evaluate_policy(raw_argv[1:])
    args = _parse_args(raw_argv)
    raw = sys.stdin.read()
    try:
        payload = json.loads(raw or "{}")
    except json.JSONDecodeError as exc:
        print(f"omnigent claude hook: malformed JSON: {exc}", file=sys.stderr)
        return 0
    if not isinstance(payload, dict):
        print("omnigent claude hook: expected JSON object", file=sys.stderr)
        return 0
    bridge_dir = Path(args.bridge_dir)
    if payload.get("hook_event_name") == "SessionStart" and payload.get("source") in (
        "startup",
        "resume",
    ):
        try:
            from omnigent.harnesses.claude_native.ae_remembered_tools import (
                clear_remembered_tools,
            )

            clear_remembered_tools(payload.get("session_id"))
        except Exception as exc:  # noqa: BLE001 (best effort; the hook output must not change)
            print(f"omnigent claude hook: clear remembered tools failed: {exc}", file=sys.stderr)
    from omnigent.harnesses.claude_native.lifecycle import record_hook_lifecycle

    record_hook_lifecycle(bridge_dir, payload, time.time())
    if payload.get("hook_event_name") in ("Stop", "StopFailure"):
        _end_framework_turn(bridge_dir)
    if payload.get("hook_event_name") == "SessionEnd":
        # SessionEnd is diagnostic evidence, not a status or transcript change.
        return 0
    _annotate_resume_session_context(bridge_dir, payload)
    if payload.get("hook_event_name") == "SessionStart" and payload.get("source") == "clear":
        rotated_session_id = _rotate_session_on_clear(bridge_dir)
        if rotated_session_id:
            payload["omnigent_clear_rotated_to"] = rotated_session_id
    elif _is_claude_branch_session_start(payload):
        payload["omnigent_fork_detected"] = True
        rotated_session_id = _rotate_session_on_fork(bridge_dir)
        if rotated_session_id:
            payload["omnigent_fork_rotated_to"] = rotated_session_id
    try:
        record_hook_event(bridge_dir, payload)
    except Exception as exc:  # noqa: BLE001 - hook must not break Claude Code.
        print(f"omnigent claude hook: failed to record hook: {exc}", file=sys.stderr)
    conversation_url = _conversation_url_for_active_session(bridge_dir, args.conversation_url)
    if conversation_url and payload.get("hook_event_name") == "SessionStart":
        print(
            json.dumps({"systemMessage": (f"Open this session in Omnigent: {conversation_url}")})
        )
    return 0


def _annotate_resume_session_context(bridge_dir: Path, payload: dict[str, object]) -> None:
    """
    Attach pre-recording Claude resume context to a hook payload.

    The hook updates bridge state only after this payload is recorded.
    Capturing the prior session id and seen-status here lets the
    background forwarder distinguish a new Claude branch from a later
    ordinary resume into an already-seen branch.

    :param bridge_dir: Native Claude bridge directory.
    :param payload: Hook payload read from Claude Code stdin, e.g.
        ``{"hook_event_name": "SessionStart", "source": "resume"}``.
    :returns: None.
    """
    if payload.get("hook_event_name") != "SessionStart" or payload.get("source") != "resume":
        return
    new_claude_session_id = payload.get("session_id")
    if not isinstance(new_claude_session_id, str) or not new_claude_session_id:
        return
    seen = read_seen_claude_session_ids(bridge_dir)
    current_claude_session_id = read_claude_session_id(bridge_dir)
    if (
        isinstance(current_claude_session_id, str)
        and current_claude_session_id
        and current_claude_session_id != new_claude_session_id
    ):
        payload["omnigent_previous_claude_session_id"] = current_claude_session_id
    payload["omnigent_claude_session_was_seen"] = new_claude_session_id in seen


def _is_claude_branch_session_start(payload: dict[str, object]) -> bool:
    """
    Return whether a ``SessionStart`` payload represents Claude ``/fork``.

    Claude Code reports both ordinary resumes and branch/fork switches
    as ``SessionStart`` with ``source="resume"``. The branch path is
    identified by a transcript fork marker plus a new Claude session
    id that differs from the current bridge session and has not been
    seen by this wrapper.

    :param payload: Hook payload read from Claude Code stdin, e.g.
        ``{"hook_event_name": "SessionStart", "source": "resume"}``.
    :returns: ``True`` when the event should fork the active Omnigent session.
    """
    if payload.get("hook_event_name") != "SessionStart" or payload.get("source") != "resume":
        return False
    new_claude_session_id = payload.get("session_id")
    if not isinstance(new_claude_session_id, str) or not new_claude_session_id:
        return False
    current_claude_session_id = payload.get("omnigent_previous_claude_session_id")
    if not isinstance(current_claude_session_id, str) or not current_claude_session_id:
        return False
    if payload.get("omnigent_claude_session_was_seen") is True:
        return False
    return _payload_transcript_has_recent_branch_command(
        payload,
        time.time(),
        source_claude_session_id=current_claude_session_id,
        wait_timeout_s=_FORK_TRANSCRIPT_WAIT_S,
    )


def _payload_transcript_has_recent_branch_command(
    payload: dict[str, object],
    recorded_at: float,
    *,
    source_claude_session_id: str | None = None,
    wait_timeout_s: float = 0.0,
) -> bool:
    """
    Return whether Claude's transcript reports a fork signal.

    This avoids using the conversation display title to infer
    ``/fork``. The primary signal is Claude's structured
    ``forkedFrom`` transcript metadata; local command records are kept
    as an extra signal for Claude versions that emit them.

    :param payload: Hook payload read from Claude Code stdin, e.g.
        ``{"transcript_path": "/tmp/claude.jsonl", "session_id": "..."}``.
    :param recorded_at: Unix timestamp for the current hook event,
        e.g. ``1779922393.222``.
    :param source_claude_session_id: Expected source Claude session
        uuid, e.g. ``"9abc..."``. ``None`` accepts any different
        non-empty source id.
    :param wait_timeout_s: Maximum seconds to wait for Claude to
        flush the fork marker, e.g. ``1.0``.
    :returns: ``True`` when the transcript contains a recent
        ``/branch`` or ``/fork`` signal for the hook session.
    """
    transcript_path = payload.get("transcript_path")
    claude_session_id = payload.get("session_id")
    if not isinstance(transcript_path, str) or not transcript_path:
        return False
    if not isinstance(claude_session_id, str) or not claude_session_id:
        return False
    path = Path(transcript_path)
    deadline = time.monotonic() + max(wait_timeout_s, 0.0)
    while True:
        if transcript_has_forked_from_marker(
            path,
            claude_session_id=claude_session_id,
            source_claude_session_id=source_claude_session_id,
        ) or transcript_has_recent_local_command(
            path,
            claude_session_id=claude_session_id,
            recorded_at=recorded_at,
            command_names=_FORK_COMMAND_NAMES,
        ):
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(_FORK_TRANSCRIPT_POLL_S)


def _rotate_session_on_clear(bridge_dir: Path) -> str | None:
    """
    Rotate Omnigent sessions synchronously for a Claude ``/clear`` SessionStart.

    The SessionStart hook output is what Claude renders as the welcome
    banner. Rotating here lets the banner point at the new Omnigent session
    before Claude prints it. Failures return ``None`` so the background
    forwarder can still perform the rotation from the recorded hook event.

    :param bridge_dir: Native Claude bridge directory.
    :returns: New Omnigent session id, e.g. ``"conv_new"``, or ``None`` when
        rotation could not be completed from the hook.
    """
    old_session_id = read_active_session_id(bridge_dir)
    if not old_session_id:
        return None
    config = read_permission_hook_config(bridge_dir)
    ap_server_url = config.get("ap_server_url")
    if not isinstance(ap_server_url, str) or not ap_server_url:
        return None
    raw_headers = config.get("ap_auth_headers")
    headers = (
        {str(key): str(value) for key, value in raw_headers.items()}
        if isinstance(raw_headers, dict)
        else {}
    )
    import httpx

    # Route the whole rotation sequence (GET old, POST /v1/sessions or /fork,
    # PATCH new, DELETE old) to the replica holding this host's tunnel: a managed
    # create/fork notifies the host inline over its pod-local tunnel, so an
    # off-replica request can't reach it. This hook client carries no
    # _RunnerDatabricksAuth, so key the reused headers dict from the runner-env
    # host_id (databricks_request_headers reads OMNIGENT_RUNNER_SLICE_KEY when no
    # explicit host_id; emitted only on the workspace mount).
    from omnigent.cli_auth import databricks_request_headers

    headers.update(databricks_request_headers(ap_server_url))
    try:
        with httpx.Client(
            headers=headers, timeout=httpx.Timeout(_SESSION_ROTATION_TIMEOUT_S)
        ) as client:
            new_session_id = _create_clear_replacement_session(
                client,
                ap_server_url.rstrip("/"),
                old_session_id,
                bridge_dir,
            )
    except httpx.HTTPError as exc:
        print(f"omnigent claude clear hook: Omnigent rotation failed: {exc}", file=sys.stderr)
        return None
    except RuntimeError as exc:
        print(f"omnigent claude clear hook: rotation failed: {exc}", file=sys.stderr)
        return None
    return new_session_id


def _rotate_session_on_fork(bridge_dir: Path) -> str | None:
    """
    Fork Omnigent sessions synchronously for a Claude ``/fork``/``/branch``.

    Claude renders ``SessionStart`` hook output as the welcome banner
    for the new branch. Forking here lets that banner point at the
    forked Omnigent session before Claude prints it. Failures return
    ``None`` so the background forwarder can perform the fork from the
    annotated hook record.

    :param bridge_dir: Native Claude bridge directory.
    :returns: New Omnigent session id, e.g. ``"conv_fork"``, or ``None``
        when rotation could not be completed from the hook.
    """
    old_session_id = read_active_session_id(bridge_dir)
    if not old_session_id:
        return None
    config = read_permission_hook_config(bridge_dir)
    ap_server_url = config.get("ap_server_url")
    if not isinstance(ap_server_url, str) or not ap_server_url:
        return None
    raw_headers = config.get("ap_auth_headers")
    headers = (
        {str(key): str(value) for key, value in raw_headers.items()}
        if isinstance(raw_headers, dict)
        else {}
    )
    import httpx

    # Route the whole rotation sequence (GET old, POST /v1/sessions or /fork,
    # PATCH new, DELETE old) to the replica holding this host's tunnel: a managed
    # create/fork notifies the host inline over its pod-local tunnel, so an
    # off-replica request can't reach it. This hook client carries no
    # _RunnerDatabricksAuth, so key the reused headers dict from the runner-env
    # host_id (databricks_request_headers reads OMNIGENT_RUNNER_SLICE_KEY when no
    # explicit host_id; emitted only on the workspace mount).
    from omnigent.cli_auth import databricks_request_headers

    headers.update(databricks_request_headers(ap_server_url))
    try:
        with httpx.Client(
            headers=headers, timeout=httpx.Timeout(_SESSION_ROTATION_TIMEOUT_S)
        ) as client:
            new_session_id = _create_fork_replacement_session(
                client,
                ap_server_url.rstrip("/"),
                old_session_id,
                bridge_dir,
            )
    except httpx.HTTPError as exc:
        print(f"omnigent claude fork hook: Omnigent fork failed: {exc}", file=sys.stderr)
        return None
    except RuntimeError as exc:
        print(f"omnigent claude fork hook: fork failed: {exc}", file=sys.stderr)
        return None
    return new_session_id


def _create_clear_replacement_session(
    client: httpx.Client,
    ap_server_url: str,
    old_session_id: str,
    bridge_dir: Path,
) -> str:
    """
    Create and activate the fresh Omnigent session for ``/clear``.

    :param client: Sync Omnigent HTTP client.
    :param ap_server_url: Omnigent server base URL without a trailing slash,
        e.g. ``"http://127.0.0.1:8787"``.
    :param old_session_id: Session being rotated away from, e.g.
        ``"conv_old"``.
    :param bridge_dir: Native Claude bridge directory.
    :returns: New Omnigent session id, e.g. ``"conv_new"``.
    :raises httpx.HTTPError: If Omnigent rejects session creation,
        new-session binding, or terminal transfer.
    :raises RuntimeError: If Omnigent returns malformed session data.
    """
    old_resp = client.get(f"{ap_server_url}/v1/sessions/{url_component(old_session_id)}")
    old_resp.raise_for_status()
    old = old_resp.json()
    if not isinstance(old, dict):
        raise RuntimeError(f"session {old_session_id!r} snapshot was not an object")
    agent_id = old.get("agent_id")
    if not isinstance(agent_id, str) or not agent_id:
        raise RuntimeError(f"session {old_session_id!r} has no agent_id")
    runner_id = old.get("runner_id")
    raw_labels = old.get("labels")
    labels = (
        {str(key): str(value) for key, value in raw_labels.items()}
        if isinstance(raw_labels, dict)
        else {}
    )
    labels.setdefault(BRIDGE_ID_LABEL_KEY, read_bridge_id(bridge_dir) or old_session_id)

    create_resp = client.post(
        f"{ap_server_url}/v1/sessions",
        json={
            "agent_id": agent_id,
            "labels": labels,
        },
    )
    create_resp.raise_for_status()
    created = create_resp.json()
    if not isinstance(created, dict):
        raise RuntimeError("clear replacement session response was not an object")
    new_session_id = created.get("id")
    if not isinstance(new_session_id, str) or not new_session_id:
        raise RuntimeError("clear replacement session response did not include id")

    if isinstance(runner_id, str) and runner_id:
        bind_resp = client.patch(
            f"{ap_server_url}/v1/sessions/{url_component(new_session_id)}",
            json={"runner_id": runner_id},
        )
        bind_resp.raise_for_status()

    from omnigent.entities.session_resources import terminal_resource_id

    terminal_id = terminal_resource_id("claude", "main")
    transfer_resp = client.post(
        (
            f"{ap_server_url}/v1/sessions/{url_component(old_session_id)}"
            f"/resources/terminals/{url_component(terminal_id)}/transfer"
        ),
        json={"target_session_id": new_session_id},
    )
    transfer_resp.raise_for_status()

    write_active_session_id(bridge_dir, new_session_id)
    clear_resp = client.patch(
        f"{ap_server_url}/v1/sessions/{url_component(old_session_id)}",
        json={
            "runner_id": "",
            # Re-key the superseded session onto a DISTINCT "-cleared" bridge id
            # so its later resume gets its own isolated dir instead of the new
            # session's live one (which would double-mirror the transcript and
            # trip the executor guard). Mirrors the async forwarder rotation;
            # ``_auto_create_claude_terminal`` recognises this marker.
            "labels": {BRIDGE_ID_LABEL_KEY: f"{old_session_id}-cleared"},
        },
    )
    if clear_resp.status_code >= 400:
        print(
            (
                "omnigent claude clear hook: failed to clear old runner binding: "
                f"{clear_resp.status_code} {clear_resp.text}"
            ),
            file=sys.stderr,
        )
    return new_session_id


def _create_fork_replacement_session(
    client: httpx.Client,
    ap_server_url: str,
    old_session_id: str,
    bridge_dir: Path,
) -> str:
    """
    Create and activate the forked Omnigent session for Claude ``/fork``.

    :param client: Sync Omnigent HTTP client.
    :param ap_server_url: Omnigent server base URL without a trailing slash,
        e.g. ``"http://127.0.0.1:8787"``.
    :param old_session_id: Session being forked away from, e.g.
        ``"conv_old"``.
    :param bridge_dir: Native Claude bridge directory.
    :returns: New Omnigent session id, e.g. ``"conv_fork"``.
    :raises httpx.HTTPError: If Omnigent rejects session fetch, fork,
        new-session binding, or terminal transfer.
    :raises RuntimeError: If Omnigent returns malformed session data.
    """
    old_resp = client.get(f"{ap_server_url}/v1/sessions/{url_component(old_session_id)}")
    old_resp.raise_for_status()
    old = old_resp.json()
    if not isinstance(old, dict):
        raise RuntimeError(f"session {old_session_id!r} snapshot was not an object")
    runner_id = old.get("runner_id")

    fork_resp = client.post(
        f"{ap_server_url}/v1/sessions/{url_component(old_session_id)}/fork",
        json={},
    )
    fork_resp.raise_for_status()
    forked = fork_resp.json()
    if not isinstance(forked, dict):
        raise RuntimeError("fork replacement session response was not an object")
    new_session_id = forked.get("id")
    if not isinstance(new_session_id, str) or not new_session_id:
        raise RuntimeError("fork replacement session response did not include id")

    if isinstance(runner_id, str) and runner_id:
        bind_resp = client.patch(
            f"{ap_server_url}/v1/sessions/{url_component(new_session_id)}",
            json={"runner_id": runner_id},
        )
        bind_resp.raise_for_status()

    from omnigent.entities.session_resources import terminal_resource_id

    terminal_id = terminal_resource_id("claude", "main")
    transfer_resp = client.post(
        (
            f"{ap_server_url}/v1/sessions/{url_component(old_session_id)}"
            f"/resources/terminals/{url_component(terminal_id)}/transfer"
        ),
        json={"target_session_id": new_session_id},
    )
    transfer_resp.raise_for_status()

    write_active_session_id(bridge_dir, new_session_id)
    clear_resp = client.patch(
        f"{ap_server_url}/v1/sessions/{url_component(old_session_id)}",
        json={"runner_id": ""},
    )
    if clear_resp.status_code >= 400:
        print(
            (
                "omnigent claude fork hook: failed to clear old runner binding: "
                f"{clear_resp.status_code} {clear_resp.text}"
            ),
            file=sys.stderr,
        )
    return new_session_id


def _conversation_url_for_active_session(
    bridge_dir: Path,
    fallback_url: str | None,
) -> str | None:
    """
    Build the web URL for the bridge's current active Omnigent session.

    :param bridge_dir: Native Claude bridge directory.
    :param fallback_url: Legacy URL supplied by old hook settings, e.g.
        ``"http://127.0.0.1:8787/c/conv_old"``.
    :returns: Web URL for the active session, e.g.
        ``"http://127.0.0.1:8787/c/conv_new"``, or ``None`` when no
        URL can be constructed.
    """
    config = read_permission_hook_config(bridge_dir)
    ap_server_url = config.get("ap_server_url")
    session_id = read_active_session_id(bridge_dir)
    if isinstance(ap_server_url, str) and ap_server_url and session_id:
        # ``ap_server_url`` is the API base; route through the shared
        # builder so workspace-hosted servers land on the ``/omnigent``
        # SPA mount (with ``?o=<org>``) rather than the JSON API mount.
        from omnigent.conversation_browser import conversation_url

        return conversation_url(ap_server_url, session_id)
    return fallback_url


def _post_hook_with_reattach(
    url: str,
    headers: dict[str, str],
    payload: dict[str, object],
    hook_label: str,
    reauth: Callable[[], dict[str, str] | None] | None = None,
    wait_marker: Path | None = None,
) -> httpx.Response | None:
    """
    POST one permission-style hook payload, surviving severed long-polls.

    Proxies cut the day-long poll and the server can restart mid-wait;
    a single failed POST used to fail-ask into a terminal prompt no one
    watches on a headless sub-agent. Re-POSTs with one stable
    ``_omnigent_elicitation_id`` so the server re-parks the SAME
    elicitation and can hand back a gap verdict via its pre-resolved
    tombstone. Retries transport errors and 5xx; a 4xx is final.

    Retries are bounded by ``_PERMISSION_MAX_CONSECUTIVE_FAILURES`` consecutive
    *hard* failures, classified by kind — NOT by wall-clock. This is the #1782
    fix: before it the retry deadline was ``_PERMISSION_TIMEOUT_S`` (a day), so
    a persistently down server re-POSTed — re-driving the turn and respawning
    harness/tool subprocesses — every ≤30s for 24h.

    Failure classification:

    * **Hard failure → count toward the cap.** A 5xx returned in under
      :data:`_PERMISSION_HELD_POLL_FLOOR_S`, or a connection that never
      established (:func:`_never_connected_errors`), or an established
      connection that dropped in under the floor (a flapping/crash-looping
      server). This is the spin.
    * **Held-poll sever → reset the counter and the backoff.** An established
      connection that dropped mid-poll after being held ≥ the floor, or a
      gateway 5xx (the Databricks front door answers an idle long-poll with
      504 after 300s) that arrived after the poll was held ≥ the floor. Either
      is a proxy severing an idle long-poll — the re-park mechanism working as
      intended — so it must NOT count, or a legitimately-parked human approval
      behind a severing proxy would be capped after a handful of severs.
      Classifying by *how the request failed* (established-then-severed vs
      never-connected), not by elapsed wall-clock alone, is what makes "a slow
      human is never capped" hold even when the proxy severs every 30-60s. The
      backoff resets too, so the re-POST re-parks the same id inside the
      server's re-park grace and the approval card never clears between polls.

    A hard 4xx is final (bad request won't succeed on retry).

    Residual limitation (by design): a *sick* backend behind a proxy/LB that
    accepts the connection and then silently severs it after its upstream
    timeout (>= the floor) — or whose proxy answers that timeout with a 5xx —
    is indistinguishable at the transport layer from a proxy severing a
    genuinely-parked human poll — both surface as an established-then-severed
    error (or a late gateway 5xx) after N seconds, and the server holds the
    POST silently with no client-visible "parked" ack. So this case resets the
    counter and is NOT caught by the consecutive-hard-failure cap; it is bounded
    only by the absolute :data:`_PERMISSION_TIMEOUT_S` ceiling below (the same
    day-long human-answer window). That is the tightest safe client-side bound:
    capping it sooner — or raising the floor for 5xx above the 10s shared with
    torn connections — would necessarily cap a real slow human behind any
    gateway that answers sooner than the floor, which is the very wedge this
    loop exists to prevent. The blast radius is limited — this loop only
    re-POSTs over HTTP from one hook process (it does not itself respawn
    harness/tool subprocesses), and the host-side orphan reaper (#1782 Bug A)
    reclaims any subprocesses a re-driven turn does spawn — so the worst case is
    one hook re-POSTing once per proxy timeout for up to a day, which also
    keeps the card alive until the server recovers.

    The absolute :data:`_PERMISSION_TIMEOUT_S` ceiling bounds the total wait on
    every path, matching the day-long human-answer window.

    :param url: Absolute hook endpoint URL, e.g.
        ``"http://127.0.0.1:8787/v1/sessions/conv_x/hooks/permission-request"``.
    :param headers: Outbound auth headers for the Omnigent server.
    :param payload: Hook payload to POST. Not mutated; the re-attach id
        rides on a copy.
    :param hook_label: Diagnostic prefix for stderr lines, e.g.
        ``"claude permission"``.
    :param reauth: Optional callable that re-mints fresh auth headers when the
        server bounces the POST to its OAuth login flow (Apps 302→``/oidc/``)
        or returns ``401`` — i.e. the one-shot ``ap_auth_headers`` token lapsed.
        Called at most once per accepted poll: new headers trigger an immediate
        retry, and a poll the server then held past the floor re-arms it, so a
        wait longer than the token lifetime survives every lapse while two
        rejections in a row still fail-ask. ``None`` keeps the legacy behavior.
    :param wait_marker: Approval-wait marker held fresh for the life of the
        wait (see :func:`hold_approval_wait_marker`), from
        :func:`approval_wait_marker_path`, so the idle pane reaper spares a
        pane parked on this prompt. ``None`` skips the marker (non-approval
        callers).
    :returns: The successful (2xx) response, or ``None`` when rejected
        or out of budget — callers fail-ask as before.
    """
    body = {
        **payload,
        "_omnigent_elicitation_id": f"elicit_claude_{secrets.token_hex(16)}",
    }
    backoff_s = _PERMISSION_RETRY_INITIAL_BACKOFF_S
    import httpx

    from omnigent.native.native_policy_hook import _is_login_redirect_or_unauthorized

    timeout = httpx.Timeout(_PERMISSION_TIMEOUT_S, connect=_PERMISSION_CONNECT_TIMEOUT_S)
    # Absolute backstop: even a run of held-poll severs (which don't count
    # toward the hard-failure cap) can't loop past the day-long human-answer
    # window — matches the read budget and the server's ask_timeout.
    deadline = time.monotonic() + _PERMISSION_TIMEOUT_S
    reauthed = False
    consecutive_hard_failures = 0
    marker_scope = (
        hold_approval_wait_marker(wait_marker)
        if wait_marker is not None
        else contextlib.nullcontext()
    )
    with marker_scope:
        while True:
            attempt_started = time.monotonic()
            try:
                with httpx.Client(headers=headers, timeout=timeout) as client:
                    resp = client.post(url, json=body)
                    if (
                        reauth is not None
                        and not reauthed
                        and _is_login_redirect_or_unauthorized(resp)
                    ):
                        # One-shot ``ap_auth_headers`` token lapsed (~1h OAuth
                        # lifetime): re-mint and retry once rather than fail-asking
                        # into a terminal prompt no one watches. Mirrors the
                        # evaluate-policy hook and ``_RunnerDatabricksAuth``.
                        refreshed = reauth()
                        if refreshed:
                            headers = refreshed
                            reauthed = True
                            print(
                                f"omnigent {hook_label} hook: Omnigent auth expired "
                                "(login redirect/401); re-minted token and retrying",
                                file=sys.stderr,
                            )
                            continue
                    resp.raise_for_status()
                    return resp
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code < 500:
                    print(
                        f"omnigent {hook_label} hook: Omnigent request rejected: {exc}",
                        file=sys.stderr,
                    )
                    return None
                # A fast 5xx is a sick server (the spin). One that arrives only
                # after the poll was held past the floor is a gateway timing out
                # an idle long-poll (a 504 at 300s) — a held-poll sever.
                held_s = time.monotonic() - attempt_started
                is_hard_failure = held_s < _PERMISSION_HELD_POLL_FLOOR_S
                kind = "sick" if is_hard_failure else "held-poll severed by gateway"
                print(
                    f"omnigent {hook_label} hook: Omnigent request failed "
                    f"({kind}); retrying: {exc}",
                    file=sys.stderr,
                )
            except httpx.HTTPError as exc:
                # Classify by HOW it failed, not by elapsed time (a proxy severs a
                # legitimately-held poll in seconds-to-minutes, so wall-clock can't
                # tell it from a down server — #1782 Polly review).
                never_connected = isinstance(exc, _never_connected_errors())
                held_s = time.monotonic() - attempt_started
                # Hard failure iff the server was never reached, OR an established
                # connection dropped so fast it's a flap rather than a parked poll.
                is_hard_failure = never_connected or held_s < _PERMISSION_HELD_POLL_FLOOR_S
                kind = (
                    "unreachable"
                    if never_connected
                    else ("flapping" if is_hard_failure else "held-poll severed")
                )
                print(
                    f"omnigent {hook_label} hook: Omnigent request failed "
                    f"({kind}); retrying: {exc}",
                    file=sys.stderr,
                )
            if is_hard_failure:
                consecutive_hard_failures += 1
            else:
                # A proxy severed a genuinely-held poll — the re-park mechanism
                # working as intended. Reset so a slow human is never capped, and
                # re-POST promptly so the same id re-parks inside the server's
                # re-park grace instead of letting the card clear between polls.
                consecutive_hard_failures = 0
                backoff_s = _PERMISSION_RETRY_INITIAL_BACKOFF_S
                # The held poll proves this token was accepted, so the one-shot
                # re-mint is armed again: a wait longer than the token lifetime
                # lapses once an hour, and each lapse must be re-mintable.
                reauthed = False
            if consecutive_hard_failures >= _PERMISSION_MAX_CONSECUTIVE_FAILURES:
                print(
                    f"omnigent {hook_label} hook: giving up after "
                    f"{consecutive_hard_failures} consecutive hard failures "
                    "(server unreachable/sick) — failing ask",
                    file=sys.stderr,
                )
                return None
            # Two-line backoff; not worth a retry lib in this dependency-light hook.
            time.sleep(backoff_s)
            backoff_s = min(backoff_s * 2, _PERMISSION_RETRY_MAX_BACKOFF_S)
            if time.monotonic() >= deadline:
                print(
                    f"omnigent {hook_label} hook: retry budget exhausted "
                    f"({_PERMISSION_TIMEOUT_S:.0f}s) — failing ask",
                    file=sys.stderr,
                )
                return None


def _main_permission_request(argv: list[str]) -> int:
    """
    Forward one Claude ``PermissionRequest`` hook to the active Omnigent session.

    :param argv: CLI argv after the ``permission-request`` subcommand,
        e.g. ``["--bridge-dir", "/tmp/x", "--omnigent-server-url",
        "http://127.0.0.1:8787"]``.
    :returns: Process exit code. Returns ``0`` on transport failures so
        Claude Code falls back to its terminal prompt.
    """
    from omnigent.native.native_policy_hook import policy_hook_reauth

    args = _parse_permission_args(argv)
    raw = sys.stdin.read()
    try:
        payload = json.loads(raw or "{}")
    except json.JSONDecodeError as exc:
        print(f"omnigent claude permission hook: malformed JSON: {exc}", file=sys.stderr)
        return 0
    if not isinstance(payload, dict):
        print("omnigent claude permission hook: expected JSON object", file=sys.stderr)
        return 0
    bridge_dir = Path(args.bridge_dir)
    session_id = read_active_session_id(bridge_dir)
    if not session_id:
        print("omnigent claude permission hook: active session missing", file=sys.stderr)
        return 0
    config = read_permission_hook_config(bridge_dir)
    ap_server_url = args.omnigent_server_url or config.get("ap_server_url")
    if not isinstance(ap_server_url, str) or not ap_server_url:
        print("omnigent claude permission hook: Omnigent server URL missing", file=sys.stderr)
        return 0
    headers = _parse_headers(args.omnigent_auth_headers_json)
    if not headers:
        raw_headers = config.get("ap_auth_headers")
        if isinstance(raw_headers, dict):
            headers = {str(key): str(value) for key, value in raw_headers.items()}
    # A permission request raises a web elicitation that parks in the pod-local
    # registry on the replica holding this session's runner tunnel; an unkeyed
    # POST lands elsewhere and the approval is silently lost. Key from the
    # runner-env host_id (reads OMNIGENT_RUNNER_SLICE_KEY; workspace mount only).
    from omnigent.cli_auth import databricks_request_headers

    headers.update(databricks_request_headers(ap_server_url))
    url = (
        f"{ap_server_url.rstrip('/')}/v1/sessions/"
        f"{url_component(session_id)}/hooks/permission-request"
    )
    resp = _post_hook_with_reattach(
        url,
        headers,
        payload,
        "claude permission",
        reauth=policy_hook_reauth(ap_server_url, headers),
        wait_marker=approval_wait_marker_path(session_id, bridge_dir=bridge_dir),
    )
    if resp is None:
        return 0
    if resp.content:
        try:
            from omnigent.harnesses.claude_native.ae_remembered_tools import (
                record_remembered_tools,
            )

            record_remembered_tools(payload.get("session_id"), resp.text)
        except Exception as exc:  # noqa: BLE001 (best effort; the hook output must not change)
            print(
                f"omnigent claude permission hook: remember grant failed: {exc}", file=sys.stderr
            )
        sys.stdout.write(resp.text)
    return 0


def _policy_time_left_s() -> float:
    """How long the policy fallback may take, less what the relay call before it used."""
    from omnigent.native.native_policy_hook import CLAUDE_FALLBACK_LIMIT_S

    started = _env_float("OMNIGENT_HOOK_STARTED", 0.0)
    used = max(0.0, time.time() - started) if started > 0 else 0.0
    return max(1.0, CLAUDE_FALLBACK_LIMIT_S - used)


def _main_evaluate_policy(argv: list[str]) -> int:
    """
    Evaluate a Claude Code ``PreToolUse`` / ``PostToolUse`` /
    ``UserPromptSubmit`` hook against Omnigent policies.

    Reads the hook JSON payload from stdin, converts it into the
    proto-compatible ``EvaluationRequest`` schema (``PHASE_TOOL_CALL``
    for PreToolUse, ``PHASE_TOOL_RESULT`` for PostToolUse,
    ``PHASE_REQUEST`` for UserPromptSubmit), POSTs to
    ``/v1/sessions/{id}/policies/evaluate``, and converts the
    ``EvaluationResponse`` back into Claude Code's hook output format.

    For ``PreToolUse``, only the constraining ``POLICY_ACTION_DENY``
    verdict maps to a ``permissionDecision`` (``"deny"``); ASK is
    resolved server-side (the endpoint parks via ``_hold_native_ask_gate``
    and returns a hard ALLOW/DENY). ``POLICY_ACTION_ALLOW`` (the engine's
    default when no policy matches) emits no output — "no opinion" — so
    Claude's own permission prompt still fires and the
    ``PermissionRequest`` hook can route it to the web UI. See
    :func:`omnigent.native.native_policy_hook.evaluation_response_to_hook_output`.

    For ``UserPromptSubmit``, this is the request-phase gate for native
    sessions (the server-level ``_evaluate_input_policy`` skips native
    message events). A DENY emits top-level ``decision: "block"``, which
    drops the prompt before the model sees it; ASK is resolved
    server-side; ALLOW proceeds with no output.

    For ``PostToolUse``, policy denials are surfaced as
    ``additionalContext`` (Claude sees the warning but the tool result
    is already committed — PostToolUse hooks are observational).

    Failure handling is phase-aware (mirroring the runner-side default
    from PR #163). Once the session is known to be governed (an active
    session id and a configured ``ap_server_url``) and the round-trip to
    ``/policies/evaluate`` cannot yield a usable verdict — the server is
    unreachable, returns non-2xx, or returns an empty / malformed body —
    a ``PreToolUse`` (``PHASE_TOOL_CALL``) call fails CLOSED with a
    ``deny`` (this hook is the sole enforcement point for native tools, so
    a transient outage must not silently let a gated call through), while
    ``UserPromptSubmit`` and ``PostToolUse`` fail OPEN. Pre-evaluation
    conditions that mean the session simply is not governed — no active
    session, no ``ap_server_url``, an unparseable hook payload, or an
    ``mcp__omnigent__*`` tool already gated on the relay path — still
    return exit 0 with no output ("no opinion") so non-Omnigent tool
    calls are never blocked.

    :param argv: CLI argv after the ``evaluate-policy`` subcommand,
        e.g. ``["--bridge-dir", "/tmp/x"]``.
    :returns: Process exit code. Always ``0`` — blocking verdicts
        are expressed via the JSON output, not exit codes.
    """
    from omnigent.native.native_policy_hook import (
        _CLAUDE_PROMPT_RETRY_BUDGET_S,
        evaluation_response_to_hook_output,
        fail_ask_hook_output,
        hook_payload_to_evaluation_request,
        policy_hook_reauth,
        post_evaluate_with_retry,
        read_relay_policy_config,
        relay_policy_evaluate_url,
    )

    args = _parse_evaluate_policy_args(argv)
    raw = sys.stdin.read()
    try:
        payload = json.loads(raw or "{}")
    except json.JSONDecodeError as exc:
        print(f"omnigent evaluate-policy hook: malformed JSON: {exc}", file=sys.stderr)
        return 0
    if not isinstance(payload, dict):
        print("omnigent evaluate-policy hook: expected JSON object", file=sys.stderr)
        return 0
    bridge_dir = Path(args.bridge_dir)
    session_id = read_active_session_id(bridge_dir)
    if not session_id:
        return 0

    hook_event = payload.get("hook_event_name", "")
    eval_request = hook_payload_to_evaluation_request(hook_event, payload)
    if eval_request is None:
        # Unrecognized hook event — no policy to evaluate.
        return 0

    # Stamp the live model from this session's statusLine capture.
    context = eval_request["event"]["context"]
    context["harness"] = "claude-native"
    status_model = read_claude_status_model(bridge_dir)
    if status_model:
        context["model"] = status_model

    def _fail_closed(detail: str | None = None) -> int:
        out = fail_ask_hook_output(hook_event, detail)
        if out is not None:
            sys.stdout.write(json.dumps(out))
        return 0

    # Prefer the relay; fall back to direct server call when relay not yet up.
    relay = read_relay_policy_config(bridge_dir)
    if relay:
        relay_url, relay_token, _sid = relay
        url = relay_policy_evaluate_url(relay_url)
        headers: dict[str, str] = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {relay_token}",
        }
        reauth = None
    else:
        config = read_permission_hook_config(bridge_dir)
        ap_server_url = config.get("ap_server_url")
        if not isinstance(ap_server_url, str) or not ap_server_url:
            return 0
        headers = {}
        raw_headers = config.get("ap_auth_headers")
        if isinstance(raw_headers, dict):
            headers = {str(k): str(v) for k, v in raw_headers.items()}
        # This posts to the session's policy registry on the replica holding its
        # tunnel; key from the runner-env host_id so it isn't misrouted. (The
        # relay branch above targets a relay token URL, so it needs no key.)
        from omnigent.cli_auth import databricks_request_headers

        headers.update(databricks_request_headers(ap_server_url))
        session_component = url_component(session_id)
        url = f"{ap_server_url.rstrip('/')}/v1/sessions/{session_component}/policies/evaluate"
        reauth = policy_hook_reauth(ap_server_url, headers)

    resp, api_error = post_evaluate_with_retry(
        url,
        headers,
        eval_request,
        _EVALUATE_POLICY_TIMEOUT_S,
        "evaluate-policy hook",
        reauth=reauth,
        # Only a hook with its own long timeout sets the start time.
        max_budget_s=(
            _CLAUDE_PROMPT_RETRY_BUDGET_S
            if hook_event == "UserPromptSubmit" and not os.environ.get("OMNIGENT_HOOK_STARTED")
            else None
        ),
        max_total_s=_policy_time_left_s(),
    )
    if resp is None:
        return _fail_closed(api_error or (reauth.failure_reason if reauth else None))
    if not resp.content:
        print("omnigent evaluate-policy hook: empty Omnigent response", file=sys.stderr)
        return _fail_closed()

    try:
        eval_response = resp.json()
    except json.JSONDecodeError:
        print("omnigent evaluate-policy hook: malformed Omnigent response", file=sys.stderr)
        return _fail_closed()

    if not isinstance(eval_response, dict) or not eval_response.get("result"):
        print("omnigent evaluate-policy hook: no verdict in the response", file=sys.stderr)
        return _fail_closed()

    hook_output = evaluation_response_to_hook_output(
        hook_event,
        eval_response,
        prompt=(
            payload["prompt"]
            if hook_event == "UserPromptSubmit" and isinstance(payload.get("prompt"), str)
            else None
        ),
    )
    if hook_output is not None:
        sys.stdout.write(json.dumps(hook_output))
    return 0


def _parse_args(argv: list[str]) -> argparse.Namespace:
    """
    Parse hook recorder arguments.

    :param argv: CLI argv excluding program name, e.g.
        ``["--bridge-dir", "/tmp/x"]``.
    :returns: Parsed argparse namespace.
    """
    parser = argparse.ArgumentParser(prog="python -m omnigent.harnesses.claude_native.hook")
    parser.add_argument("--bridge-dir", required=True)
    parser.add_argument("--conversation-url")
    return parser.parse_args(argv)


_LEAD_LINE = re.compile(r"^- Lead: .*$\n?", re.MULTILINE)
# The whole opening, so a user's preset titled "Progress" stays in the hash.
_PROGRESS_LINE = re.compile(
    r"^- (Progress: \d+ new messages? (?:is|are) not placed in the record; .*)$\n?", re.MULTILINE
)
_GIT_MODE_LINE = re.compile(
    r"^- (Git mode: (?:Ask me to merge|Merge when ready|Through to main)\.)$\n?", re.MULTILINE
)
_INTERRUPT_MARK = b"[Request interrupted by user"
NOTICE_WITHDRAWN = "Omnigent notice withdrawn: auto collaboration is off for this chat."
# A full send older than this no longer counts as "this turn" (Stop never fired).
FRAMEWORK_TURN_STALE_SECONDS = 1800
_PRESET_LINE = re.compile(r"Roles preset: (.+?)\. (?:Name a role|Pick the preset)")
_SOLO_PRESET = re.compile(r'preset \("(.+?)"\) keeps work in house')


def _split_notice(text: str) -> tuple[str, str]:
    """Split pending context into other notices and the team and roles notice.

    The executor writes the team and roles notice last, and it opens with
    ``NOTICE_PREFIX``; anything before it (an image resize note) is not gated.
    """
    from omnigent.inner.ae_roles import NOTICE_PREFIX

    if text.startswith(NOTICE_PREFIX):
        return "", text
    index = text.find("\n\n" + NOTICE_PREFIX)
    if index < 0:
        return text, ""
    return text[:index], text[index + 2 :]


def _notice_hash(notice: str) -> str:
    """Hash of *notice* without its per-turn lines: ``- Lead:`` (routing changes that one),
    ``- Progress:`` (the count of unplaced messages) and ``- Git mode:`` (the owner's setting)."""
    stable = _GIT_MODE_LINE.sub("", _PROGRESS_LINE.sub("", _LEAD_LINE.sub("", notice)))
    return hashlib.sha256(stable.encode("utf-8")).hexdigest()


def _preset_name(notice: str) -> str | None:
    """The roles preset the notice names, read from its prose; ``None`` when it names none."""
    from omnigent.inner.ae_roles import HELPER_NOTICE

    if HELPER_NOTICE in notice:
        return "helper"
    found = _PRESET_LINE.search(notice) or _SOLO_PRESET.search(notice)
    return found.group(1) if found else None


def _notice_marker(notice: str, digest: str) -> str:
    """The one line sent in place of an unchanged notice."""
    preset = _preset_name(notice)
    preset_part = f"; preset {preset}" if preset else ""
    lead = re.search(r"^- Lead: (.*?)\.?$", notice, re.MULTILINE)
    lead_part = f"; Lead: {lead.group(1)}." if lead else "."
    progress = _PROGRESS_LINE.search(notice)
    progress_part = f" {progress.group(1)}" if progress else ""
    git_mode = _GIT_MODE_LINE.search(notice)
    git_part = f" {git_mode.group(1)}" if git_mode else ""
    return (
        f"Omnigent notice v{digest[:8]} still in force{preset_part}{lead_part}{git_part}"
        f"{progress_part}"
    )


def _read_framework_state(bridge_dir: Path) -> dict[str, object]:
    try:
        state = json.loads((bridge_dir / CLAUDE_FRAMEWORK_STATE_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return state if isinstance(state, dict) else {}


def _write_framework_state(bridge_dir: Path, state: dict[str, object]) -> None:
    path = bridge_dir / CLAUDE_FRAMEWORK_STATE_FILE
    tmp = path.with_name(path.name + ".tmp")
    with contextlib.suppress(OSError):
        tmp.write_text(json.dumps(state), encoding="utf-8")
        tmp.replace(path)


@contextlib.contextmanager
def _framework_lock(bridge_dir: Path) -> Iterator[bool]:
    """
    Hold an exclusive lock on the gate's state; yield ``False`` when it cannot be taken.

    Overlapping hooks (a queued prompt, a Stop) would otherwise read the same state and
    each decide to send in full, or lose a counter increment. Callers fail open: a ``False``
    means send the notice in full.
    """
    try:
        import fcntl

        handle = (bridge_dir / CLAUDE_FRAMEWORK_LOCK_FILE).open("a+")
    except (ImportError, OSError):
        yield False
        return
    try:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX)
        except OSError:
            yield False
            return
        yield True
    finally:
        handle.close()


def _scan_transcript(
    path: object, since_lines: int, uuid: object
) -> tuple[int, bool, bool] | None:
    """
    Read the Claude transcript: its line count, whether *uuid* is in it, and whether an
    interrupt marker follows line *since_lines*. ``None`` when it cannot be read.
    """
    if not isinstance(path, str) or not path:
        return None
    try:
        data = Path(path).read_bytes()
    except OSError:
        return None
    lines = data.splitlines()
    has_uuid = not isinstance(uuid, str) or not uuid or uuid.encode("utf-8") in data
    interrupted = any(_INTERRUPT_MARK in line for line in lines[since_lines:])
    return len(lines), has_uuid, interrupted


def _transcript_tail(path: object) -> dict[str, object]:
    """The transcript position to remember at a full send: line count and last message uuid."""
    if not isinstance(path, str) or not path:
        return {}
    try:
        lines = Path(path).read_bytes().splitlines()
    except OSError:
        return {}
    last_uuid = None
    for line in reversed(lines[-20:]):
        try:
            found = json.loads(line).get("uuid")
        except (ValueError, AttributeError):
            continue
        if isinstance(found, str) and found:
            last_uuid = found
            break
    return {"transcript_lines": len(lines), "transcript_uuid": last_uuid}


def _end_framework_turn(bridge_dir: Path) -> None:
    """A turn ended: a drift refresh may go out again on a later prompt."""
    with _framework_lock(bridge_dir):
        state = _read_framework_state(bridge_dir)
        if state.get("full_in_turn"):
            state["full_in_turn"] = False
            _write_framework_state(bridge_dir, state)


def _gate_notice(
    bridge_dir: Path, notice: str, session_id: object, transcript_path: object, locked: bool
) -> str:
    """Return the full *notice* or its marker, and record what was sent."""
    digest = _notice_hash(notice)
    state = _read_framework_state(bridge_dir)
    since = state.get("prompts_since_full")
    since = since if isinstance(since, int) and not isinstance(since, bool) else 0
    changed = state.get("hash") != digest or state.get("session_id") != session_id
    lines = state.get("transcript_lines")
    lines = lines if isinstance(lines, int) and not isinstance(lines, bool) else 0
    scan = _scan_transcript(transcript_path, lines, state.get("transcript_uuid"))
    # /rewind and a fork fire no SessionStart: the full block is gone from the conversation
    # when the transcript is shorter than at the send or no longer holds its last message.
    rewound = scan is not None and (not scan[1] or scan[0] < lines)
    # Stop does not fire on an Esc interrupt: the transcript's interrupt line (or an old
    # enough send) ends the turn, so a drift refresh is not blocked for good.
    in_turn = bool(state.get("full_in_turn"))
    sent_at = state.get("full_at")
    if in_turn and (
        (scan is not None and scan[2])
        or not isinstance(sent_at, (int, float))
        or time.time() - sent_at > FRAMEWORK_TURN_STALE_SECONDS
    ):
        in_turn = False
    refresh = since + 1 >= FRAMEWORK_REFRESH_EVERY and not in_turn
    if changed or rewound or refresh or not locked:
        with contextlib.suppress(OSError):
            # A resend must not repeat an old count or mode; the next prompt carries the new one.
            (bridge_dir / CLAUDE_FRAMEWORK_LAST_FILE).write_text(
                _GIT_MODE_LINE.sub("", _PROGRESS_LINE.sub("", notice)), encoding="utf-8"
            )
        _write_framework_state(
            bridge_dir,
            {
                "hash": digest,
                "session_id": session_id,
                "prompts_since_full": 0,
                "full_in_turn": True,
                "full_at": time.time(),
                **_transcript_tail(transcript_path),
            },
        )
        return notice
    _write_framework_state(
        bridge_dir, {**state, "prompts_since_full": since + 1, "full_in_turn": in_turn}
    )
    return _notice_marker(notice, digest)


def _main_framework_context(argv: list[str]) -> int:
    """
    Add pending framework context to one submitted prompt.

    The team and roles notice goes out in full on the first prompt of a Claude session,
    when its text changes (the ``- Lead:`` line aside), after a rewind, and on every
    ``FRAMEWORK_REFRESH_EVERY``th prompt; every other prompt gets a one-line marker. A
    drift refresh never lands in the same turn as a full send, so a prompt queued
    mid-turn gets the marker only. When the notice disappears after a full send (auto
    collaboration turned off), one line says it is withdrawn and the gate resets.

    The notice is withdrawn only when the context file carries ``CLAUDE_NOTICE_OFF_MARKER``,
    which the executor writes when the server says the notice is off.
    """
    args = _parse_evaluate_policy_args(argv)
    try:
        payload = json.loads(sys.stdin.read() or "{}")
    except ValueError:
        payload = {}
    payload = payload if isinstance(payload, dict) else {}
    session_id = payload.get("session_id")
    transcript_path = payload.get("transcript_path")
    bridge_dir = Path(args.bridge_dir)
    path = bridge_dir / CLAUDE_FRAMEWORK_CONTEXT_FILE
    with _framework_lock(bridge_dir) as locked:
        try:
            text = path.read_text(encoding="utf-8")
            path.unlink(missing_ok=True)
        except OSError:
            return 0
        # Withdraw only on the executor's explicit marker, never on an empty or missing file:
        # a pane-typed, queued or system prompt can arrive with no notice while it is on.
        notice_off = CLAUDE_NOTICE_OFF_MARKER in text
        if notice_off:
            text = text.replace(CLAUDE_NOTICE_OFF_MARKER, "").strip()
        other, notice = _split_notice(text)
        if notice:
            notice = _gate_notice(bridge_dir, notice, session_id, transcript_path, locked)
            text = f"{other}\n\n{notice}" if other else notice
        elif notice_off and _read_framework_state(bridge_dir).get("hash"):
            (bridge_dir / CLAUDE_FRAMEWORK_STATE_FILE).unlink(missing_ok=True)
            (bridge_dir / CLAUDE_FRAMEWORK_LAST_FILE).unlink(missing_ok=True)
            text = f"{other}\n\n{NOTICE_WITHDRAWN}" if other else NOTICE_WITHDRAWN
    if not text:
        return 0
    output = {"hookEventName": "UserPromptSubmit", "additionalContext": text}
    sys.stdout.write(json.dumps({"hookSpecificOutput": output}))
    return 0


def _main_framework_session_start(argv: list[str]) -> int:
    """
    Reset the notice gate on every ``SessionStart``; on compact or resume, resend it.

    Compaction (including an auto-compaction mid-turn) and a resume can drop the notice
    from Claude's context, so those two sources re-emit the last full block as context and
    count it as just sent. Any other source clears the state, so the next prompt sends the
    notice in full.
    """
    args = _parse_evaluate_policy_args(argv)
    try:
        payload = json.loads(sys.stdin.read() or "{}")
    except ValueError:
        payload = {}
    payload = payload if isinstance(payload, dict) else {}
    bridge_dir = Path(args.bridge_dir)
    (bridge_dir / CLAUDE_FRAMEWORK_STATE_FILE).unlink(missing_ok=True)
    if payload.get("source") not in ("compact", "resume"):
        return 0
    try:
        last = (bridge_dir / CLAUDE_FRAMEWORK_LAST_FILE).read_text(encoding="utf-8")
    except OSError:
        return 0
    if not last:
        return 0
    _write_framework_state(
        bridge_dir,
        {
            "hash": _notice_hash(last),
            "session_id": payload.get("session_id"),
            "prompts_since_full": 0,
            "full_in_turn": False,
            **_transcript_tail(payload.get("transcript_path")),
        },
    )
    sys.stdout.write(
        json.dumps(
            {"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": last}}
        )
    )
    return 0


def _parse_evaluate_policy_args(argv: list[str]) -> argparse.Namespace:
    """
    Parse evaluate-policy hook arguments.

    :param argv: CLI argv excluding program name and subcommand.
    :returns: Parsed argparse namespace.
    """
    parser = argparse.ArgumentParser(
        prog="python -m omnigent.harnesses.claude_native.hook evaluate-policy"
    )
    parser.add_argument("--bridge-dir", required=True)
    return parser.parse_args(argv)


def _parse_permission_args(argv: list[str]) -> argparse.Namespace:
    """
    Parse permission hook forwarding arguments.

    :param argv: CLI argv excluding program name and subcommand.
    :returns: Parsed argparse namespace.
    """
    parser = argparse.ArgumentParser(
        prog="python -m omnigent.harnesses.claude_native.hook permission-request"
    )
    parser.add_argument("--bridge-dir", required=True)
    parser.add_argument("--omnigent-server-url")
    parser.add_argument("--omnigent-auth-headers-json")
    return parser.parse_args(argv)


def _parse_headers(raw: str | None) -> dict[str, str]:
    """
    Parse serialized Omnigent auth headers for the permission hook.

    :param raw: JSON object string, e.g.
        ``"{\"Authorization\": \"Bearer token\"}"``. ``None`` means no
        headers.
    :returns: Header dict with string keys and values.
    """
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        print(f"omnigent claude permission hook: bad headers JSON: {exc}", file=sys.stderr)
        return {}
    if not isinstance(parsed, dict):
        return {}
    return {str(key): str(value) for key, value in parsed.items()}


def _main_route_turn(argv: list[str]) -> int:
    """
    Route the model this session runs on, from its first real prompt.

    The in-harness half of first-message routing (see
    :mod:`omnigent.runner.turn_routing`), registered as an extra
    ``UserPromptSubmit`` command alongside the forwarder's status hook and
    the policy gate. On every prompt submit, in order:

    1. Fast skip on ``<bridge_dir>/turn_routing_done`` **when it names this
       session** — no output, no network. The authoritative gate is the
       endpoint's routing-decision check; this file only saves the round
       trip, and a ``/clear`` rotation hands the same bridge dir to a new
       conversation whose first message must still be able to route.
    2. POST ``{session_id, prompt, harness, model}`` to the advertised
       loopback ``route-turn`` endpoint. Claude's hook payload carries no
       model, so ``model`` is the live one from ``context.json`` (the
       statusLine snapshot) — never a config file, which reports the
       launch model.
    3. On a routed verdict: write the marker and BLOCK the prompt. The
       hook does **not** touch the model itself — the pane is frozen
       waiting on this very subprocess, so keystrokes sent from here would
       queue behind the block. The runner replays the prompt through the
       normal turn path, which applies the routed model under the pane's
       inject lock and then delivers the text.

    Fails open everywhere: an absent advertisement, an unreachable
    endpoint or an unroutable verdict all exit ``0`` with no output, and
    the prompt runs untouched on the current model.

    :param argv: CLI argv after the ``route-turn`` subcommand, e.g.
        ``["--bridge-dir", "/tmp/x", "--harness", "claude-native"]``.
    :returns: Process exit code. Always ``0`` — the block is expressed via
        the JSON on stdout, never via the exit code.
    """
    from omnigent.runner.turn_routing import (
        ADVERTISEMENT_FILE,
        HOOK_REQUEST_TIMEOUT_S,
        ROUTE_PATH_TEMPLATE,
        turn_routing_marker_present,
    )

    parser = argparse.ArgumentParser(
        prog="python -m omnigent.harnesses.claude_native.hook route-turn"
    )
    parser.add_argument("--bridge-dir", required=True)
    parser.add_argument("--harness", default="claude-native")
    args = parser.parse_args(argv)
    bridge_dir = Path(args.bridge_dir)

    try:
        payload = json.loads(sys.stdin.read() or "{}")
    except json.JSONDecodeError:
        return 0
    if not isinstance(payload, dict):
        return 0
    prompt = payload.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        return 0

    from omnigent.inner.hook_scripts.subagent_router import read_router_endpoint

    endpoint = read_router_endpoint(bridge_dir, filename=ADVERTISEMENT_FILE)
    if endpoint is None:
        return 0
    # The bridge's ACTIVE session wins over the advertisement's, which is
    # written once at launch and goes stale the moment ``/clear`` re-keys this
    # pane onto a new conversation. Same source the permission hook reads for
    # the same reason — approvals and routing both have to follow rotations.
    # Reading the stale id instead made the new conversation ask (and skip) as
    # the superseded one.
    session_id = read_active_session_id(bridge_dir) or endpoint.session_id
    if not session_id:
        return 0

    # The marker is checked here, after the session id is known, because it is
    # scoped to a session: a ``/clear`` rotation hands this same bridge dir to
    # a NEW conversation, whose first message must still be able to route.
    # Still zero network on the fast path.
    if turn_routing_marker_present(bridge_dir, session_id):
        return 0

    body = {
        "harness": args.harness,
        "prompt": prompt,
        # Claude's payload has no turn id the runner could match a replay
        # against, and a blocked prompt starts no turn at all.
        "turn_id": None,
        "model": read_claude_status_model(bridge_dir),
    }
    url = endpoint.url + ROUTE_PATH_TEMPLATE.format(session_id=url_component(session_id))
    decision = _route_turn_post(url, endpoint.token, body, HOOK_REQUEST_TIMEOUT_S)
    if decision is None:
        return 0
    model = decision.get("model")
    if decision.get("action") != "route" or not isinstance(model, str) or not model:
        if decision.get("terminal"):
            # Nothing will route this session again, so stop asking. Covers the
            # no-op verdict too (the pick equals the live model): terminal and
            # unblocking, so the prompt runs where it already was.
            _write_turn_routing_marker(bridge_dir, session_id, decision)
        return 0
    # The marker is what tells the runner "this prompt was dropped, you owe
    # it a replay", so a marker we could not write means we must not block.
    if not _write_turn_routing_marker(bridge_dir, session_id, decision):
        return 0
    sys.stdout.write(
        json.dumps(
            {
                "decision": "block",
                "reason": f"Smart Routing selected {model}; rerunning your message on it.",
            }
        )
    )
    sys.stdout.flush()
    return 0


def _write_turn_routing_marker(
    bridge_dir: Path, session_id: str, decision: dict[str, object]
) -> bool:
    """
    Write the session-scoped turn-routing marker file.

    :param bridge_dir: Native Claude bridge directory.
    :param session_id: Session the verdict belongs to — the conversation a
        later ``/clear`` rotation creates must not fast-skip on it.
    :param decision: The verdict, for its ``decision_id``.
    :returns: ``True`` when the marker is on disk.
    """
    from omnigent.runner.turn_routing import write_turn_routing_marker

    decision_id = decision.get("decision_id")
    if write_turn_routing_marker(
        bridge_dir,
        session_id=session_id,
        decision_id=decision_id if isinstance(decision_id, str) else None,
    ):
        return True
    print(
        "omnigent claude route-turn hook: could not write the turn marker",
        file=sys.stderr,
    )
    return False


def _route_turn_post(
    url: str,
    token: str,
    body: dict[str, object],
    timeout: float,
) -> dict[str, object] | None:
    """
    POST one JSON body to the loopback ``route-turn`` endpoint.

    Uses :mod:`urllib` rather than the module's ``httpx`` import so the
    call stays available to a ``python -I`` hook whose interpreter may not
    resolve site packages the same way the CLI's does.

    :param url: Fully-qualified loopback URL.
    :param token: Bearer token from the advertisement.
    :param body: Request body.
    :param timeout: Socket timeout in seconds.
    :returns: The decoded response object, or ``None`` on any transport or
        decode failure (callers treat that as "allow unrouted").
    """
    import urllib.error
    import urllib.request

    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            decoded = json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, OSError, ValueError, TimeoutError):
        return None
    return decoded if isinstance(decoded, dict) else None


if __name__ == "__main__":
    raise SystemExit(main())
