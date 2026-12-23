// Scroll the chat to a pending question's card (omnigent-ae, 2026-12-06). The card sits below
// the windowed transcript, so a smooth scroll toward it mounts rows that measure taller than
// their estimate; the list grows, the card moves down, and the virtualizer's scroll correction
// ends the smooth scroll early. One press moved only part of the way. Release the bottom-lock,
// jump at once, then re-pin each frame until the card holds still, the reader takes over, or
// the budget runs out.

import { releaseConversationScrollLock } from "@/components/ai-elements/conversation";

/** How long the card must hold still before the jump counts as landed, in ms. Rows mounted by
 * the jump keep measuring for a few hundred ms after it. */
export const AE_JUMP_QUIET_MS = 400;
/** The longest the jump keeps re-pinning, in ms. */
export const AE_JUMP_BUDGET_MS = 2000;
const READER_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
/** Instant even if a scroller sets `scroll-behavior: smooth`, which would bring the bug back. */
const PIN: ScrollIntoViewOptions = { block: "center", behavior: "instant" };

/** Ends the hold in progress, so a second press restarts it instead of running two. */
let stopActive: (() => void) | null = null;

/**
 * Bring the element `find` returns into view and hold it there while the rows above it settle.
 * `find` is called again on every frame, since the card can re-render as a new node. `pin` puts it
 * where it belongs (the middle by default); `release` false leaves the chat's bottom-lock alone.
 */
export function aeJumpToCard(
  find: () => Element | null | undefined,
  {
    pin = (el) => el.scrollIntoView(PIN),
    release = true,
  }: { pin?: (el: Element) => void; release?: boolean } = {},
): void {
  stopActive?.();
  const first = find();
  if (!first) return;
  if (release) releaseConversationScrollLock();
  pin(first);
  const deadline = performance.now() + AE_JUMP_BUDGET_MS;
  const spot = (el: Element) => {
    const { top, height } = el.getBoundingClientRect();
    return { top, height };
  };
  let last = spot(first);
  let lastMove = performance.now();
  let frame = 0;
  // The reader's own scroll or press ends the hold; a held key's auto-repeat does not.
  const onReader = (event: Event) => {
    if (event instanceof KeyboardEvent && event.repeat) return;
    stop();
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const type of READER_EVENTS) window.removeEventListener(type, onReader, true);
    if (stopActive === stop) stopActive = null;
  };
  stopActive = stop;
  for (const type of READER_EVENTS) {
    window.addEventListener(type, onReader, { capture: true, passive: true });
  }
  const tick = () => {
    const el = find();
    if (!el || performance.now() >= deadline) return stop();
    const now = performance.now();
    const seen = spot(el);
    // A card that grows without moving can still run past the bottom of the view.
    const still = Math.abs(seen.top - last.top) < 1 && !(Math.abs(seen.height - last.height) >= 1);
    if (seen.height === 0) {
      lastMove = now; // hidden while its text loads: wait for it to be drawn
    } else if (still) {
      if (now - lastMove >= AE_JUMP_QUIET_MS) return stop();
    } else {
      lastMove = now;
      pin(el);
      last = spot(el);
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
}

/** Scroll the chat to the pending question (pop-up) whose card carries `data-ae-question`. */
export function aeJumpToQuestion(anchor: string): void {
  aeJumpToCard(() =>
    [...document.querySelectorAll("[data-ae-question]")].find(
      (el) => el.getAttribute("data-ae-question") === anchor,
    ),
  );
}
