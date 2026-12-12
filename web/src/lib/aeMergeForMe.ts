// "Merge for me" on a merge wait (omnigent-ae, 2026-12-11): the owner's one-time yes to merging
// one pull request at the head commit shown. The waiting list gives such a step a `pr` object of
// facts the server read itself; the step's name is the chat's words. The press never merges: the
// chat's ae-merge run still waits for green checks and the recorded review. This module is the
// one home of the button's words and of the POST and DELETE that record and take back the yes.

import { authenticatedFetch } from "@/lib/identity";
import { aeGitModeErrorText } from "@/lib/aeGitMode";

/** The owner's stored yes, as the waiting list reports it. */
export interface AeOwnerYes {
  /** Epoch seconds of the press. */
  at: number;
  head: string;
  coversLook: boolean;
}

/** A merge wait's pull request, read by the server; a fact it has not read yet is null. */
export interface AeMergePr {
  url: string;
  /** `owner/repo`. */
  repo: string;
  number: number;
  title: string | null;
  /** The 40-character head SHA, or null when not read yet. */
  head: string | null;
  state: string | null;
  draft: boolean | null;
  checksPassed: number | null;
  checksTotal: number | null;
  reviewRecorded: boolean | null;
  yes: AeOwnerYes | null;
  lookApproved: boolean | null;
}

export const AE_MERGE_FOR_ME_LABEL = "Merge for me";
export const AE_MERGE_FOR_ME_HELP =
  "One time, for this commit only. It still waits for green checks and the recorded review.";
export const AE_MERGE_FOR_ME_TAKE_BACK = "Take it back";
/** Beside the step's name: the name is the chat's text, the facts line is the server's. */
export const AE_MERGE_FOR_ME_WORDS = "the chat's words";
export const AE_MERGE_FOR_ME_MOVED = "New commit pushed; your yes no longer applies.";
/** Why the button is off while the head is unknown or the pull request cannot take a yes. */
export const AE_MERGE_FOR_ME_NO_HEAD =
  "The commit is not read yet, so there is nothing to say yes to.";
export const AE_MERGE_FOR_ME_NOT_OPEN = "This pull request is not open, so it cannot take a yes.";
export const AE_MERGE_FOR_ME_DRAFT = "This pull request is a draft, so it cannot take a yes.";
/** How long the button stays off after the head moves, so a press never lands on a new commit unseen. */
export const AE_MERGE_FOR_ME_COOL_MS = 4000;

const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
const flag = (v: unknown) => (typeof v === "boolean" ? v : null);

function yesOf(raw: unknown): AeOwnerYes | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { at, head, covers_look } = raw as Record<string, unknown>;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  if (typeof head !== "string" || !SHA.test(head)) return null;
  return { at, head, coversLook: covers_look === true };
}

/** The item's `pr`, or null when it carries none (or a malformed one): then no button shows. */
export function aeMergePr(raw: unknown): AeMergePr | null {
  if (typeof raw !== "object" || raw === null) return null;
  const body = raw as Record<string, unknown>;
  const { url, repo, number, title, head, state } = body;
  if (typeof repo !== "string" || !REPO.test(repo)) return null;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1) return null;
  if (typeof url !== "string" || !url.startsWith("https://github.com/")) return null;
  return {
    url,
    repo,
    number,
    title: typeof title === "string" && title.trim() ? title : null,
    head: typeof head === "string" && SHA.test(head) ? head : null,
    state: typeof state === "string" ? state : null,
    draft: flag(body.draft),
    checksPassed: count(body.checks_passed),
    checksTotal: count(body.checks_total),
    reviewRecorded: flag(body.review_recorded),
    yes: yesOf(body.yes),
    lookApproved: flag(body.look_approved),
  };
}

export const aeShortSha = (sha: string) => sha.slice(0, 7);

/** `owner/repo#123`. */
export const aeMergeRef = (pr: AeMergePr) => `${pr.repo}#${pr.number}`;

export type AeChecksTone = "pass" | "wait" | "unknown";

/** The facts line, left to right; every fact the server has not read says so. */
export function aeMergeFacts(pr: AeMergePr): {
  ref: string;
  commit: string;
  checks: string;
  checksTone: AeChecksTone;
  review: string;
} {
  const known = pr.checksPassed !== null && pr.checksTotal !== null;
  return {
    ref: aeMergeRef(pr),
    commit: pr.head ? aeShortSha(pr.head) : "unknown",
    checks: known ? `checks ${pr.checksPassed} of ${pr.checksTotal}` : "checks unknown",
    checksTone: !known
      ? "unknown"
      : pr.checksTotal! > 0 && pr.checksPassed === pr.checksTotal
        ? "pass"
        : "wait",
    review:
      pr.head === null || pr.reviewRecorded === null
        ? "review unknown"
        : pr.reviewRecorded
          ? "review recorded"
          : "review not recorded",
  };
}

// The head each pull request's yes was last seen at in this tab. The server drops a yes whose
// head moved, so this is how the card can still say a new commit cancelled it.
const seenYes = new Map<string, string>();

/** Note the yes the card shows (or forget it, after Take it back). */
export function aeNoteYes(url: string, head: string | null): void {
  if (head) seenYes.set(url, head);
  else seenYes.delete(url);
}

/** Forget every noted yes (tests). */
export const aeResetSeenYes = () => seenYes.clear();

export type AeMergeForMeState = "idle" | "armed" | "moved";

/** Armed while the yes names the head now; moved when a yes was given for an older head. */
export function aeMergeForMeState(pr: AeMergePr): AeMergeForMeState {
  if (pr.yes && pr.head && pr.yes.head === pr.head) return "armed";
  const said = pr.yes?.head ?? seenYes.get(pr.url) ?? null;
  return said !== null && said !== pr.head ? "moved" : "idle";
}

/** Why the button is off, or null when it can be pressed. */
export function aeMergeForMeBlocked(pr: AeMergePr): string | null {
  if (!pr.head) return AE_MERGE_FOR_ME_NO_HEAD;
  if (pr.state !== null && pr.state !== "open") return AE_MERGE_FOR_ME_NOT_OPEN;
  if (pr.draft === true) return AE_MERGE_FOR_ME_DRAFT;
  return null;
}

/** The green box's two lines once the yes is in. */
export function aeArmedText(pr: AeMergePr, clock: string): { title: string; body: string } {
  const sha = pr.head ? aeShortSha(pr.head) : "";
  const all =
    pr.checksTotal !== null && pr.checksTotal > 0 ? `all ${pr.checksTotal} checks` : "all checks";
  return {
    title: `Your yes is in, ${clock}`,
    body: `This chat merges #${pr.number} at commit ${sha} once ${all} pass. A new push cancels it.`,
  };
}

/** The button's accessible name: what exactly the press says yes to. */
export const aeMergeForMeAria = (pr: AeMergePr) =>
  `${AE_MERGE_FOR_ME_LABEL}: ${aeMergeRef(pr)} at commit ${pr.head ? aeShortSha(pr.head) : "unknown"}`;

const yesPath = (pr: AeMergePr) => {
  const [owner, repo] = pr.repo.split("/");
  return `/v1/ae/prs/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${pr.number}/yes`;
};

const NETWORK = {
  say: "Could not reach the server, so no yes was recorded. Check the connection and try again.",
  take: "Could not reach the server, so the yes was not taken back. Check the connection and try again.",
} as const;

async function send(pr: AeMergePr, what: keyof typeof NETWORK, init: RequestInit) {
  let res: Response;
  try {
    // The browser's own session cookie; both routes refuse a bearer token.
    res = await authenticatedFetch(yesPath(pr), { ...init, credentials: "same-origin" });
  } catch {
    throw new Error(NETWORK[what]);
  }
  if (!res.ok) {
    const text = await aeGitModeErrorText(res, "change");
    throw new Error(
      text.startsWith("Changing the Git mode failed")
        ? `${what === "say" ? AE_MERGE_FOR_ME_LABEL : AE_MERGE_FOR_ME_TAKE_BACK} failed (${res.status}). Reload the page and try again.`
        : text,
    );
  }
}

/** `POST .../yes` for exactly the head the card shows. Throws the server's sentence. */
export async function sayAeMergeYes(
  pr: AeMergePr,
  sha: string,
  sessionId: string,
  coversLook = false,
): Promise<void> {
  await send(pr, "say", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sha, session_id: sessionId, covers_look: coversLook }),
  });
}

/** `DELETE .../yes`: safe to repeat; works while GitHub is down. Throws the server's sentence. */
export async function takeBackAeMergeYes(pr: AeMergePr): Promise<void> {
  await send(pr, "take", { method: "DELETE" });
}
