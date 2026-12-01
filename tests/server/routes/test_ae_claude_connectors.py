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
    HOST_CAPABILITIES,
    HostAeClaudeConnectorsFrame,
    HostAeClaudeConnectorsResultFrame,
    HostHelloFrame,
    decode_host_frame,
)
from omnigent.server.host_registry import HostConnection, HostRegistry
from omnigent.server.routes import ae_claude_connectors as route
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
