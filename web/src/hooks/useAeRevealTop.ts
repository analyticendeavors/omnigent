// A pending card taller than the chat view opens at its top, not its bottom (omnigent-ae,
// 2026-12-01). Looks for the scroller each frame (it can be missing at mount), reveals once per
// elicitation id, then for 1.5 s re-applies when a resize lets the chat's bottom pin move the card.
// A scroll by hand, an unmount or the end of the window stops everything. Does nothing outside a conversation.
// 2026-12-12: the reveal releases the bottom follow, so after an answer the next card opened under
// the composer. A card answered through aeAnswerVia that stops pending while in view leaves a
// handoff mark for its chat; within aeFollowsAnswer's window the next pending card below it (else
// the first one) takes it and comes into view, unless a scroll by hand came in between.

import { useContext, useLayoutEffect, useRef, type RefObject } from "react";
import { ConversationScrollLockContext } from "@/components/ai-elements/conversation";
import {
  AE_ANSWER_HANDOFF_MS,
  AE_SCROLLBAR_DRAG_EVENT,
  aeFollowsAnswer,
  aeShouldHoldTop,
  aeShouldRevealTop,
} from "@/lib/aeRevealTop";

const HOLD_MS = 400;
/** Watching for a tall card ends this long after mount, so a later tap that grows it cannot move the chat. */
const WATCH_MS = 1500;
const revealed = new Set<string>();
const HAND_EVENTS = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
/** A scroll by hand after an answer: no pointerdown, since the tap on the answer is not one. */
const HANDOFF_HAND_EVENTS = ["wheel", "touchmove", "keydown", AE_SCROLLBAR_DRAG_EVENT] as const;
const JUMP_PILL = '[data-testid="ask-user-question-jump"]';

/** The last card in view that was answered: when, in which chat, and which card. */
interface Handoff {
  at: number;
  scroller: HTMLElement;
  chat: string | null;
  id: string;
  /** Pending cards that sat above the answered one: they come after the ones below it. */
  above: Set<HTMLElement>;
  timer: number;
  frame: number;
}
let handoff: Handoff | null = null;

/** Every pending card in a chat, so one whose watch has ended can still take a handoff. */
interface Waiter {
  card: HTMLElement;
  chat: string | null;
  wake: () => void;
}
const waiters = new Set<Waiter>();
/** Cards whose answer went out through aeAnswerVia: an answer, not an agent's cancel or a chat switch. */
const answered = new WeakSet<HTMLElement>();

/** Wraps a card's answer sender so the card counts as answered; `ref` is the hook's marker node. */
export function aeAnswerVia<A extends unknown[], R>(
  ref: RefObject<HTMLElement | null>,
  send: (...args: A) => R,
): (...args: A) => R {
  return (...args) => {
    const card = ref.current?.parentElement;
    if (card) answered.add(card);
    return send(...args);
  };
}

function onHandoffHand(event: Event) {
  if (event.type === "click" && !(event.target as Element | null)?.closest?.(JUMP_PILL)) return;
  clearHandoff();
}
function clearHandoff() {
  if (!handoff) return;
  for (const type of [...HANDOFF_HAND_EVENTS, "click"])
    handoff.scroller.removeEventListener(type, onHandoffHand);
  window.clearTimeout(handoff.timer);
  cancelAnimationFrame(handoff.frame);
  handoff = null;
}
function markHandoff(card: HTMLElement, scroller: HTMLElement, chat: string | null, id: string) {
  clearHandoff();
  const above = new Set<HTMLElement>();
  for (const w of waiters)
    if (card.compareDocumentPosition(w.card) & Node.DOCUMENT_POSITION_PRECEDING) above.add(w.card);
  const mark: Handoff = { at: Date.now(), scroller, chat, id, above, timer: 0, frame: 0 };
  handoff = mark;
  for (const type of [...HANDOFF_HAND_EVENTS, "click"])
    scroller.addEventListener(type, onHandoffHand, { passive: true });
  mark.timer = window.setTimeout(clearHandoff, AE_ANSWER_HANDOFF_MS);
  // After the commit removes the answered card, so the next card is measured where it ends up.
  mark.frame = requestAnimationFrame(() => {
    const ready = [...waiters].filter(
      (w) => w.chat === chat && w.card.isConnected && scrollParent(w.card) === scroller,
    );
    ready.sort((a, b) =>
      a.card.compareDocumentPosition(b.card) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
    const order = [
      ...ready.filter((w) => !above.has(w.card)),
      ...ready.filter((w) => above.has(w.card)),
    ];
    // The first card in order takes the mark, whatever path it acts on.
    for (const w of order) {
      if (handoff !== mark) break;
      w.wake();
    }
  });
}
function followsHandoff(scroller: HTMLElement, chat: string | null, id: string): boolean {
  return (
    handoff !== null &&
    handoff.scroller === scroller &&
    handoff.chat === chat &&
    handoff.id !== id &&
    aeFollowsAnswer({ now: Date.now(), handoffAt: handoff.at, handScrolledSince: false })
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

/** Any part of the card inside the chat's view. */
function inView(card: HTMLElement, scroller: HTMLElement): boolean {
  const rect = card.getBoundingClientRect();
  const top = scroller.getBoundingClientRect().top;
  return rect.bottom > top && rect.top < top + scroller.clientHeight;
}

export function useAeRevealTop(
  ref: RefObject<HTMLElement | null>,
  pending: boolean,
  elicitationId: string,
  /** The chat the card is in: a handoff never crosses chats that share a scroller. */
  conversationId?: string | null,
) {
  const lock = useContext(ConversationScrollLockContext);
  /** What the last pending run saw, for the mark when pending ends. */
  const seen = useRef<{ card: HTMLElement; chat: string | null; id: string } | null>(null);
  useLayoutEffect(() => {
    // `ref` marks a node inside the card; the card is its parent.
    const card = ref.current?.parentElement;
    if (!pending || !lock || !card) return;
    const chat = conversationId ?? null;
    seen.current = { card, chat, id: elicitationId };
    let scroller: HTMLElement | null = null;
    let held = false;
    let userScrolled = false;
    let frame = 0;
    let stopped = true;
    let settled = false;
    let anchorTimer = 0;
    let anchorSet = false;
    let watchTimer = 0;
    let observer: ResizeObserver | null = null;
    /** This card took a handoff: it counts as following the bottom for the rest of its watch. */
    let handedOver = false;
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
    const listenScroller = (el: HTMLElement) => {
      for (const type of HAND_EVENTS) el.addEventListener(type, onHand, { passive: true });
      for (const node of [el, el.firstElementChild]) if (node) observer?.observe(node);
    };
    // The scroller can be missing at mount (the chat and the card render together), so look again on every attempt.
    const findScroller = () => {
      scroller = scrollParent(card);
      if (!scroller) return false;
      listenScroller(scroller);
      return true;
    };
    const reveal = (el: HTMLElement) => {
      const wasHeld = held;
      held = true;
      revealed.add(elicitationId);
      // Same recipe as the "Worked for" fold: release the bottom lock and hold scroll anchoring.
      // Repeated on every re-apply: a scroll that ends near the bottom makes the library follow it again.
      lock.stopScroll();
      lock.state.isAtBottom = false;
      lock.state.escapedFromLock = true;
      el.style.overflowAnchor = "none";
      anchorSet = true;
      window.clearTimeout(anchorTimer);
      anchorTimer = window.setTimeout(() => {
        el.style.overflowAnchor = "";
        anchorSet = false;
      }, HOLD_MS);
      const before = el.scrollTop;
      card.scrollIntoView?.({ block: "start" });
      // A re-apply that moved nothing means the top cannot get any closer: stop writing until a resize.
      if (wasHeld && el.scrollTop === before) settled = true;
    };
    const attempt = (woken = false) => {
      if (woken) settled = false;
      if (stopped || settled) return;
      // Not held and not following the bottom: skip every layout read (the frame loop checks
      // again), unless a card in view in this chat was just answered. A woken card takes the mark.
      const afterAnswer = woken || (!held && !handedOver && !lock.state.isAtBottom);
      if (afterAnswer && !handoff) return;
      if (!scroller && !findScroller()) return;
      if (!scroller) return;
      if (afterAnswer && !followsHandoff(scroller, chat, elicitationId)) return;
      const size = {
        cardHeight: card.getBoundingClientRect().height,
        spaceBelow: spaceBelow(card, scroller),
        viewHeight: scroller.clientHeight,
        userScrolled,
      };
      const topOffset = card.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      const go = held
        ? aeShouldHoldTop({ ...size, topOffset })
        : // Following the bottom, or handed over by an answer.
          aeShouldRevealTop({ ...size, atBottom: true, done: false });
      if (afterAnswer) {
        clearHandoff();
        handedOver = true;
        // A card that fits: follow the bottom again, so it sits just above the composer.
        if (!go) {
          void lock.scrollToBottom?.("instant");
          return;
        }
      }
      if (go) reveal(scroller);
    };
    // Watch for WATCH_MS; a handoff to a card whose watch ended starts it again.
    const start = (woken = false) => {
      if (!stopped) return;
      stopped = false;
      settled = false;
      userScrolled = false;
      for (const type of HAND_EVENTS) card.addEventListener(type, onHand, { passive: true });
      watchTimer = window.setTimeout(stop, WATCH_MS);
      observer =
        typeof ResizeObserver === "undefined"
          ? null
          : new ResizeObserver(() => {
              settled = false;
              attempt();
            });
      observer?.observe(card);
      if (scroller) listenScroller(scroller);
      attempt(woken);
      frame = requestAnimationFrame(function again() {
        attempt();
        if (!stopped) frame = requestAnimationFrame(again);
      });
    };
    const waiter: Waiter = { card, chat, wake: () => (stopped ? start(true) : attempt(true)) };
    waiters.add(waiter);
    // A card revealed before (a chat switch back) still waits for a handoff, but does not move on mount.
    if (!revealed.has(elicitationId)) start();
    return () => {
      waiters.delete(waiter);
      stop();
    };
  }, [ref, pending, elicitationId, lock, conversationId]);
  // Only the end of pending (an answer, a cancel or an unmount) leaves a mark, never a re-run on
  // another dependency; after this effect's sibling above, so the card is off the waiter list.
  useLayoutEffect(() => {
    if (!pending) return;
    return () => {
      const last = seen.current;
      if (!last || !answered.has(last.card)) return;
      answered.delete(last.card);
      const el = scrollParent(last.card);
      if (el && inView(last.card, el)) markHandoff(last.card, el, last.chat, last.id);
    };
  }, [pending]);
}
