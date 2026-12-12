// Each chat's count on the waiting list, split in two (review round 1, G2): what pauses it (its
// pop-ups) and the rest. The two add up to the server's counts_by_session, so the sidebar row,
// a folded family, the hover card, the rail and the track all show the one number.

/** The rest by chat id; `prompts` holds the pop-ups by chat id. */
export class AeOpenCounts extends Map<string, number> {
  readonly prompts = new Map<string, number>();
}

/** A chat's pop-ups on the list; undefined before the list is read, so its own count stands in. */
export function aePromptsOf(
  counts: ReadonlyMap<string, number>,
  sessionId: string,
): number | undefined {
  return counts instanceof AeOpenCounts ? (counts.prompts.get(sessionId) ?? 0) : undefined;
}
