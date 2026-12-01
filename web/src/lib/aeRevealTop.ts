// When a pending card should scroll its own top into view (omnigent-ae, 2026-12-01). The chat
// pins to the bottom, so a card taller than the view opens with its top off screen.

export function aeShouldRevealTop(args: {
  /** The view was pinned to the bottom when the card appeared. */
  atBottom: boolean;
  cardTop: number;
  scrollerTop: number;
  /** This card already did it once. */
  done: boolean;
}): boolean {
  return !args.done && args.atBottom && args.cardTop < args.scrollerTop;
}
