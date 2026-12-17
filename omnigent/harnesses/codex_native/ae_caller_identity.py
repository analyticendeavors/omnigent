"""Tell the private AE policy MCP server which session it serves.

Codex starts stdio MCP servers with a scrubbed environment, so the AE policy
server (``python -m ae_omni_policies.mcp``) never sees which session it serves.
The app-server writes into that one server's ``env`` its owner id, its bridge
directory and its listen URL. The server reads the current owner from the
bridge state on each call, because a native ``/new`` moves the app-server to a
new session, and trusts that state only while it names this app-server.
"""

from __future__ import annotations

import copy
import os
import re
from pathlib import Path
from typing import Any

#: Both variables the AE policy server reads for its caller's session id.
CALLER_IDENTITY_ENV_VARS = (
    "OMNIGENT_RUNNER_PRIMARY_SESSION_ID",
    "OMNIGENT_TERMINAL_LAUNCH_SESSION_ID",
)
#: When present, the bridge state in this directory is the only owner source.
BRIDGE_DIR_ENV_VAR = "OMNIGENT_AE_CODEX_BRIDGE_DIR"
#: The app-server the bridge state must name; rotated sessions can share a directory.
APP_SERVER_URL_ENV_VAR = "OMNIGENT_AE_CODEX_APP_SERVER_URL"

_AE_POLICY_MODULE = "ae_omni_policies.mcp"
_PYTHON_NAME = re.compile(r"^python(\d+(\.\d+)*)?(\.exe)?$", re.IGNORECASE)
_NO_VALUE_FLAGS = frozenset("bBdEiIOPqRsSuvx")


def _runs_ae_module(args: list[Any]) -> bool:
    """Whether python's own options end in ``-m ae_omni_policies.mcp``."""
    rest = iter(args)
    for arg in rest:
        # A script path, "-", "--" or a long option ends the scan unmatched.
        if not isinstance(arg, str) or len(arg) < 2 or arg[0] != "-" or arg[1] == "-":
            return False
        for index, flag in enumerate(arg[1:], start=1):
            if flag in "mWX":
                value = arg[index + 1 :] or next(rest, None)
                if flag == "m":
                    return value == _AE_POLICY_MODULE
                break
            if flag not in _NO_VALUE_FLAGS:
                return False
    return False


def _is_ae_policy_server(config: Any) -> bool:
    """Whether a stdio entry runs ``<python> ... -m ae_omni_policies.mcp``."""
    if not isinstance(config, dict):
        return False
    command, args = config.get("command"), config.get("args")
    if not isinstance(command, str) or not isinstance(args, list):
        return False
    if not _PYTHON_NAME.match(os.path.basename(command.replace("\\", "/"))):
        return False
    return _runs_ae_module(args)


def with_ae_caller_identity(
    mcp_servers: dict[str, Any],
    owner_session_id: str | None,
    bridge_dir: Path,
    app_server_url: str,
) -> dict[str, Any]:
    """Return a copy of ``mcp_servers`` whose AE policy servers can find their owner.

    Stale copies of every identity variable are overwritten. With no usable
    owner they are set blank, so the server fails closed instead of trusting an
    inherited id. HTTP entries and unrelated servers are copied unchanged, and
    the input is never mutated.

    :param mcp_servers: Source-owned MCP inventory (``name -> table``).
    :param owner_session_id: Session id of the app-server's owner, if known.
    :param bridge_dir: The app-server's bridge directory.
    :param app_server_url: The app-server's listen URL, as bridge state records it.
    :returns: A new inventory.
    """
    owner = owner_session_id.strip() if isinstance(owner_session_id, str) else ""
    identity = dict.fromkeys(CALLER_IDENTITY_ENV_VARS, owner)
    identity[BRIDGE_DIR_ENV_VAR] = str(bridge_dir) if owner else ""
    identity[APP_SERVER_URL_ENV_VAR] = app_server_url if owner else ""
    result = copy.deepcopy(mcp_servers)
    for config in result.values():
        if not _is_ae_policy_server(config):
            continue
        env = config.get("env")
        env = dict(env) if isinstance(env, dict) else {}
        env.update(identity)
        config["env"] = env
    return result
