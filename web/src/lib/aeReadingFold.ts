// When a question's reading starts folded (omnigent-ae, 2026-12-02). The fold height is the
// first block held between 4 and 8 lines; the reading folds only when it is more than 40% of
// the visible chat and at least 3 lines would be hidden. Any doubt answers "open".

export const AE_FOLD_MIN_LINES = 4;
export const AE_FOLD_MAX_LINES = 8;
export const AE_FOLD_VIEW_SHARE = 0.4;
export const AE_FOLD_MIN_HIDDEN_LINES = 3;

export function aeReadingFold(args: {
  /** The whole reading's height, as if unclipped. */
  fullHeight: number;
  /** The first block's height. */
  firstBlockHeight: number;
  /** One line of text, in px. */
  lineHeight: number;
  /** Visible height of the chat's scroller (the window when there is none). */
  viewHeight: number;
}): number | "open" {
  const { fullHeight, firstBlockHeight, lineHeight, viewHeight } = args;
  for (const n of [fullHeight, firstBlockHeight, lineHeight, viewHeight]) {
    if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "open";
  }
  const fold = Math.min(
    Math.max(firstBlockHeight, AE_FOLD_MIN_LINES * lineHeight),
    AE_FOLD_MAX_LINES * lineHeight,
  );
  if (fullHeight <= AE_FOLD_VIEW_SHARE * viewHeight) return "open";
  if (fullHeight - fold < AE_FOLD_MIN_HIDDEN_LINES * lineHeight) return "open";
  return fold;
}
