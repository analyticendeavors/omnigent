"""Real-layout coverage: a short chat's last message sits on the composer."""

from __future__ import annotations

from playwright.sync_api import Page, expect

_VIEWPORT = {"width": 1280, "height": 900}
# The column keeps 24px of bottom padding under the last message.
_MAX_GAP_PX = 32

_GAP = """
() => {
  const rows = document.querySelectorAll('.chat-conversation-content [data-index]');
  const scroller = document.querySelector('.chat-conversation-content').parentElement;
  const last = rows[rows.length - 1];
  return scroller.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
}
"""

_LIFT = """
(px) => {
  const column = document.querySelector('.chat-conversation-content');
  column.parentElement.style.paddingBottom = px;
}
"""


def _seed_one_turn(session_id: str) -> None:
    from omnigent.entities import MessageData, NewConversationItem
    from omnigent.stores.conversation_store.sqlalchemy_store import (
        SqlAlchemyConversationStore,
    )
    from tests.e2e_ui.conftest import _server_state

    SqlAlchemyConversationStore(str(_server_state["database_uri"])).append(
        session_id,
        [
            NewConversationItem(
                type="message",
                response_id="resp_short",
                data=MessageData(
                    role="user", content=[{"type": "input_text", "text": "short prompt"}]
                ),
            ),
            NewConversationItem(
                type="message",
                response_id="resp_short",
                data=MessageData(
                    role="assistant",
                    agent="hello_world",
                    content=[{"type": "output_text", "text": "short reply"}],
                ),
            ),
        ],
    )


def test_short_chat_rests_on_the_composer(page: Page, seeded_session: tuple[str, str]) -> None:
    base_url, session_id = seeded_session
    _seed_one_turn(session_id)
    page.set_viewport_size(_VIEWPORT)
    page.goto(f"{base_url}/c/{session_id}")
    expect(page.get_by_text("short reply")).to_be_visible()
    page.wait_for_timeout(500)

    gap = page.evaluate(_GAP)
    assert 0 <= gap <= _MAX_GAP_PX, f"blank space under the last message: {gap}px"

    # The open dock tray pads the scroller; closing it restores the padding.
    page.evaluate(_LIFT, "200px")
    assert abs(page.evaluate(_GAP) - (gap + 200)) <= 2
    page.evaluate(_LIFT, "")
    assert abs(page.evaluate(_GAP) - gap) <= 2
