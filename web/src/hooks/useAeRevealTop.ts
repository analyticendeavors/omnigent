// A pending card taller than the chat view opens at its top, not its bottom (omnigent-ae,
// 2026-12-01). Looks for the scroller each frame (it can be missing at mount), reveals once per
// elicitation id, then for 1.5 s re-applies when a resize lets the chat's bottom pin move the card.
// A scroll by hand, an unmount or the end of the window stops everything. Does nothing outside a conversation.
// 2026-12-12: the reveal releases the bottom follow, so after an answer the next card opened under
// the composer. A card in view that is answered (or leaves the pending stack) leaves a handoff
// mark; a new card within aeFollowsAnswer's window comes into view anyway, unless a scroll by
// hand came in between.

import { useContext, useLayoutEffect, type RefObject } from "react";
import { ConversationScrollLockContext } from "@/components/ai-elements/conversation";
import { aeFollowsAnswer, aeShouldHoldTop, aeShouldRevealTop } from "@/lib/aeRevealTop";

const HOLD_MS = 400;
/** Watching for a tall card ends this long after mount, so a later tap that grows it cannot move the chat. */
const WATCH_MS = 1500;
const revealed = new Set<string>();
const HAND_EVENTS = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
/** No pointerdown: the tap on the answer button is not a scroll by hand. */
const HANDOFF_HAND_EVENTS = ["wheel", "touchmove", "keydown"] as const;

/** The last card in view that was answered: when, and in which chat scroller. */
let handoff: { at: number; scroller: HTMLElement; handScrolled: boolean } | null = null;

function dropHandoffListeners() {
  for (const type of HANDOFF_HAND_EVENTS)
    handoff?.scroller.removeEventListener(type, onHandoffHand);
}
function onHandoffHand() {
  if (!handoff) return;
  handoff.handScrolled = true;
  dropHandoffListeners();
}
function clearHandoff() {
  dropHandoffListeners();
  handoff = null;
}
function markHandoff(scroller: HTMLElement) {
  clearHandoff();
  handoff = { at: Date.now(), scroller, handScrolled: false };
  for (const type of HANDOFF_HAND_EVENTS)
    scroller.addEventListener(type, onHandoffHand, { passive: true });
}
function followsHandoff(scroller: HTMLElement): boolean {
  return (
    handoff?.scroller === scroller &&
    aeFollowsAnswer({
      now: Date.now(),
      handoffAt: handoff.at,
      handScrolledSince: handoff.handScrolled,
    })
  );
}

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

function topInView(card: HTMLElement, scroller: HTMLElement): boolean {
  const top = card.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  return top >= 0 && top < scroller.clientHeight;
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
      // Not held and not following the bottom: skip every layout read (the frame loop checks
      // again), unless a card in view in this chat was just answered.
      const afterAnswer = !held && !lock.state.isAtBottom;
      if (afterAnswer && !handoff) return;
      if (!scroller && !findScroller()) return;
      if (!scroller) return;
      if (afterAnswer && !followsHandoff(scroller)) return;
      const size = {
        cardHeight: card.getBoundingClientRect().height,
        spaceBelow: spaceBelow(card, scroller),
        viewHeight: scroller.clientHeight,
        userScrolled,
      };
      const topOffset = card.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      const go = held
        ? aeShouldHoldTop({ ...size, topOffset })
        : // Following the bottom, or handed over by an answer (afterAnswer).
          aeShouldRevealTop({ ...size, atBottom: true, done: false });
      if (afterAnswer) {
        clearHandoff();
        // A card that fits: follow the bottom again, so it sits just above the composer.
        if (!go) {
          void lock.scrollToBottom?.("instant");
          return;
        }
      }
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
    return () => {
      // Answered or gone while in view (revealed here, or its top inside the scroller): hand over.
      const chat = scroller ?? scrollParent(card);
      if (chat && (held || topInView(card, chat))) markHandoff(chat);
      stop();
    };
  }, [ref, pending, elicitationId, lock]);
}
