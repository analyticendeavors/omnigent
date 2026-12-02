// A mis-tap guard for the question pop-up (omnigent-ae, 2026-12-02). A tap aimed at something that
// has just moved must not send an answer, so the card counts as not armed for 500 ms after it
// mounts and for 300 ms after its root changes height. Returns a function that reads the answer
// at press time, so a press needs no re-render.

import { type RefObject, useCallback, useEffect, useRef } from "react";

export const ARM_AFTER_MOUNT_MS = 500;
export const ARM_AFTER_RESIZE_MS = 300;

export function useAeArmed(root: RefObject<HTMLElement | null>): () => boolean {
  const armedAt = useRef(Date.now() + ARM_AFTER_MOUNT_MS);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let last: number | null = null;
    const observer = new ResizeObserver((entries) => {
      const height = entries[entries.length - 1]?.contentRect.height;
      if (height === undefined) return;
      // The first report only sets the baseline; the mount window already covers it.
      if (last !== null && height !== last) {
        armedAt.current = Math.max(armedAt.current, Date.now() + ARM_AFTER_RESIZE_MS);
      }
      last = height;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [root]);
  return useCallback(() => Date.now() >= armedAt.current, []);
}
