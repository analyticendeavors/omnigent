// A row's time text, measured (omnigent-ae, 2026-12-10): the title's reserve follows
// the text's rendered width ("2d" is about half of "11mo") instead of the 34px column.

import { useEffect, useState } from "react";

/**
 * A callback ref and the element's rendered width in px, rounded up, kept current
 * with a ResizeObserver. Null until measured, and where nothing can be measured
 * (no ResizeObserver, or a zero width as in jsdom), so callers keep their fallback.
 *
 * The ref only stores the element; one effect keyed on it creates and disconnects the
 * observer, so StrictMode's mount, unmount and remount ends with a live observer
 * (review round 1, 2026-12-10: a split ref and cleanup left it disconnected).
 */
export function useAeElementWidth<T extends HTMLElement>(): [
  (el: T | null) => void,
  number | null,
] {
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (el === null) return;
    const measure = () => {
      const w = Math.ceil(el.getBoundingClientRect().width);
      setWidth(w > 0 ? w : null);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [setEl, el === null ? null : width];
}
