// A look card's Approve (omnigent-ae, 2026-12-11). The server binds the card to one pull request
// head when it files it ({repo, number, sha, title}, read from GitHub, never the chat's text);
// Approve records the owner's look for exactly that head and never merges.

import { authenticatedFetch } from "@/lib/identity";
import { aeGitModeErrorText } from "@/lib/aeGitMode";
import { aeRefusalCopy, aeThrowIfHeadMoved } from "@/lib/aeLookHead";
import type { AeOwnerYes } from "@/lib/aeMergeForMe";
import type { AePrCard } from "@/lib/aePrs";
import { AeActRefused } from "@/lib/aeServerQueue";

export interface AeLookBinding {
  repo: string;
  number: number;
  sha: string;
  title: string | null;
}

/** The card's bound pull request, or null when the card carries none (or a malformed one). */
export function aeLookBinding(raw: unknown): AeLookBinding | null {
  if (typeof raw !== "object" || raw === null) return null;
  const body = raw as Record<string, unknown>;
  const { repo, number, sha, title } = body;
  if (typeof repo !== "string" || !/^[^/\s]+\/[^/\s]+$/.test(repo)) return null;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1) return null;
  if (typeof sha !== "string" || !/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  return { repo, number, sha, title: typeof title === "string" && title.trim() ? title : null };
}

/** `owner/repo#123`. */
export const aeLookRef = (b: AeLookBinding) => `${b.repo}#${b.number}`;

/** The head as GitHub shows it short. */
export const aeLookShortSha = (b: AeLookBinding) => b.sha.slice(0, 7);

/** `POST /v1/ae/cards/{id}/approve-look` with the browser's cookie and the head the card showed,
 *  so a card the server moved since approves nothing unseen. Throws the server's sentence. */
export async function approveAeLook(cardId: string, sha: string): Promise<void> {
  let res: Response;
  try {
    res = await authenticatedFetch(`/v1/ae/cards/${encodeURIComponent(cardId)}/approve-look`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sha }),
    });
  } catch {
    throw new Error("Could not reach the server, so nothing was approved. Try again.");
  }
  if (!res.ok) {
    const copy = aeRefusalCopy(res);
    const text = await aeGitModeErrorText(res, "change");
    const answer = (await copy
      ?.clone()
      .json()
      .catch(() => null)) as {
      error?: { settled?: unknown };
    } | null;
    await aeThrowIfHeadMoved(copy, text);
    if (answer?.error?.settled === true)
      throw new AeActRefused(
        text.includes("already answered or closed") ? AE_LOOK_SETTLED_TEXT : text,
        res.status,
        true,
      );
    throw new Error(
      text.startsWith("Changing the Git mode failed")
        ? `Approve failed (${res.status}). Reload the page and try again.`
        : text,
    );
  }
}

/** A press on a card that another tab, the phone or the chat already settled. */
export const AE_LOOK_SETTLED_TEXT =
  "This card was already answered or closed, so nothing was sent and it leaves your list.";

/** On a card still open while the look is already recorded: a press closes it. */
export const AE_LOOK_APPROVED_TITLE = "Your approval is recorded. Press to close this card.";

/**
 * Why the server would refuse a yes on this pull request, or null when it can take one (or is
 * not read). `approved` is what the button beside it reads.
 */
export function aeLookBlocked(
  card: Partial<Pick<AePrCard, "state" | "draft">> | undefined,
  approved = false,
): string | null {
  if (card?.state === "merged")
    return `This pull request is already merged, so it needs no yes. Press ${approved ? "Approved" : AE_LOOK_APPROVE_ONLY} to close this card.`;
  if (card?.state === "closed")
    return "This pull request is closed, so it cannot take your yes. Reopen it on GitHub, then press again.";
  if (card?.draft === true)
    return "This pull request is still a draft, so it cannot take your yes. Mark it ready, then press again.";
  return null;
}

/** The two-button form's words (the look card on a pull request that merges on Ask me to merge). */
export const AE_LOOK_MERGE_LABEL = "Looks good, merge for me";
export const AE_LOOK_APPROVE_ONLY = "Approve only";
export const AE_LOOK_MERGE_HELP =
  "One time, for this commit only. It still waits for green checks and the recorded review.";

/**
 * The green box once a yes is in: `clock` is null for a yes read on load, and `look` says
 * whether the look is approved too (a plain Merge for me yes from the merge-wait row is not).
 */
export function aeLookArmedText(
  b: AeLookBinding,
  clock: string | null,
  look: boolean,
): { title: string; body: string } {
  if (!look)
    return {
      title: "Your yes is in; the look is not approved yet.",
      body: `Commit ${aeLookShortSha(b)} still needs your look before it merges.`,
    };
  return {
    title: clock ? `Your look and your yes, given ${clock}` : "Your look and your yes are in",
    body: `Commit ${aeLookShortSha(b)} merges once all checks pass and the review is recorded.`,
  };
}

/** The yes route takes only a full head; a card bound to a shorter one offers Approve only. */
export const aeLookFullSha = (b: AeLookBinding) => /^[0-9a-f]{40}$/i.test(b.sha);

/** GitHub's head and the card's bound head name the same commit (case aside). */
export const aeLookSameHead = (b: AeLookBinding, head: string | null) =>
  head !== null && head.toLowerCase() === b.sha.toLowerCase();

/** What the gate's read says about the card's pull request, as far as the card needs it. */
export interface AeLookGate {
  /** The pull request merges on Ask me to merge because of a chat's mode (not a read failure). */
  askMode: boolean;
  /** A yes is stored and valid for GitHub's head now. */
  ownerYes: boolean;
  /** A look approval is stored for GitHub's head now. */
  lookApproved: boolean;
  head: string | null;
}

/** The gate read's answer for the card, or null when it is not one. */
export function aeLookGate(raw: unknown): AeLookGate | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { mode, ask_reason, owner_yes, look_approved, head } = raw as Record<string, unknown>;
  if (typeof mode !== "string") return null;
  return {
    askMode: mode === "ask" && ask_reason === "mode",
    ownerYes: owner_yes === true,
    lookApproved: look_approved === true,
    head: typeof head === "string" && /^[0-9a-f]{40}$/i.test(head) ? head : null,
  };
}

export const aeLookPrUrl = (b: AeLookBinding) => `https://github.com/${b.repo}/pull/${b.number}`;

/** The merging row's facts for a card whose yes just went in, until the server's own are read. */
export const aeLookPrFacts = (b: AeLookBinding, yes: AeOwnerYes) => ({
  url: aeLookPrUrl(b),
  repo: b.repo,
  number: b.number,
  title: b.title,
  head: b.sha.toLowerCase(),
  state: "open",
  draft: false,
  yes: { at: yes.at, head: yes.head, covers_look: yes.coversLook },
  look_approved: true,
});

/** Why the card asks for the owner's own Merge: a file the merge gate always sends to them. */
export const aeLookOwnPressText = (file: string) =>
  `This one needs your own Merge: it changes ${file}, which a chat may never merge.`;
/** A yes is in, the checks are done and the chat sits idle: the merge gate stopped. */
export const AE_LOOK_STALLED_TEXT =
  "Your yes is in, but the merge stopped. The chat's last message says why. You can merge it yourself here.";
export const AE_LOOK_OWN_MERGE_MOVED =
  "New commits arrived since this card was filed, so look again before you merge.";

/** `GET /v1/ae/git-mode?pr=` for the card's pull request. Throws when it cannot be read. */
export async function fetchAeLookGate(b: AeLookBinding): Promise<AeLookGate> {
  const res = await authenticatedFetch(
    `/v1/ae/git-mode?${new URLSearchParams({ pr: aeLookPrUrl(b) })}`,
    { credentials: "same-origin" },
  );
  if (!res.ok) throw new Error(`The gate read failed (${res.status}).`);
  const gate = aeLookGate(await res.json().catch(() => null));
  if (!gate) throw new Error("The gate read gave no answer.");
  return gate;
}
