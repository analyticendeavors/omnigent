// Whether a pinned answer row has room to stay pinned (omnigent-ae, 2026-12-10, waiting cards
// round 2 review): a phone's pane can shrink to its 96 px floor (keyboard up, landscape), and a
// sticky row as tall as the pane would cover everything above it. The row unpins while its
// scroll area is shorter than twice the row, and pins again when the area grows.

import { type RefObject, useLayoutEffect, useState } from "react";

/** The room a pinned row needs: its scroll area at least this many times the row's height. */
export const AE_PIN_ROOM = 2;

/** True while the row should stay pinned: no scroll area, or one at least twice the row. */
export function aePinFits(areaHeight: number | null, rowHeight: number): boolean {
  if (areaHeight === null || rowHeight <= 0) return true;
  return areaHeight >= rowHeight * AE_PIN_ROOM;
}

/** The nearest ancestor that scrolls up and down, or null. */
function scrollArea(el: HTMLElement): HTMLElement | null {
  for (let up = el.parentElement; up; up = up.parentElement) {
    const overflow = getComputedStyle(up).overflowY;
    if (overflow === "auto" || overflow === "scroll") return up;
  }
  return null;
}

/** Watches the row and its scroll area; false while the area is too short to pin the row in. */
export function useAePinRoom(row: RefObject<HTMLElement | null>): boolean {
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const area = scrollArea(el);
    if (!area) return;
    const check = () => setFits(aePinFits(area.clientHeight, el.offsetHeight));
    check();
    const watch = new ResizeObserver(check);
    watch.observe(area);
    watch.observe(el);
    return () => watch.disconnect();
  }, [row]);
  return fits;
}
