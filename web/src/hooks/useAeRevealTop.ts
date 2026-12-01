// A pending card taller than the chat view opens at its top, not its bottom (omnigent-ae,
// 2026-12-01). Runs once per elicitation id; does nothing outside a conversation (Inbox,
// tests, stories) or when the card fits.

import { useContext, useLayoutEffect, type RefObject } from "react";
import { ConversationScrollLockContext } from "@/components/ai-elements/conversation";
import { aeShouldRevealTop } from "@/lib/aeRevealTop";

const HOLD_MS = 400;
const revealed = new Set<string>();

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const overflowY = getComputedStyle(p).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return p;
  }
  return null;
}

export function useAeRevealTop(
  ref: RefObject<HTMLElement | null>,
  pending: boolean,
  elicitationId: string,
) {
  const lock = useContext(ConversationScrollLockContext);
  useLayoutEffect(() => {
    const card = ref.current;
    if (!pending || !lock || !card) return;
    const scroller = scrollParent(card);
    if (!scroller) return;
    const reveal = aeShouldRevealTop({
      atBottom: lock.state.isAtBottom,
      cardTop: card.getBoundingClientRect().top,
      scrollerTop: scroller.getBoundingClientRect().top,
      done: revealed.has(elicitationId),
    });
    if (!reveal) return;
    revealed.add(elicitationId);
    // Same recipe as the "Worked for" fold: release the bottom lock and hold scroll anchoring.
    lock.stopScroll();
    lock.state.isAtBottom = false;
    lock.state.escapedFromLock = true;
    scroller.style.overflowAnchor = "none";
    window.setTimeout(() => {
      scroller.style.overflowAnchor = "";
    }, HOLD_MS);
    card.scrollIntoView?.({ block: "start" });
  }, [ref, pending, elicitationId, lock]);
}
