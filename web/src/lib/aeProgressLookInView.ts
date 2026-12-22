// Brings a look card's press line and its outcome into view (omnigent-ae, 2026-12-21). On a
// phone, or in a short window, a card with pictures is taller than the dock's list, and the lines
// under its buttons sit below the fold or behind the reply row pinned to the list's bottom edge.

import { type RefObject, useLayoutEffect, useRef } from "react";

const PENDING = '[data-testid="ae-q-look-pending"]';
const REFUSED = '[data-testid="ae-q-look-error"]';
const ARMED = '[data-testid="ae-q-look-armed"]';

/**
 * Scroll `card` to its pending line when a press made here starts, and to its refusal or its
 * "yes is in" box when that press ends. Call the returned function on a press: a first draw, a
 * poll or a press made in another copy of the card moves nothing.
 *
 * Centred, not "nearest": the browser counts a line behind the pinned row as in view, and the
 * middle clears that row, which unpins before it fills half the list (`aePinRoom.ts`).
 */
export function useAeLookInView(card: RefObject<HTMLElement | null>, busy: boolean): () => void {
  const mine = useRef(false);
  useLayoutEffect(() => {
    if (!mine.current) return;
    if (!busy) mine.current = false;
    const line = busy
      ? card.current?.querySelector(PENDING)
      : (card.current?.querySelector(REFUSED) ?? card.current?.querySelector(ARMED));
    line?.scrollIntoView?.({ block: "center" });
  }, [card, busy]);
  return () => {
    mine.current = true;
  };
}
