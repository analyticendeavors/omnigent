"""A cut Claude permission preview carries ``content_truncated``; a whole one does not."""

from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx
import pytest

from omnigent.server.routes.sessions.ae_preview_cap import (
    AE_PERMISSION_PREVIEW_CAP,
    ae_cut_preview,
)
from tests.server.helpers import create_session_for_agent, create_test_agent
from tests.server.integration.test_sessions_permission_request_hook import (
    _claude_permission_payload,
    _drain_until_elicitation,
    _post_approval,
)

CAP = AE_PERMISSION_PREVIEW_CAP


@pytest.mark.parametrize(("length", "cut"), [(CAP - 1, False), (CAP, False), (CAP + 1, True)])
def test_ae_cut_preview_boundary(length: int, cut: bool) -> None:
    text, was_cut = ae_cut_preview("x" * length)
    assert was_cut is cut
    assert text == "x" * min(length, CAP)


async def _publish(client: httpx.AsyncClient, tool_input: dict[str, Any]) -> dict[str, Any]:
    agent = await create_test_agent(client, "test-permission-preview-cap")
    session_id = await create_session_for_agent(client, agent["id"])
    payload = await _claude_permission_payload()
    payload["tool_input"] = tool_input
    drain_task = asyncio.create_task(_drain_until_elicitation(session_id))
    await asyncio.sleep(0.05)
    hook_task = asyncio.create_task(
        client.post(f"/v1/sessions/{session_id}/hooks/permission-request", json=payload)
    )
    event = await drain_task
    verdict = await _post_approval(client, session_id, event["elicitation_id"], "decline", None)
    assert verdict.status_code == 202, verdict.text
    await hook_task
    return event


async def test_long_input_is_cut_and_flagged(client: httpx.AsyncClient) -> None:
    tool_input = {"description": "x" * 20000, "command": "rm -rf ~"}
    event = await _publish(client, tool_input)
    params = event["params"]
    assert (
        params["content_preview"]
        == "Bash(" + json.dumps(tool_input, ensure_ascii=False)[:CAP] + ")"
    )
    assert "rm -rf" not in params["content_preview"]
    assert params["content_truncated"] is True
    size = len(json.dumps(event))
    assert size < 17_500


async def test_short_input_has_no_flag(client: httpx.AsyncClient) -> None:
    event = await _publish(client, {"command": "ls -la"})
    assert "content_truncated" not in event["params"]


async def test_escape_heavy_input_is_flagged_and_the_event_stays_small(
    client: httpx.AsyncClient,
) -> None:
    # Quotes and backslashes double when JSON escapes them: the worst case for event size.
    event = await _publish(client, {"command": '"\\' * 10000})
    assert event["params"]["content_truncated"] is True
    size = len(json.dumps(event))
    print(f"escape-heavy event size: {size}")
    assert size < 40_000
