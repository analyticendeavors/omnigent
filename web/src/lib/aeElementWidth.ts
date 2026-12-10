// A row's time text, measured (omnigent-ae, 2026-12-10): the title's reserve follows
// the text's rendered width ("2d" is about half of "11mo") instead of the 34px column.

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A callback ref and the element's rendered width in px, rounded up, kept current
 * with a ResizeObserver. Null until measured, and where nothing can be measured
 * (no ResizeObserver, or a zero width as in jsdom), so callers keep their fallback.
 */
export function useAeElementWidth<T extends HTMLElement>(): [
  (el: T | null) => void,
  number | null,
] {
  const [width, setWidth] = useState<number | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (el === null) {
      setWidth(null);
      return;
    }
    const measure = () => {
      const w = Math.ceil(el.getBoundingClientRect().width);
      setWidth(w > 0 ? w : null);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(measure);
    observer.current.observe(el);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return [ref, width];
}
