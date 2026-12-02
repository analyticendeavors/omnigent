// When the "Jump to the question" pill shows (omnigent-ae, 2026-12-02). A pure function of
// geometry, so a stale observer entry cannot leave the pill up over a visible question.

/** True only when the target's top edge is at or below the visible bottom of the chat's scroller. */
export function aeQuestionBelowView(args: { targetTop: number; viewBottom: number }): boolean {
  return args.targetTop >= args.viewBottom - 1;
}

/** The chat scroller fades its last 32 px (`.chat-scroll-fade` and `.chat-scroll-composer-fade` in index.css); a row there is not readable. */
export const AE_CHAT_FADE_PX = 32;

/** The bottom edge below which a row cannot be read: the scroller's bottom minus its fade. */
export function aeChatViewBottom(scrollerBottom: number): number {
  return scrollerBottom - AE_CHAT_FADE_PX;
}
