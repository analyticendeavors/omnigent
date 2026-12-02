"""The question pop-up's "Explain more" decline reaches Claude as the denial reason."""

from __future__ import annotations

import asyncio

import httpx

from tests.server.helpers import create_session_for_agent, create_test_agent
from tests.server.integration.test_sessions_permission_request_hook import (
    _claude_permission_payload,
    _drain_until_elicitation,
    _post_approval,
)

# Must equal AE_EXPLAIN_MORE_FEEDBACK in web/src/lib/aeExplainMore.ts.
FEEDBACK = (
    "The user asked for more detail before answering. Write what they need to read to "
    "decide (or expand what you wrote), put it above the question in the same question "
    'text ending with a line that starts with "Question:", then ask again. Above the '
    "Question: line, put only what applies to every choice: a summary of what is being "
    "decided first, then shared context, a comparison table or an error. Put what each "
    "choice does in that choice's description: one short summary line, not wrapped, that "
    "names any effect that cannot be undone, then a line break, then the details (lists, "
    "tables and code render). Do not repeat a choice's details in the reading."
)


async def test_explain_more_decline_is_the_denial_message(client: httpx.AsyncClient) -> None:
    agent = await create_test_agent(client, "test-permission-explain-more")
    session_id = await create_session_for_agent(client, agent["id"])
    payload = await _claude_permission_payload(tool_name="AskUserQuestion")
    payload["tool_input"] = {
        "questions": [{"question": "Deploy now?", "header": "Deploy", "options": []}]
    }

    drain_task = asyncio.create_task(_drain_until_elicitation(session_id))
    await asyncio.sleep(0.05)
    hook_task = asyncio.create_task(
        client.post(f"/v1/sessions/{session_id}/hooks/permission-request", json=payload)
    )

    event = await drain_task
    assert event["params"]["policy_name"] == "claude_native_permission"
    verdict = await _post_approval(
        client, session_id, event["elicitation_id"], "decline", {"feedback": FEEDBACK}
    )
    assert verdict.status_code == 202, verdict.text
    resp = await hook_task
    assert resp.status_code == 200, resp.text
    assert resp.json()["hookSpecificOutput"]["decision"] == {
        "behavior": "deny",
        "message": FEEDBACK,
    }
