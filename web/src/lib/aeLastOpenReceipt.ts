// Which merged pull request receipt in the chat opens on its own. Only a receipt
// that offers "Mark session done" opens, and when several do (two stacked under
// one message, or the same pull request named in two messages), only the one
// lowest on the page opens; the others stay one row. 2026-12-01: a finished
// session ended on two open Merged receipts that offered nothing.
// The chat is virtualized, so "on the page" means mounted: a lower receipt
// scrolled far out of view does not hold an upper one shut.

import { useLayoutEffect, useState } from "react";

const candidates = new Set<HTMLElement>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

/** Whether no other candidate sits below `el` in the document. */
function isLowest(el: HTMLElement): boolean {
  for (const other of candidates) {
    if (other !== el && el.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) {
      return false;
    }
  }
  return true;
}

/**
 * True while `el` wants to open on its own (`active`) and no other such
 * receipt is lower on the page. Starts true, so a lone receipt is open from
 * its first frame.
 */
export function useAeLowestOpenReceipt(el: HTMLElement | null, active: boolean): boolean {
  const [lowest, setLowest] = useState(true);
  useLayoutEffect(() => {
    if (!active || !el) return;
    const check = () => setLowest(isLowest(el));
    candidates.add(el);
    listeners.add(check);
    notify();
    return () => {
      candidates.delete(el);
      listeners.delete(check);
      setLowest(true);
      notify();
    };
  }, [el, active]);
  return active && lowest;
}
