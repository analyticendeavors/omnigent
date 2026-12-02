// When the "Jump to the question" pill shows (omnigent-ae, 2026-12-02). A pure function of
// geometry, so a stale observer entry cannot leave the pill up over a visible question.

/** True only when the target's top edge is at or below the visible bottom of the chat's scroller. */
export function aeQuestionBelowView(args: { targetTop: number; viewBottom: number }): boolean {
  return args.targetTop >= args.viewBottom - 1;
}
