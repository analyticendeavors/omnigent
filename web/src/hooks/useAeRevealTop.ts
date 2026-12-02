// A pending card taller than the chat view opens at its top, not its bottom (omnigent-ae,
// 2026-12-01). Looks for the scroller each frame (it can be missing at mount), reveals once per
// elicitation id, then for 1.5 s re-applies when a resize lets the chat's bottom pin move the card.
// A scroll by hand, an unmount or the end of the window stops everything. Does nothing outside a conversation.

import { useContext, useLayoutEffect, type RefObject } from "react";
import { ConversationScrollLockContext } from "@/components/ai-elements/conversation";
import { aeShouldHoldTop, aeShouldRevealTop } from "@/lib/aeRevealTop";

const HOLD_MS = 400;
/** Watching for a tall card ends this long after mount, so a later tap that grows it cannot move the chat. */
const WATCH_MS = 1500;
const revealed = new Set<string>();
const HAND_EVENTS = ["wheel", "touchmove", "keydown", "pointerdown"] as const;

export function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const overflowY = getComputedStyle(p).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return p;
  }
  return null;
}

/** What sits under the card inside the scroller's content. */
function spaceBelow(card: HTMLElement, scroller: HTMLElement): number {
  const bottomInContent =
    card.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top + scroller.scrollTop;
  return Math.max(0, scroller.scrollHeight - bottomInContent);
}

export function useAeRevealTop(
  ref: RefObject<HTMLElement | null>,
  pending: boolean,
  elicitationId: string,
) {
  const lock = useContext(ConversationScrollLockContext);
  useLayoutEffect(() => {
    // `ref` marks a node inside the card; the card is its parent.
    const card = ref.current?.parentElement;
    if (!pending || !lock || !card || revealed.has(elicitationId)) return;
    let scroller: HTMLElement | null = null;
    let held = false;
    let userScrolled = false;
    let frame = 0;
    let stopped = false;
    let settled = false;
    let anchorTimer = 0;
    let anchorSet = false;
    const stop = () => {
      stopped = true;
      window.clearTimeout(anchorTimer);
      if (anchorSet && scroller) scroller.style.overflowAnchor = "";
      cancelAnimationFrame(frame);
      window.clearTimeout(watchTimer);
      observer?.disconnect();
      for (const type of HAND_EVENTS) {
        scroller?.removeEventListener(type, onHand);
        card.removeEventListener(type, onHand);
      }
    };
    const onHand = () => {
      userScrolled = true;
      stop();
    };
    // The scroller can be missing at mount (the chat and the card render together), so look again on every attempt.
    const findScroller = () => {
      scroller = scrollParent(card);
      if (!scroller) return false;
      for (const type of HAND_EVENTS) scroller.addEventListener(type, onHand, { passive: true });
      for (const el of [scroller, scroller.firstElementChild]) if (el) observer?.observe(el);
      return true;
    };
    const attempt = () => {
      if (stopped || settled) return;
      // Not held and not following the bottom: skip every layout read (the frame loop checks again).
      if (!held && !lock.state.isAtBottom) return;
      if (!scroller && !findScroller()) return;
      if (!scroller) return;
      const size = {
        cardHeight: card.getBoundingClientRect().height,
        spaceBelow: spaceBelow(card, scroller),
        viewHeight: scroller.clientHeight,
        userScrolled,
      };
      const topOffset = card.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      const go = held
        ? aeShouldHoldTop({ ...size, topOffset })
        : aeShouldRevealTop({ ...size, atBottom: lock.state.isAtBottom, done: false });
      if (!go) return;
      const wasHeld = held;
      held = true;
      revealed.add(elicitationId);
      // Same recipe as the "Worked for" fold: release the bottom lock and hold scroll anchoring.
      // Repeated on every re-apply: a scroll that ends near the bottom makes the library follow it again.
      lock.stopScroll();
      lock.state.isAtBottom = false;
      lock.state.escapedFromLock = true;
      scroller.style.overflowAnchor = "none";
      anchorSet = true;
      window.clearTimeout(anchorTimer);
      anchorTimer = window.setTimeout(() => {
        if (scroller) scroller.style.overflowAnchor = "";
        anchorSet = false;
      }, HOLD_MS);
      const before = scroller.scrollTop;
      card.scrollIntoView?.({ block: "start" });
      // A re-apply that moved nothing means the top cannot get any closer: stop writing until a resize.
      if (wasHeld && scroller.scrollTop === before) settled = true;
    };
    for (const type of HAND_EVENTS) card.addEventListener(type, onHand, { passive: true });
    const watchTimer = window.setTimeout(stop, WATCH_MS);
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            settled = false;
            attempt();
          });
    observer?.observe(card);
    attempt();
    frame = requestAnimationFrame(function again() {
      attempt();
      if (!stopped) frame = requestAnimationFrame(again);
    });
    return stop;
  }, [ref, pending, elicitationId, lock]);
}
