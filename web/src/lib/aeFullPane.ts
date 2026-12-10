// On a phone the open timeline fills the chat below its header, and the message
// box hides (never unmounts, so the draft and its cursor stay) until it closes.
// The dock's tray carries data-ae-full while it does; the bar and the composer's
// form key their looks on that marker. Desktop keeps the 60% tray. omnigent-ae, 2026-12-09.

/** The gap between the chat header and the full pane's top edge, in px. */
const AE_FULL_PANE_GAP = 4;

/** The least the full pane scrolls in, in px, should the header sit over the bar. */
const AE_FULL_PANE_MIN = 96;

/**
 * The full pane's scroll height in px: from just under the chat header down to the
 * bar's top, less the tray's own chrome above the scroll area. Null while the bar
 * is unmeasured.
 */
export function aeFullPaneHeight(barTop: number, headerBottom: number, chrome: number) {
  if (barTop <= 0) return null;
  return Math.max(AE_FULL_PANE_MIN, Math.floor(barTop - headerBottom - AE_FULL_PANE_GAP - chrome));
}

/** The chat header nearest the tray: the full pane stops under it. */
export function aeChatHeaderBottom(from: Element): number {
  for (let up = from.parentElement; up; up = up.parentElement) {
    const header = up.querySelector(".chat-header");
    if (header) return header.getBoundingClientRect().bottom;
  }
  return 0;
}

/** The message box's form: its card hides while the full pane is open. */
export const AE_FULL_PANE_FORM_CLASS = "has-[[data-ae-full]]:[&_[data-composer-card]]:hidden";

/**
 * The workspace bar while the full pane is open: one 34 px row more for "Close to
 * type a message", and a closed bottom edge where the message box was. The double
 * `has` outranks the bar's own dock-row height.
 */
export const AE_FULL_PANE_BAR_CLASS =
  "has-[[data-ae-full]]:mb-0 has-[[data-ae-full]]:h-[62px] has-[[data-ae-full]]:pb-[36px] has-[[data-ae-full]]:has-[[data-ae-dock-row]]:h-[90px] has-[[data-ae-full]]:has-[[data-ae-dock-row]]:pb-[64px] has-[[data-ae-full]]:rounded-b-2xl has-[[data-ae-full]]:border-b";
