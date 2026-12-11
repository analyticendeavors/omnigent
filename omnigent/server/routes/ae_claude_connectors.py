"""Owner-only read of the connectors Claude can reach on a connected host.

Also the sign-in of a server added on that host, relayed to
``omnigent/host/ae_mcp_login.py``: start, finish with the pasted address, cancel.
"""

from __future__ import annotations

import asyncio
import secrets
from datetime import datetime
from typing import Any, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from omnigent.host.frames import (
    CAP_AE_CLAUDE_CONNECTORS,
    CAP_AE_MCP_LOGIN,
    HostAeClaudeConnectorsFrame,
    HostAeClaudeConnectorsResultFrame,
    HostAeMcpLoginFrame,
    HostAeMcpLoginResultFrame,
    encode_host_frame,
)
from omnigent.server.auth import AuthProvider
from omnigent.server.host_registry import HostConnection, HostRegistry
from omnigent.server.routes._auth_helpers import require_user
from omnigent.server.routes._content_type import require_json_content_type
from omnigent.server.routes._host_launch import host_absent_error, resolve_host_owner
from omnigent.server.routes._origin import require_trusted_origin
from omnigent.stores.host_store import HostStore

# Longer than the host's own 25 s probe deadline.
_TIMEOUT_S = 35.0
# Start: the host's probe (25 s) plus waiting for the link (20 s). Finish: 30 s.
_LOGIN_TIMEOUT_S = {"start": 60.0, "finish": 45.0, "cancel": 15.0}
_LOGIN_GUARDS = [Depends(require_json_content_type), Depends(require_trusted_origin)]
_RUN_ID = r"^[A-Za-z0-9_-]{16,64}$"
_LoginStatus = Literal[
    "started",
    "connected",
    "cancelled",
    "not_eligible",
    "unavailable",
    "failed",
    "mismatch",
    "invalid",
    "denied",
    "expired",
    "busy",
]


class ClaudeConnectorAccount(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    label: str = Field(max_length=120)
    kind: Literal["cli_login", "token"]


class ClaudeConnector(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    name: str = Field(max_length=120)
    source: Literal["claude_account", "this_machine"]
    status: Literal["connected", "needs_sign_in", "failed"]


class ClaudeConnectorsResponse(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    account: ClaudeConnectorAccount
    state: Literal["ok", "not_signed_in", "account_unavailable"]
    checked_at: str = Field(max_length=40)
    account_connectors_readable: bool
    connectors: list[ClaudeConnector] = Field(max_length=200)
    truncated: bool


class SignInStart(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    name: str = Field(min_length=1, max_length=120)


class SignInFinish(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    run_id: str = Field(pattern=_RUN_ID)
    address: str = Field(min_length=1, max_length=4096)


class SignInCancel(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    run_id: str = Field(pattern=_RUN_ID)


class SignInResponse(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    status: _LoginStatus
    run_id: str | None = Field(default=None, pattern=_RUN_ID)
    link: str | None = Field(default=None, max_length=4096)
    expires_in: int | None = Field(default=None, ge=1, le=600)


def safe_link(link: str) -> bool:
    """An https link with no userinfo and no control or space characters."""
    if not link or not all("\x21" <= c <= "\x7e" for c in link):
        return False
    try:
        parts = urlsplit(link)
    except ValueError:
        return False
    return parts.scheme == "https" and bool(parts.hostname) and "@" not in parts.netloc


def _body(model: type[BaseModel], raw: Any) -> Any:  # type: ignore[explicit-any]
    """Validate without echoing the input: a pasted address never comes back in an error."""
    try:
        return model.model_validate(raw)
    except ValidationError:
        raise HTTPException(status_code=422, detail="malformed sign-in request") from None


def create_ae_claude_connectors_router(
    host_registry: HostRegistry,
    host_store: HostStore,
    *,
    auth_provider: AuthProvider | None = None,
) -> APIRouter:
    router = APIRouter()

    @router.get("/hosts/{host_id}/claude-connectors")
    async def get_claude_connectors(
        request: Request, host_id: str, refresh: bool = False
    ) -> ClaudeConnectorsResponse:
        user_id = require_user(request, auth_provider)
        host = await asyncio.to_thread(
            resolve_host_owner, user_id=user_id, host_id=host_id, host_store=host_store
        )
        conn = host_registry.get(host_id)
        if conn is None:
            raise host_absent_error(host)
        if CAP_AE_CLAUDE_CONNECTORS not in conn.hello.capabilities:
            raise HTTPException(status_code=501, detail="update the host to list connectors")
        result = await _ask_host(host_registry, conn, refresh)
        if result.status != "ok":
            raise HTTPException(status_code=502, detail="host connectors lookup failed")
        try:
            datetime.fromisoformat(result.checked_at)
            return ClaudeConnectorsResponse.model_validate(
                {
                    "account": result.account,
                    "state": result.state,
                    "checked_at": result.checked_at,
                    "account_connectors_readable": result.account_connectors_readable,
                    "connectors": result.connectors,
                    "truncated": result.truncated,
                }
            )
        except (ValidationError, ValueError):
            raise HTTPException(
                status_code=502, detail="host sent a malformed connectors reply"
            ) from None

    async def _login_host(request: Request, host_id: str) -> HostConnection:
        user_id = require_user(request, auth_provider)
        host = await asyncio.to_thread(
            resolve_host_owner, user_id=user_id, host_id=host_id, host_store=host_store
        )
        conn = host_registry.get(host_id)
        if conn is None:
            raise host_absent_error(host)
        if CAP_AE_MCP_LOGIN not in conn.hello.capabilities:
            raise HTTPException(status_code=501, detail="update the host to sign in connectors")
        return conn

    async def _json(request: Request) -> Any:  # type: ignore[explicit-any]
        try:
            return await request.json()
        except ValueError:
            raise HTTPException(status_code=422, detail="malformed sign-in request") from None

    @router.post("/hosts/{host_id}/claude-connectors/sign-in", dependencies=_LOGIN_GUARDS)
    async def start_sign_in(request: Request, host_id: str) -> SignInResponse:
        conn = await _login_host(request, host_id)
        body = _body(SignInStart, await _json(request))
        result = await _ask_login(
            host_registry, conn, HostAeMcpLoginFrame("", action="start", name=body.name)
        )
        if result.status == "started" and not safe_link(result.link):
            raise HTTPException(status_code=502, detail="host sent an unsafe sign-in link")
        return _login_reply(result)

    @router.post("/hosts/{host_id}/claude-connectors/sign-in/finish", dependencies=_LOGIN_GUARDS)
    async def finish_sign_in(request: Request, host_id: str) -> SignInResponse:
        conn = await _login_host(request, host_id)
        body = _body(SignInFinish, await _json(request))
        frame = HostAeMcpLoginFrame("", action="finish", run_id=body.run_id, callback=body.address)
        return _login_reply(await _ask_login(host_registry, conn, frame))

    @router.post("/hosts/{host_id}/claude-connectors/sign-in/cancel", dependencies=_LOGIN_GUARDS)
    async def cancel_sign_in(request: Request, host_id: str) -> SignInResponse:
        conn = await _login_host(request, host_id)
        body = _body(SignInCancel, await _json(request))
        frame = HostAeMcpLoginFrame("", action="cancel", run_id=body.run_id)
        return _login_reply(await _ask_login(host_registry, conn, frame))

    return router


def _login_reply(result: HostAeMcpLoginResultFrame) -> SignInResponse:
    """Only the start answer carries a run id and a link; nothing else crosses."""
    started = result.status == "started"
    try:
        return SignInResponse.model_validate(
            {
                "status": result.status,
                "run_id": result.run_id if started else None,
                "link": result.link if started else None,
                "expires_in": result.expires_in if started else None,
            }
        )
    except ValidationError:
        raise HTTPException(
            status_code=502, detail="host sent a malformed sign-in reply"
        ) from None


async def _ask_login(
    host_registry: HostRegistry, conn: HostConnection, frame: HostAeMcpLoginFrame
) -> HostAeMcpLoginResultFrame:
    """Relay one sign-in step over the host tunnel, with bounded waiting and cleanup."""
    frame.request_id = secrets.token_hex(8)
    timeout = _LOGIN_TIMEOUT_S[frame.action]
    future: asyncio.Future[HostAeMcpLoginResultFrame] = asyncio.get_running_loop().create_future()
    conn.pending_ae_mcp_login[frame.request_id] = future
    try:
        host_registry.send_text(conn, encode_host_frame(frame))
        return await asyncio.wait_for(future, timeout=timeout)
    except ConnectionError as exc:
        raise HTTPException(
            status_code=502, detail=f"host '{conn.host_id}' connection lost"
        ) from exc
    except TimeoutError as exc:
        raise HTTPException(
            status_code=504,
            detail=f"host '{conn.host_id}' did not answer the sign-in within {timeout:.0f}s",
        ) from exc
    finally:
        conn.pending_ae_mcp_login.pop(frame.request_id, None)


async def _ask_host(
    host_registry: HostRegistry, conn: HostConnection, refresh: bool
) -> HostAeClaudeConnectorsResultFrame:
    """Ask over the host tunnel, with bounded waiting and cleanup."""
    request_id = secrets.token_hex(8)
    future: asyncio.Future[HostAeClaudeConnectorsResultFrame] = (
        asyncio.get_running_loop().create_future()
    )
    conn.pending_ae_claude_connectors[request_id] = future
    try:
        host_registry.send_text(
            conn,
            encode_host_frame(HostAeClaudeConnectorsFrame(request_id=request_id, refresh=refresh)),
        )
        return await asyncio.wait_for(future, timeout=_TIMEOUT_S)
    except ConnectionError as exc:
        raise HTTPException(
            status_code=502, detail=f"host '{conn.host_id}' connection lost"
        ) from exc
    except TimeoutError as exc:
        raise HTTPException(
            status_code=504,
            detail=(
                f"host '{conn.host_id}' did not report its connectors within {_TIMEOUT_S:.0f}s"
            ),
        ) from exc
    finally:
        conn.pending_ae_claude_connectors.pop(request_id, None)
