// Fits the Git mode switch on the New session folder strip (omnigent-ae, 2026-12-31). Folder,
// branch and repository names truncate first; when a name would show less than about eight
// characters the switch gives up words, and only then do the names go.

import { type RefObject, useLayoutEffect } from "react";

/** The switch's sizes, widest first: all words, the pick's words, icons only. */
export const AE_START_STRIP_TIERS = ["full", "picked", "icons"] as const;

/** The least of a truncated name that is still worth reading, in px. */
const MIN_NAME_PX = 48;
/** Widths read as whole px, so leave a little for the parts they drop. */
const SLACK_PX = 2;
const NAME = "[data-workspace-collapse-label]";

export function aeFitStartStrip(bar: HTMLElement, root: HTMLElement): void {
  // Not laid out yet (hidden, or jsdom): keep the current size.
  if (!(bar.clientWidth > 0)) return;
  const names = Array.from(bar.querySelectorAll<HTMLElement>(NAME));
  // Inline, because the shared bar hides every name as soon as one truncates.
  for (const name of names) name.style.display = "block";
  const chips = Array.from(bar.children).filter(
    (child): child is HTMLElement => child instanceof HTMLElement && child !== root,
  );
  const sizes = chips.map((chip) => {
    const name = chip.querySelector<HTMLElement>(NAME);
    if (!name) return { chip, natural: chip.offsetWidth, least: chip.offsetWidth };
    const natural = chip.offsetWidth + name.scrollWidth - name.clientWidth;
    return { chip, natural, least: natural - Math.max(0, name.scrollWidth - MIN_NAME_PX) };
  });
  const style = getComputedStyle(bar);
  const px = (value: string) => Number.parseFloat(value) || 0;
  const inner =
    bar.clientWidth -
    px(style.paddingLeft) -
    px(style.paddingRight) -
    px(style.columnGap) * chips.length -
    SLACK_PX;
  const least = sizes.reduce((sum, size) => sum + size.least, 0);
  let room = 0;
  for (const tier of AE_START_STRIP_TIERS) {
    root.dataset.tier = tier;
    room = inner - root.offsetWidth;
    if (least <= room) break;
  }
  const readable = least <= room;
  if (!readable) for (const name of names) name.style.display = "none";
  // Shared evenly, shortest first: a short name stays whole and only the longer ones give way.
  let left = room;
  let count = sizes.length;
  for (const { chip, natural } of sizes.sort((a, b) => a.natural - b.natural)) {
    const share = left / count;
    chip.style.maxWidth = !readable ? "" : natural <= share ? "none" : `${Math.floor(share)}px`;
    left -= Math.min(natural, share);
    count -= 1;
  }
}

/** Keep the strip around `rootRef` fitted while it resizes, its names change or the pick does. */
export function useAeStartStripFit(rootRef: RefObject<HTMLElement | null>, pick: string) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    const bar = root?.parentElement;
    if (!root || !bar) return;
    const fit = () => aeFitStartStrip(bar, root);
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const resize = new ResizeObserver(fit);
    resize.observe(bar);
    // Its own width changes once the web font loads.
    resize.observe(root);
    const mutation = new MutationObserver(fit);
    mutation.observe(bar, { childList: true, characterData: true, subtree: true });
    return () => {
      resize.disconnect();
      mutation.disconnect();
    };
  }, [rootRef, pick]);
}
