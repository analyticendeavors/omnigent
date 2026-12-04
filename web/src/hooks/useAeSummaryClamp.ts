// A tile summary clamped to two lines (omnigent-ae, 2026-12-03). `cut` is true when the text is
// really cut off, measured with a ResizeObserver (scrollHeight over clientHeight), so a Details
// toggle shows only then. While `open` the clamp is off and the last measure is kept, so the
// toggle stays to close it again.
import { useLayoutEffect, useRef, useState } from "react";

export function useAeSummaryClamp(enabled: boolean, open: boolean, text: string | undefined) {
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled || open) return;
    const measure = () => setCut(el.scrollHeight > el.clientHeight);
    measure();
    // Web fonts change line breaks after first paint: measure once more when they are ready.
    let alive = true;
    document.fonts?.ready?.then(() => {
      if (alive) measure();
    });
    if (typeof ResizeObserver === "undefined") return () => void (alive = false);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [enabled, open, text]);
  return { ref, cut: enabled && cut };
}
