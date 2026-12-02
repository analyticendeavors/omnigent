// A pending card taller than the chat view opens at its top, not its bottom (omnigent-ae,
// 2026-12-01). Measured on mount, on the next frame and when the card first resizes, because
// the chat has not scrolled to a new card when it mounts. Once per elicitation id; stops at
// the first reveal or the first scroll by hand. Does nothing outside a conversation.

import { useContext, useLayoutEffect, type RefObject } from "react";
import { ConversationScrollLockContext } from "@/components/ai-elements/conversation";
import { aeShouldRevealTop } from "@/lib/aeRevealTop";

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
    const scroller = scrollParent(card);
    if (!scroller) return;
    let userScrolled = false;
    let frame = 0;
    const stop = () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(watchTimer);
      observer?.disconnect();
      for (const type of HAND_EVENTS) {
        scroller.removeEventListener(type, onHand);
        card.removeEventListener(type, onHand);
      }
    };
    const attempt = () => {
      const reveal = aeShouldRevealTop({
        atBottom: lock.state.isAtBottom,
        cardHeight: card.getBoundingClientRect().height,
        spaceBelow: spaceBelow(card, scroller),
        viewHeight: scroller.clientHeight,
        done: revealed.has(elicitationId),
        userScrolled,
      });
      if (!reveal) return;
      revealed.add(elicitationId);
      stop();
      // Same recipe as the "Worked for" fold: release the bottom lock and hold scroll anchoring.
      lock.stopScroll();
      lock.state.isAtBottom = false;
      lock.state.escapedFromLock = true;
      scroller.style.overflowAnchor = "none";
      window.setTimeout(() => {
        scroller.style.overflowAnchor = "";
      }, HOLD_MS);
      card.scrollIntoView?.({ block: "start" });
    };
    const onHand = () => {
      userScrolled = true;
      stop();
    };
    for (const type of HAND_EVENTS) {
      scroller.addEventListener(type, onHand, { passive: true });
      card.addEventListener(type, onHand, { passive: true });
    }
    const watchTimer = window.setTimeout(stop, WATCH_MS);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => attempt());
    observer?.observe(card);
    attempt();
    frame = requestAnimationFrame(attempt);
    return stop;
  }, [ref, pending, elicitationId, lock]);
}
