"""AE (issue 370): browser tool text names the Agent tab and the reload step."""

from __future__ import annotations

import pytest

from omnigent.tools.builtins.browser import (
    BrowserNavigateTool,
    BrowserPressKeyTool,
    BrowserScreenshotTool,
    BrowserSnapshotTool,
)


@pytest.mark.parametrize(
    "tool",
    [BrowserNavigateTool, BrowserSnapshotTool, BrowserPressKeyTool, BrowserScreenshotTool],
)
def test_description_names_agent_tab_and_reload(tool: type) -> None:
    text = tool.description()
    assert "Agent tab" in text
    assert "browser_navigate" in text
    assert "sign" in text
