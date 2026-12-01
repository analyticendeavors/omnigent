"""Owner-only read of the connectors Claude can reach on a connected host."""

from __future__ import annotations

import asyncio
import secrets
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from omnigent.host.frames import (
    CAP_AE_CLAUDE_CONNECTORS,
    HostAeClaudeConnectorsFrame,
    HostAeClaudeConnectorsResultFrame,
    encode_host_frame,
)
from omnigent.server.auth import AuthProvider
from omnigent.server.host_registry import HostConnection, HostRegistry
from omnigent.server.routes._auth_helpers import require_user
from omnigent.server.routes._host_launch import host_absent_error, resolve_host_owner
from omnigent.stores.host_store import HostStore

# Longer than the host's own 25 s probe deadline.
_TIMEOUT_S = 35.0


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

    return router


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
