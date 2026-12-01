// When a pending card should scroll its own top into view (omnigent-ae, 2026-12-01). The chat
// pins to the bottom, so a card taller than the view opens with its top off screen. The
// decision is on size, not position: at mount the chat has not scrolled to the card yet.

export function aeShouldRevealTop(args: {
  /** The chat is following the bottom. */
  atBottom: boolean;
  cardHeight: number;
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
    args.cardHeight > args.viewHeight
  );
}
