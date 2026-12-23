// Prev and Next in a pop-up with several questions keep the question on screen (omnigent-ae,
// 2026-12-23). The next question's reading is drawn a moment after the press: the card shrinks, the
// browser clamps the scroll to the shorter chat, then the card grows back below the view. Safari
// has no scroll anchoring to undo that, so on an iPhone the question ended up off screen.

import { type RefObject, useLayoutEffect, useRef } from "react";
import { scrollParent } from "@/hooks/useAeRevealTop";
import { aeChatViewBottom } from "@/lib/aeJumpPill";
import { aeJumpToCard } from "@/lib/aeJumpToCard";

const CHAT = '[role="log"]';
const CARD = "[data-ae-question]";
const PROGRESS = '[data-testid="ask-user-question-progress"]';
/** Clears the header and the chat's top fade, as `.turn-fold-row` in index.css does. */
const CHAT_TOP_PX = 88;

interface Edges {
  top: number;
  bottom: number;
}

/**
 * How far to scroll so the question and its buttons sit in *view*: the card's bottom edge at the
 * view's, with what there is to read above it. A question taller than the view starts at its top.
 */
export function aeStepScroll({ question, view }: { question: Edges; view: Edges }): number {
  if (question.bottom - question.top > view.bottom - view.top) return question.top - view.top;
  if (question.bottom > view.bottom) return question.bottom - view.bottom;
  return Math.min(0, question.top - view.top);
}

function pinStep(form: Element): void {
  const scroller = form instanceof HTMLElement ? scrollParent(form) : null;
  if (!scroller || form.getBoundingClientRect().height === 0) return;
  const box = scroller.getBoundingClientRect();
  const inChat = form.closest(CHAT) !== null;
  const top = (form.querySelector(PROGRESS) ?? form).getBoundingClientRect().top;
  scroller.scrollTop += aeStepScroll({
    question: { top, bottom: (form.closest(CARD) ?? form).getBoundingClientRect().bottom },
    view: {
      top: box.top + (inChat ? CHAT_TOP_PX : 0),
      bottom: inChat ? aeChatViewBottom(box.bottom) : box.bottom,
    },
  });
}

/** After a step to another question, bring it into view and hold it there while the card settles. */
export function useAeStepIntoView(root: RefObject<HTMLElement | null>, index: number): void {
  const shown = useRef(index);
  useLayoutEffect(() => {
    if (shown.current === index) return;
    shown.current = index;
    aeJumpToCard(() => root.current, {
      pin: pinStep,
      // The dock's own copy of the form scrolls in its tray, so the chat keeps its place.
      release: root.current?.closest(CHAT) != null,
    });
  }, [root, index]);
}
