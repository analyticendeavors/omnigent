// A look card that follows its pull request's live head (omnigent-ae, 2026-12-17): commits after
// the pictures move the card to the new head, and a press refused for a moved head says where it
// moved instead of ending the card.

/** The refusal code the yes and approve-look routes answer for a head that moved. */
export const AE_HEAD_MOVED = "merge_head_moved";

/** A press refused because the pull request's head moved; `head` is GitHub's head now. */
export class AeHeadMovedError extends Error {
  readonly head: string | null;
  constructor(message: string, head: string | null) {
    super(message);
    this.name = "AeHeadMovedError";
    this.head = head;
  }
}

/** A copy of a refused answer to read later, when the response can be copied. */
export function aeRefusalCopy(res: Response): Response | null {
  return typeof res.clone === "function" ? res.clone() : null;
}

/** Throws `AeHeadMovedError` when the refusal `copy` is a moved head; else returns. */
export async function aeThrowIfHeadMoved(copy: Response | null, text: string): Promise<void> {
  if (!copy) return;
  const body = (await copy.json().catch(() => null)) as {
    error?: { code?: unknown; head?: unknown };
  } | null;
  if (body?.error?.code !== AE_HEAD_MOVED) return;
  const head = body.error.head;
  throw new AeHeadMovedError(text, typeof head === "string" && head ? head : null);
}

const FULL_SHA = /^[0-9a-f]{40}$/i;

/** A look item's heads: the one its pictures were filed at and the one GitHub has now. */
export function aeLookHeads(item: { merge_pr?: unknown; live_head?: string | null }): {
  filedSha: string | null;
  liveHead: string | null;
} {
  const bound = (item.merge_pr ?? {}) as Record<string, unknown>;
  const filed = bound.filed_sha;
  const live = item.live_head;
  return {
    filedSha: typeof filed === "string" && FULL_SHA.test(filed) ? filed.toLowerCase() : null,
    liveHead: typeof live === "string" && FULL_SHA.test(live) ? live.toLowerCase() : null,
  };
}

/** "New commits since these pictures (28ca5ec to f215275)". */
export function aeLookMovedText(from: string, to: string): string {
  return `New commits since these pictures (${from.slice(0, 7)} to ${to.slice(0, 7)})`;
}

/** What a press refused for a moved head says: the card now shows the new head. */
export function aeLookPressAgainText(head: string | null): string {
  return head
    ? `It moved to ${head.slice(0, 7)} just now; the card shows it now. Press again.`
    : "It moved just now; the card shows it now. Press again.";
}
