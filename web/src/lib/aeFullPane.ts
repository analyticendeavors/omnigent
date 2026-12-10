// The chat column round the dock's tray (omnigent-ae). The screen-filling phone pane that
// lived here went with waiting cards round 2 (2026-12-10): the phone pane now fits what it
// holds, capped at 62% of the window, and the message box stays. Only the column lookup is
// left; the dock uses it to find the bar it measures.

/** The chat column round the tray: the nearest box that also holds the chat header. */
export function aeChatColumn(from: Element): Element | null {
  for (let up = from.parentElement; up; up = up.parentElement) {
    if (up.querySelector(".chat-header")) return up;
  }
  return null;
}
