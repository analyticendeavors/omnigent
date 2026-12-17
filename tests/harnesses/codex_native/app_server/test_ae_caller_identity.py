"""The AE policy MCP server learns its owning session from the private config."""

from __future__ import annotations

import copy
import subprocess
import sys
import textwrap
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest

try:
    import tomllib
except ImportError:  # pragma: no cover - Python < 3.11
    import tomli as tomllib  # type: ignore[no-redef]
from omnigent.harnesses.codex_native import app_server, launch_args
from omnigent.harnesses.codex_native.ae_caller_identity import (
    APP_SERVER_URL_ENV_VAR,
    BRIDGE_DIR_ENV_VAR,
    CALLER_IDENTITY_ENV_VARS,
    with_ae_caller_identity,
)
from tests.harnesses.codex_native.app_server._support import (
    _disable_codex_startup_rpc,
    _test_app_server,
)

_PRIMARY, _LAUNCH = CALLER_IDENTITY_ENV_VARS
_BRIDGE, _URL = Path("/bridge"), "ws://127.0.0.1:1"


def _stamp(servers: dict[str, Any], owner: str | None, bridge: Path = _BRIDGE) -> dict[str, Any]:
    return with_ae_caller_identity(servers, owner, bridge, _URL)


def _env(owner: str, bridge: Path = _BRIDGE) -> dict[str, str]:
    """The identity variables a stamped server should carry."""
    return {
        _PRIMARY: owner,
        _LAUNCH: owner,
        BRIDGE_DIR_ENV_VAR: str(bridge) if owner else "",
        APP_SERVER_URL_ENV_VAR: _URL if owner else "",
    }


def _ae(**extra: Any) -> dict[str, Any]:
    return {"command": sys.executable, "args": ["-m", "ae_omni_policies.mcp"], **extra}


def _inventory() -> dict[str, Any]:
    return {
        "ae": _ae(env={"KEEP": "1", _PRIMARY: "stale", _LAUNCH: "stale"}),
        "http": {"url": "https://example.test/mcp", "env": {_PRIMARY: "stale"}},
        "other": {"command": "node", "args": ["-m", "ae_omni_policies.mcp"]},
        "plain": {"command": sys.executable, "args": ["-m", "something_else"]},
    }


def test_owner_overwrites_both_stale_vars_and_keeps_the_rest() -> None:
    source = _inventory()
    before = copy.deepcopy(source)

    out = _stamp(source, " owner-1 ")

    assert out["ae"]["env"] == {"KEEP": "1", **_env("owner-1")}
    for name in ("http", "other", "plain"):
        assert out[name] == before[name]
    assert source == before
    out["ae"]["env"]["KEEP"] = "changed"
    assert source == before


@pytest.mark.parametrize("owner", [None, "", "   "])
def test_missing_owner_blanks_identity_so_the_server_fails_closed(owner: str | None) -> None:
    out = _stamp(_inventory(), owner)

    assert out["ae"]["env"] == {"KEEP": "1", **_env("")}


@pytest.mark.parametrize("env", [None, "text", ["a"], 3])
def test_malformed_env_is_replaced(env: Any) -> None:
    out = _stamp({"ae": _ae(env=env)}, "o")

    assert out["ae"]["env"] == _env("o")


@pytest.mark.parametrize(
    "args",
    [
        ["-m", "ae_omni_policies.mcp"],
        ["-u", "-m", "ae_omni_policies.mcp"],
        ["-um", "ae_omni_policies.mcp"],
        ["-Bmae_omni_policies.mcp"],
        ["-W", "ignore", "-Xutf8", "-I", "-m", "ae_omni_policies.mcp"],
    ],
)
def test_module_invocations_are_matched(args: list[str]) -> None:
    for command in ("python", "/opt/venv/bin/python3.12", "C:\\Py\\python.exe"):
        out = _stamp({"x": {"command": command, "args": args}}, "o")
        assert out["x"]["env"] == _env("o")


@pytest.mark.parametrize(
    ("command", "args"),
    [
        ("pythonista", ["-m", "ae_omni_policies.mcp"]),
        ("python", ["ae_omni_policies.mcp"]),
        ("python", ["-m", "ae_omni_policies.mcp.extra"]),
        ("python", ["-m", "other", "-m", "ae_omni_policies.mcp"]),
        ("python", ["other.py", "-m", "ae_omni_policies.mcp"]),
        ("python", ["-c", "pass", "-m", "ae_omni_policies.mcp"]),
        ("python", ["-", "-m", "ae_omni_policies.mcp"]),
        ("python", ["--", "-m", "ae_omni_policies.mcp"]),
        ("python", ["-W", "-m", "ae_omni_policies.mcp"]),
        ("python", ["--unknown", "-m", "ae_omni_policies.mcp"]),
    ],
)
def test_other_invocations_are_left_alone(command: str, args: list[str]) -> None:
    servers = {"ae": {"command": command, "args": args}}
    assert _stamp(servers, "o") == servers


def test_profile_mapping_reaches_the_private_config(tmp_path: Path) -> None:
    source, private = tmp_path / "src", tmp_path / "private"
    source.mkdir()
    private.mkdir()
    (source / "config.toml").write_text(
        f'[mcp_servers.ae]\ncommand = "python"\nargs = ["-m", "ae_omni_policies.mcp"]\n'
        f'[mcp_servers.ae.env]\n{_PRIMARY} = "stale"\n',
        encoding="utf-8",
    )
    (source / "work.config.toml").write_text(
        f'[mcp_servers.ae.env]\n{_LAUNCH} = "stale2"\n', encoding="utf-8"
    )
    servers = launch_args.read_codex_mcp_servers(source, "work", codex_version=(0, 154, 0))
    snapshot = copy.deepcopy(servers)

    app_server._inject_mcp_server_config(
        private,
        tmp_path / "bridge",
        mcp_servers=_stamp(servers, "owner-7"),
    )

    rendered = tomllib.loads((private / "config.toml").read_text(encoding="utf-8"))
    assert rendered["mcp_servers"]["ae"]["env"] == _env("owner-7")
    assert servers == snapshot
    assert "owner-7" not in (source / "config.toml").read_text(encoding="utf-8")


def test_stdio_process_receives_each_owners_id_concurrently(tmp_path: Path) -> None:
    """Launch the rendered command with only its own env, as Codex does."""
    stub = tmp_path / "stub" / "ae_omni_policies"
    stub.mkdir(parents=True)
    (stub / "__init__.py").write_text("", encoding="utf-8")
    (stub / "mcp.py").write_text(
        textwrap.dedent(
            f"""\
            import os
            print(os.environ.get({_PRIMARY!r}, "UNSET"), os.environ.get({_LAUNCH!r}, "UNSET"))
            """
        ),
        encoding="utf-8",
    )
    source = {"ae": _ae(env={_PRIMARY: "stale"})}

    def run(owner: str | None) -> str:
        private = tmp_path / f"home-{owner}"
        private.mkdir()
        app_server._inject_mcp_server_config(
            private, tmp_path / "bridge", mcp_servers=_stamp(source, owner)
        )
        entry = tomllib.loads((private / "config.toml").read_text(encoding="utf-8"))[
            "mcp_servers"
        ]["ae"]
        env = {"PYTHONPATH": str(stub.parent), **entry["env"]}
        done = subprocess.run(
            [entry["command"], *entry["args"]],
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
            check=True,
        )
        return done.stdout.strip()

    with ThreadPoolExecutor(4) as pool:
        got = list(pool.map(run, ["conv_a", "conv_b", "conv_c", None]))

    assert got[:3] == ["conv_a conv_a", "conv_b conv_b", "conv_c conv_c"]
    assert got[3] == ""
    assert source == {"ae": _ae(env={_PRIMARY: "stale"})}


async def test_start_stamps_the_app_server_owner(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """``start()`` writes the app-server's own session id, never a stale one."""
    source = tmp_path / "source"
    source.mkdir()
    (source / "config.toml").write_text(
        '[mcp_servers.ae]\ncommand = "python3"\nargs = ["-m", "ae_omni_policies.mcp"]\n'
        f'[mcp_servers.ae.env]\n{_PRIMARY} = "stale"\n',
        encoding="utf-8",
    )
    monkeypatch.setenv("CODEX_HOME", str(source))
    _disable_codex_startup_rpc(monkeypatch)
    homes = {}
    for owner in ("conv_x", "conv_ws", None):
        home = tmp_path / f"home-{owner}"
        server = _test_app_server(tmp_path, home, tmp_path / "bridge", tmp_path)
        server.session_id = owner
        # One launch with the ws endpoint production uses, one with the unix fallback.
        server.listen_url = _URL if owner == "conv_ws" else None
        await server.start()
        await server.close()
        homes[owner] = tomllib.loads((home / "config.toml").read_text(encoding="utf-8"))

    stamped = homes["conv_x"]["mcp_servers"]["ae"]["env"]
    assert stamped[_PRIMARY] == stamped[_LAUNCH] == "conv_x"
    assert stamped[BRIDGE_DIR_ENV_VAR] == str(tmp_path / "bridge")
    assert stamped[APP_SERVER_URL_ENV_VAR] == f"unix://{tmp_path / 'codex.sock'}"
    assert homes["conv_ws"]["mcp_servers"]["ae"]["env"][APP_SERVER_URL_ENV_VAR] == _URL
    assert set(homes[None]["mcp_servers"]["ae"]["env"].values()) == {""}
