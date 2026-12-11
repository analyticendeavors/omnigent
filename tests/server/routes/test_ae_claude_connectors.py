"""The Claude connectors route is owner-only, bounded and strict."""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from omnigent.errors import OmnigentError
from omnigent.host.frames import (
    CAP_AE_CLAUDE_CONNECTORS,
    CAP_AE_MCP_LOGIN,
    HOST_CAPABILITIES,
    HostAeClaudeConnectorsFrame,
    HostAeClaudeConnectorsResultFrame,
    HostAeMcpLoginFrame,
    HostAeMcpLoginResultFrame,
    HostHelloFrame,
    decode_host_frame,
)
from omnigent.server.host_registry import HostConnection, HostRegistry
from omnigent.server.routes import ae_claude_connectors as route
from omnigent.server.routes._content_type import require_json_content_type
from omnigent.server.routes._origin import require_trusted_origin
from omnigent.stores.host_store import HostStore

_HOST_ID = "a828988dc0b441fb8d04dad3761773b9"
_URL = f"/v1/hosts/{_HOST_ID}/claude-connectors"
_OWNER = {"x-test-user": "owner"}
_BODY = {
    "account": {"label": "Claude Code login", "kind": "cli_login"},
    "state": "ok",
    "checked_at": "2026-01-01T00:00:00+00:00",
    "account_connectors_readable": True,
    "connectors": [
        {"name": "claude.ai example", "source": "claude_account", "status": "needs_sign_in"}
    ],
    "truncated": False,
}


class _Auth:
    def get_user_id(self, request: Request) -> str | None:
        return request.headers.get("x-test-user")


def _register(registry: HostRegistry, *capabilities: str) -> HostConnection:
    return registry.register(
        _HOST_ID,
        AsyncMock(),
        HostHelloFrame(
            version="test",
            frame_protocol_version=1,
            name="laptop",
            capabilities=list(capabilities),
        ),
        owner="owner",
    )


@pytest.fixture
def connectors_app(db_uri: str) -> Iterator[tuple[FastAPI, HostRegistry]]:
    registry = HostRegistry()
    hosts = HostStore(db_uri)
    hosts.upsert_on_connect(_HOST_ID, "laptop", "owner")
    app = FastAPI()
    app.include_router(
        route.create_ae_claude_connectors_router(registry, hosts, auth_provider=_Auth()),
        prefix="/v1",
    )

    @app.exception_handler(OmnigentError)
    async def handle_error(request: Request, exc: OmnigentError) -> JSONResponse:
        return JSONResponse(status_code=exc.http_status, content={"detail": exc.message})

    yield app, registry


def _client(app: FastAPI) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


def test_this_build_advertises_the_capability() -> None:
    assert CAP_AE_CLAUDE_CONNECTORS in HOST_CAPABILITIES


@pytest.mark.parametrize(
    "change,status",
    [
        ({}, 200),
        ({"status": "failed"}, 502),
        ({"connectors": [{**_BODY["connectors"][0], "status": "pending"}]}, 502),
        ({"connectors": [{**_BODY["connectors"][0], "url": "private"}]}, 502),
        ({"account": {"label": "x", "kind": "cli_login", "email": "private"}}, 502),
        ({"state": "bogus"}, 502),
        ({"checked_at": "private text"}, 502),
    ],
)
async def test_owner_gets_a_strict_answer(connectors_app, change: dict, status: int) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_CLAUDE_CONNECTORS)
    async with _client(app) as client:
        task = asyncio.create_task(client.get(_URL + "?refresh=true", headers=_OWNER))
        frame = decode_host_frame(await asyncio.wait_for(conn.outbound_queue.get(), 2))
        assert isinstance(frame, HostAeClaudeConnectorsFrame)
        assert frame.refresh is True
        result = HostAeClaudeConnectorsResultFrame(
            frame.request_id, **{"status": "ok", **_BODY, **change}
        )
        conn.pending_ae_claude_connectors[frame.request_id].set_result(result)
        response = await task
    assert response.status_code == status
    if status == 200:
        assert response.json() == _BODY
    assert "private" not in response.text
    assert not conn.pending_ae_claude_connectors


@pytest.mark.parametrize(
    "url,user,status",
    [
        (_URL, "stranger", 403),
        (_URL, None, 401),
        ("/v1/hosts/" + "0" * 32 + "/claude-connectors", "owner", 404),
    ],
)
async def test_only_the_owner_reaches_the_host(
    connectors_app, url: str, user: str | None, status: int
) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_CLAUDE_CONNECTORS)
    async with _client(app) as client:
        response = await client.get(url, headers={"x-test-user": user} if user else {})
    assert response.status_code == status
    assert conn.outbound_queue.empty()


async def test_old_host_is_not_asked(connectors_app) -> None:
    app, registry = connectors_app
    conn = _register(registry)
    async with _client(app) as client:
        response = await client.get(_URL, headers=_OWNER)
    assert response.status_code == 501
    assert conn.outbound_queue.empty()


async def test_offline_host_is_a_conflict(connectors_app) -> None:
    app, _ = connectors_app
    async with _client(app) as client:
        response = await client.get(_URL, headers=_OWNER)
    assert response.status_code == 409


async def test_a_silent_host_times_out(connectors_app, monkeypatch: pytest.MonkeyPatch) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_CLAUDE_CONNECTORS)
    monkeypatch.setattr(route, "_TIMEOUT_S", 0.05)
    async with _client(app) as client:
        response = await client.get(_URL, headers=_OWNER)
    assert response.status_code == 504
    assert not conn.pending_ae_claude_connectors


async def test_a_disconnect_settles_the_waiting_request(connectors_app) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_CLAUDE_CONNECTORS)
    async with _client(app) as client:
        task = asyncio.create_task(client.get(_URL, headers=_OWNER))
        await asyncio.wait_for(conn.outbound_queue.get(), 2)
        registry.deregister(_HOST_ID)
        response = await asyncio.wait_for(task, 2)
    assert response.status_code == 502
    assert not conn.pending_ae_claude_connectors


# Signing in a server added on the host.

_SIGN_IN = _URL + "/sign-in"
_RUN_ID = "r" * 24
_LINK = (
    "https://auth.example.com/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A5%2Fcallback&state=s"
)


async def _relay(
    app: FastAPI, conn: HostConnection, url: str, body: object, result: dict
) -> tuple[httpx.Response, HostAeMcpLoginFrame]:
    async with _client(app) as client:
        task = asyncio.create_task(client.post(url, json=body, headers=_OWNER))
        frame = decode_host_frame(await asyncio.wait_for(conn.outbound_queue.get(), 2))
        assert isinstance(frame, HostAeMcpLoginFrame)
        conn.pending_ae_mcp_login[frame.request_id].set_result(
            HostAeMcpLoginResultFrame(frame.request_id, **result)
        )
        response = await task
    assert not conn.pending_ae_mcp_login
    return response, frame


def test_this_build_advertises_sign_in() -> None:
    assert CAP_AE_MCP_LOGIN in HOST_CAPABILITIES


async def test_start_relays_the_name_and_returns_the_link(connectors_app) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_MCP_LOGIN)
    started = {"status": "started", "run_id": _RUN_ID, "link": _LINK, "expires_in": 600}
    response, frame = await _relay(app, conn, _SIGN_IN, {"name": "example-docs"}, started)
    assert (frame.action, frame.name, frame.callback) == ("start", "example-docs", "")
    assert response.status_code == 200
    assert response.json() == started


@pytest.mark.parametrize(
    "link",
    [
        _LINK.replace("https:", "http:"),
        "javascript:alert(1)",
        _LINK.replace("https://", "https://user@"),
        _LINK + "\x1b",
        _LINK + " x",
        "",
    ],
)
async def test_an_unsafe_link_never_reaches_the_browser(connectors_app, link: str) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_MCP_LOGIN)
    started = {"status": "started", "run_id": _RUN_ID, "link": link, "expires_in": 600}
    response, _ = await _relay(app, conn, _SIGN_IN, {"name": "example-docs"}, started)
    assert response.status_code == 502
    assert "javascript" not in response.text and "auth.example.com" not in response.text


@pytest.mark.parametrize("status", ["mismatch", "connected", "failed", "expired"])
async def test_finish_returns_only_a_status(connectors_app, status: str) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_MCP_LOGIN)
    address = "http://localhost:5/callback?code=private-code&state=s"
    # Whatever else the host sends is dropped: only the start answer carries a link.
    host = {"status": status, "run_id": _RUN_ID, "link": _LINK + "private", "expires_in": 5}
    body = {"run_id": _RUN_ID, "address": address}
    response, frame = await _relay(app, conn, _SIGN_IN + "/finish", body, host)
    assert (frame.action, frame.run_id, frame.callback) == ("finish", _RUN_ID, address)
    assert response.status_code == 200
    assert response.json() == {"status": status, "run_id": None, "link": None, "expires_in": None}
    assert "private" not in response.text


async def test_a_status_the_host_should_not_send_is_refused(connectors_app) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_MCP_LOGIN)
    body = {"run_id": _RUN_ID}
    response, frame = await _relay(
        app, conn, _SIGN_IN + "/cancel", body, {"status": "Error: private terminal text"}
    )
    assert frame.action == "cancel"
    assert response.status_code == 502
    assert "private" not in response.text


@pytest.mark.parametrize(
    "suffix,body",
    [
        ("/finish", {"address": "http://localhost:5/callback?code=private"}),
        ("/finish", {"run_id": "", "address": "http://localhost:5/callback?code=private"}),
        ("/finish", {"run_id": "bad id with spaces private", "address": "x"}),
        ("/finish", {"run_id": _RUN_ID, "address": "x" * 4097}),
        ("/finish", {"run_id": _RUN_ID, "address": "private", "extra": 1}),
        ("/cancel", {}),
        ("", {"name": ""}),
        ("", {"name": 5}),
        ("", ["private"]),
    ],
)
async def test_malformed_requests_are_refused_without_an_echo(
    connectors_app, suffix: str, body: object
) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_MCP_LOGIN)
    async with _client(app) as client:
        response = await client.post(_SIGN_IN + suffix, json=body, headers=_OWNER)
    assert response.status_code == 422
    assert response.json() == {"detail": "malformed sign-in request"}
    assert conn.outbound_queue.empty()


async def test_the_address_never_travels_in_the_url(connectors_app) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_MCP_LOGIN)
    async with _client(app) as client:
        response = await client.post(
            _SIGN_IN + "/finish",
            params={"run_id": _RUN_ID, "address": "http://localhost:5/callback"},
            json={},
            headers=_OWNER,
        )
    assert response.status_code == 422
    assert conn.outbound_queue.empty()


@pytest.mark.parametrize("suffix", ["", "/finish", "/cancel"])
async def test_sign_in_routes_carry_the_csrf_guards(connectors_app, suffix: str) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_MCP_LOGIN)
    path = f"/v1/hosts/{{host_id}}/claude-connectors/sign-in{suffix}"
    route_ = next(r for r in app.routes if getattr(r, "path", "") == path)
    guards = {d.call for d in route_.dependant.dependencies}
    assert {require_json_content_type, require_trusted_origin} <= guards
    async with _client(app) as client:
        response = await client.post(
            _SIGN_IN + suffix,
            content=b'{"name": "x"}',
            headers={**_OWNER, "content-type": "text/plain"},
        )
    assert response.status_code == 415
    assert conn.outbound_queue.empty()


async def test_sign_in_is_owner_only_and_needs_a_new_host(connectors_app) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_CLAUDE_CONNECTORS)
    async with _client(app) as client:
        stranger = await client.post(
            _SIGN_IN, json={"name": "x"}, headers={"x-test-user": "stranger"}
        )
        old = await client.post(_SIGN_IN, json={"name": "x"}, headers=_OWNER)
    assert (stranger.status_code, old.status_code) == (403, 501)
    assert conn.outbound_queue.empty()


async def test_a_disconnect_settles_a_waiting_sign_in(connectors_app) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_MCP_LOGIN)
    async with _client(app) as client:
        task = asyncio.create_task(client.post(_SIGN_IN, json={"name": "x"}, headers=_OWNER))
        await asyncio.wait_for(conn.outbound_queue.get(), 2)
        registry.deregister(_HOST_ID)
        response = await asyncio.wait_for(task, 2)
    assert response.status_code == 502
    assert not conn.pending_ae_mcp_login


async def test_a_silent_host_times_out_a_sign_in(
    connectors_app, monkeypatch: pytest.MonkeyPatch
) -> None:
    app, registry = connectors_app
    conn = _register(registry, CAP_AE_MCP_LOGIN)
    monkeypatch.setitem(route._LOGIN_TIMEOUT_S, "cancel", 0.05)
    async with _client(app) as client:
        response = await client.post(
            _SIGN_IN + "/cancel", json={"run_id": _RUN_ID}, headers=_OWNER
        )
    assert response.status_code == 504
    assert not conn.pending_ae_mcp_login
