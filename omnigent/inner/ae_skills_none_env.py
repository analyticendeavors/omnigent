"""Launch a ``skills: none`` claude-sdk agent with nothing private in its context.

An agent that reads text written by strangers (the AE Draft reply chat) runs with
``skills: none``, which gives the CLI ``setting_sources=[]``. A probe on 2026-12-11
(CLI 2.1.341, claude_agent_sdk 0.2.94) showed that this drops the host skills, the
CLAUDE.md files and the user-scope MCP servers, but the auto-memory MEMORY.md still
loaded; ``CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`` stopped it. Those are side effects of
one CLI version, so for such an agent this module also:

- sets ``CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`` and ``ENABLE_CLAUDEAI_MCP_SERVERS=false``
  in the CLI's environment, never replacing a value the launch or the process
  environment already carries;
- passes ``--strict-mcp-config``, the CLI's documented switch for "only the servers
  passed in";
- when ``AE_SKILLS_NONE_CHECK_FILE`` is set, refuses the launch unless that file's
  one line reads ``ok`` for the CLI and SDK versions about to run. A deploy check
  writes the file after it has proven the context empty for that pair, so a CLI or
  SDK change stops every such chat at its next turn until the check passes again.
  Unset, nothing is gated.
"""

from __future__ import annotations

import json
import os
import re
from collections.abc import Callable, Mapping, MutableMapping
from pathlib import Path

CHECK_FILE_ENV = "AE_SKILLS_NONE_CHECK_FILE"
REFUSAL = "Draft reply is off until the drafter context check passes for this CLI version."
ENV_DEFAULTS: dict[str, str] = {
    "CLAUDE_CODE_DISABLE_AUTO_MEMORY": "1",
    "ENABLE_CLAUDEAI_MCP_SERVERS": "false",
}
STRICT_MCP_FLAG = "strict-mcp-config"
_CLI_PACKAGE = "@anthropic-ai/claude-code"
_VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")


def cli_identity(cli_path: str | None) -> str:
    """
    Name the Claude CLI build at *cli_path* without running it.

    :param cli_path: The CLI binary, e.g. ``"~/.local/node/bin/claude"``; None means
        the SDK's bundled CLI.
    :returns: The version from the npm package beside the binary (``"2.1.341"``), else
        a version-named file (the native installer's layout), else
        ``"size-<bytes>-mtime-<ns>"``; ``"bundled"`` for None, ``"missing"`` when absent.
    """
    if not cli_path:
        return "bundled"
    try:
        real = Path(cli_path).resolve(strict=True)
        stat = real.stat()
    except OSError:
        return "missing"
    for folder in list(real.parents)[:3]:
        try:
            manifest = json.loads((folder / "package.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(manifest, dict) and manifest.get("name") == _CLI_PACKAGE:
            return str(manifest.get("version", "unknown"))
    if _VERSION_RE.match(real.name):
        return real.name
    return f"size-{stat.st_size}-mtime-{stat.st_mtime_ns}"


def sdk_version() -> str:
    """
    :returns: The claude_agent_sdk version loaded in this process, e.g. ``"0.2.94"``.
    """
    try:
        import claude_agent_sdk
    except ImportError:
        return "missing"
    return str(getattr(claude_agent_sdk, "__version__", "unknown"))


def check_passes(line: str, cli: str, sdk: str) -> bool:
    """
    Whether one check-file line clears a launch of *cli* and *sdk*.

    :param line: e.g. ``"ok cli=2.1.341 sdk=0.2.94 at=2026-12-11T01:00:00Z"``.
    :param cli: From :func:`cli_identity`.
    :param sdk: From :func:`sdk_version`.
    :returns: True only for an ``ok`` line naming exactly that pair.
    """
    words = line.split()
    if not words or words[0] != "ok":
        return False
    fields = dict(word.split("=", 1) for word in words[1:] if "=" in word)
    return fields.get("cli") == cli and fields.get("sdk") == sdk


def launch_refusal(find_cli: Callable[[], str | None], environ: Mapping[str, str]) -> str | None:
    """
    :param find_cli: Returns the CLI binary about to launch (before any sandbox wrap);
        called only when the check file is named.
    :param environ: The process environment that names the check file.
    :returns: :data:`REFUSAL` when the check file is named and does not clear this
        launch, else None.
    """
    path = environ.get(CHECK_FILE_ENV, "").strip()
    if not path:
        return None
    try:
        line = Path(path).read_text(encoding="utf-8").partition("\n")[0]
    except OSError:
        return REFUSAL
    return None if check_passes(line, cli_identity(find_cli()), sdk_version()) else REFUSAL


def apply(
    options: MutableMapping[str, object],
    setting_sources: list[str] | None,
    find_cli: Callable[[], str | None],
    environ: Mapping[str, str] | None = None,
) -> str | None:
    """
    Confine a ``skills: none`` launch, in place.

    :param options: The ``ClaudeAgentOptions`` keyword arguments; its ``env`` and
        ``extra_args`` dicts are changed in place.
    :param setting_sources: The resolved setting sources; only ``[]`` (``skills:
        none``) is touched.
    :param find_cli: Returns the CLI binary about to launch, for the check-file gate.
    :param environ: The process environment; ``os.environ`` when None.
    :returns: A refusal message when the launch must not start, else None.
    """
    if setting_sources != []:
        return None
    inherited = os.environ if environ is None else environ
    env = options.setdefault("env", {})
    extra_args = options.setdefault("extra_args", {})
    if not isinstance(env, dict) or not isinstance(extra_args, dict):
        return REFUSAL
    for name, value in ENV_DEFAULTS.items():
        if name not in env and name not in inherited:
            env[name] = value
    extra_args[STRICT_MCP_FLAG] = None
    return launch_refusal(find_cli, inherited)
