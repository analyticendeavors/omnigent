// When a pending card should scroll its own top into view (omnigent-ae, 2026-12-01). The chat
// pins to the bottom, so a card taller than the view opens with its top off screen. The
// decision is on size, not position: at mount the chat has not scrolled to the card yet. It
// counts the space under the card too: a 634 px card in a 639 px view, with 39 px under it,
// still opened with its top hidden.

export function aeShouldRevealTop(args: {
  /** The chat is following the bottom. */
  atBottom: boolean;
  cardHeight: number;
  /** Content under the card inside the scroller (padding, a following row); it also scrolls past the top. */
  spaceBelow?: number;
  /** Visible height of the chat's scroller. */
  viewHeight: number;
  /** This card already did it once. */
  done: boolean;
  /** The person has scrolled by hand since the card appeared. */
  userScrolled: boolean;
}): boolean {
  return (
    !args.done &&
    !args.userScrolled &&
    args.atBottom &&
    args.viewHeight > 0 &&
    args.cardHeight + (args.spaceBelow ?? 0) > args.viewHeight
  );
}

/**
 * After the reveal, within the watch window: the chat view or the content resized and the bottom
 * pin may have moved the card, so scroll back to its top while it is still taller than the view.
 */
export function aeShouldHoldTop(args: {
  cardHeight: number;
  spaceBelow?: number;
  viewHeight: number;
  userScrolled: boolean;
  /** The card's top minus the scroller's top. */
  topOffset: number;
}): boolean {
  return (
    !args.userScrolled &&
    args.viewHeight > 0 &&
    args.cardHeight + (args.spaceBelow ?? 0) > args.viewHeight &&
    Math.abs(args.topOffset) > 1
  );
}

/** How long after an answer the next pending card still brings itself into view (2026-12-12). */
export const AE_ANSWER_HANDOFF_MS = 5000;

/**
 * After a pending card in view was answered (or left the pending stack): the next pending card
 * comes into view even though the reveal released the bottom follow, unless the window is over
 * or the person scrolled by hand since. Without it each next card opened under the composer.
 */
export function aeFollowsAnswer(args: {
  now: number;
  /** When the card in view was answered; null when none was. */
  handoffAt: number | null;
  handScrolledSince: boolean;
}): boolean {
  return (
    args.handoffAt !== null &&
    !args.handScrolledSince &&
    args.now - args.handoffAt < AE_ANSWER_HANDOFF_MS
  );
}

/** `TRANSCRIPT_SCROLLBAR_DRAG_EVENT` (pages/TranscriptScrollbar.tsx): a scrollbar drag counts as a scroll by hand. */
export const AE_SCROLLBAR_DRAG_EVENT = "transcript-scrollbar-drag";
