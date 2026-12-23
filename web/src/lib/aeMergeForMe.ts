// "Merge for me" on a merge wait (omnigent-ae, 2026-12-11): the owner's one-time yes to merging
// one pull request at the head commit shown. The waiting list gives such a step a `pr` object of
// facts the server read itself; the step's name is the chat's words. The press never merges: the
// chat's ae-merge run still waits for green checks and the recorded review. This module is the
// one home of the button's words and of the POST and DELETE that record and take back the yes.

import { authenticatedFetch } from "@/lib/identity";
import { aeGitModeErrorText } from "@/lib/aeGitMode";
import { aeRefusalCopy, aeThrowIfHeadMoved } from "@/lib/aeLookHead";
import { parseAePrUrl } from "@/lib/aePrs";

/** The owner's stored yes, as the waiting list reports it. */
export interface AeOwnerYes {
  /** Epoch seconds of the press. */
  at: number;
  head: string;
  coversLook: boolean;
}

/** A press the server holds while GitHub's hourly limit is spent (2026-12-22): not a yes yet. */
export interface AeKeptPress {
  /** Epoch seconds of the press. */
  at: number;
  head: string;
  /** Epoch seconds GitHub's limit resets. */
  until: number;
}

/** What a press stored: the yes, or with `keptUntil` only a press held until then. */
export type AeSaidYes = AeOwnerYes & { keptUntil?: number };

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
  /** The press held for this head, else null. */
  kept: AeKeptPress | null;
  /** Why the last held press ended without a yes, else null. */
  keptEnded: AeKeptEnded | null;
  lookApproved: boolean | null;
  /** Why GitHub would refuse a merge now (behind its base, conflicts), on a look card's facts. */
  refused: string | null;
}

export type AeKeptEnded = "changed" | "unconfirmed";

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
/** While the head is not read but a yes is known: Take it back still shows. */
export const AE_MERGE_FOR_ME_CHECKING = "Checking the pull request...";
/** A press whose answer never arrived: the yes may be stored, and DELETE is safe to repeat. */
export const AE_MERGE_FOR_ME_UNSURE = "We could not confirm the yes. Take it back to be sure.";
/** A press GitHub did not answer: the server says so before it writes, so no yes is stored. */
export const AE_MERGE_FOR_ME_NO_GITHUB =
  "GitHub did not answer, so your yes was not saved. Press again in a few minutes.";
/** The code of that answer, a 502. */
const AE_GITHUB_UNAVAILABLE = "github_unavailable";
/** The quiet line of a merge that is not ready (2026-12-22): its press, or why there is none. */
export const AE_MERGE_WHEN_GREEN_LABEL = "Merge when green";
export const AE_MERGE_STILL_DRAFT = "still a draft";
/** A quiet look card's link, by whether the card draws pictures. */
export const aeLookEarlyLabel = (open: boolean, pictures: boolean) =>
  open ? "Close" : pictures ? "See the pictures" : "See the card";
/** Why a press held through GitHub's limit came back to the owner without a yes. */
export const AE_KEPT_ENDED_TEXT: Record<AeKeptEnded, string> = {
  changed: "The pull request changed while GitHub was over its limit, so your press was cancelled.",
  unconfirmed: "GitHub did not confirm your kept press, so your yes was not saved. Press again.",
};
/** A press waits this long for the server before its outcome counts as unknown. */
export const AE_MERGE_FOR_ME_TIMEOUT_MS = 20_000;
/** The Git mode menu's list of yeses this chat can take back, whatever its waiting list shows. */
export const AE_MERGE_FOR_ME_YESES_TITLE = "Your Merge for me yeses";
/** How many of the chat's tracked pull requests the menu asks about, most recently seen first. */
export const AE_MERGE_FOR_ME_YESES_CAP = 10;
export const aeMergeYesLine = (ref: string, head: string | null) =>
  `Your yes: ${ref}${head ? ` at ${aeShortSha(head)}` : ""}`;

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

function keptOf(raw: unknown): AeKeptPress | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { at, head, until } = raw as Record<string, unknown>;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  if (typeof until !== "number" || !Number.isFinite(until)) return null;
  if (typeof head !== "string" || !SHA.test(head)) return null;
  return { at, head, until };
}

/** The server's reason for a held press that ended, else null. */
export const aeKeptEnded = (raw: unknown): AeKeptEnded | null =>
  raw === "changed" || raw === "unconfirmed" ? raw : null;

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
    kept: keptOf(body.kept),
    keptEnded: aeKeptEnded(body.kept_ended),
    lookApproved: flag(body.look_approved),
    refused: typeof body.refused === "string" && body.refused ? body.refused : null,
  };
}

export const aeShortSha = (sha: string) => sha.slice(0, 7);

/** `owner/repo#123`. */
export const aeMergeRef = (pr: AeYesTarget) => `${pr.repo}#${pr.number}`;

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
// Presses whose answer was lost: a yes may be stored, so Take it back stays offered.
const unsureYes = new Set<string>();

/** Note the yes the card shows (or forget it, after Take it back). */
export function aeNoteYes(url: string, head: string | null): void {
  unsureYes.delete(url);
  if (head) seenYes.set(url, head);
  else seenYes.delete(url);
}

/** Note a press whose outcome is unknown. */
export const aeNoteUnsureYes = (url: string) => void unsureYes.add(url);

/** True when Take it back has something to take: a stored, seen or possible yes. */
export const aeMayHaveYes = (pr: AeMergePr, local: AeOwnerYes | null = null) =>
  !!(pr.yes ?? local) || seenYes.has(pr.url) || unsureYes.has(pr.url);

/** Forget every noted yes (tests). */
export const aeResetSeenYes = () => {
  seenYes.clear();
  unsureYes.clear();
};

export type AeMergeForMeState = "idle" | "armed" | "moved" | "checking";

/**
 * Armed while the yes names the head now; moved only when the head is read and differs from a
 * yes given before; checking while a yes is known and the head is not read. `local` is the yes
 * this tab's press stored, until the waiting list reports it.
 */
export function aeMergeForMeState(
  pr: AeMergePr,
  local: AeOwnerYes | null = null,
): AeMergeForMeState {
  const yes = pr.yes ?? local;
  const said = yes?.head ?? seenYes.get(pr.url) ?? null;
  if (pr.head === null) return said !== null ? "checking" : "idle";
  if (yes && yes.head === pr.head) return "armed";
  return said !== null && said !== pr.head ? "moved" : "idle";
}

/** Why the button is off, or null when it can be pressed. */
export function aeMergeForMeBlocked(pr: AeMergePr): string | null {
  if (!pr.head) return AE_MERGE_FOR_ME_NO_HEAD;
  if (pr.state !== null && pr.state !== "open") return AE_MERGE_FOR_ME_NOT_OPEN;
  if (pr.draft === true) return AE_MERGE_FOR_ME_DRAFT;
  return null;
}

/** The item's `pr` fields for what a press just stored, as the server lists them. */
export const aeSaidFacts = (said: AeSaidYes) =>
  said.keptUntil === undefined
    ? { yes: { at: said.at, head: said.head, covers_look: said.coversLook }, kept: null }
    : { yes: null, kept: { at: said.at, head: said.head, until: said.keptUntil } };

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

/** The dock's bar when held presses are all it has: "1 merge press kept". */
export const aeKeptCountText = (presses: number) =>
  `${presses} merge ${presses === 1 ? "press" : "presses"} kept`;

/** The green box's two lines for a press held through GitHub's limit. */
export function aeKeptText(
  kept: AeKeptPress,
  clock: (epochS: number) => string,
  nowMs: number,
  green = true,
): { title: string; body: string } {
  const wait =
    kept.until * 1000 > nowMs
      ? `GitHub is over its limit until ${clock(kept.until)}. Then it merges`
      : "Checking with GitHub now. It merges";
  return {
    title: `Your press is kept, ${clock(kept.at)}`,
    body: `${wait}${green ? "" : " once its checks pass"}, if commit ${aeShortSha(kept.head)} has not changed.`,
  };
}

/**
 * The timeline's row for a merge that waits only on its checks: "#625 merges on its own", then
 * "checks 1 of 4 · your yes 10:14 AM" (`clock` is the yes's time, null when none is read).
 */
export function aeMergingText(
  pr: AeMergePr,
  clock: string | null,
): { title: string; detail: string } {
  const parts = [aeMergeFacts(pr).checks, ...(clock ? [`your yes ${clock}`] : [])];
  return { title: `#${pr.number} merges on its own`, detail: parts.join(" · ") };
}

/**
 * The quiet line's words: "acme/site#3325" cut to "site#3325", and "checks 6 of 8, review
 * recorded", or once every check passed, why GitHub still would not merge it.
 */
export function aeGettingReadyText(pr: AeMergePr): { name: string; detail: string } {
  const { checks, checksTone, review } = aeMergeFacts(pr);
  const why = checksTone === "pass" ? pr.refused : null;
  return { name: `${pr.repo.split("/")[1]}#${pr.number}`, detail: why ?? `${checks}, ${review}` };
}

/** The dock's bar in a chat with no plan: "1 merge getting ready". */
export const aeGettingReadyCountText = (merges: number) =>
  `${merges} ${merges === 1 ? "merge" : "merges"} getting ready`;

/** The machine finish's right side while merges wait only on checks: "when 4 checks pass". */
export function aeMergingWhen(
  prs: readonly (Pick<AeMergePr, "checksTotal"> & Partial<Pick<AeMergePr, "kept">>)[],
): string {
  if (prs.some((pr) => pr.kept)) return "when GitHub answers again";
  const total = prs.length === 1 ? prs[0].checksTotal : null;
  if (!total) return "when checks pass";
  return `when ${total} ${total === 1 ? "check passes" : "checks pass"}`;
}

/** The button's accessible name: what exactly the press says yes to. */
export const aeMergeForMeAria = (pr: AeMergePr, label = AE_MERGE_FOR_ME_LABEL) =>
  `${label}: ${aeMergeRef(pr)} at commit ${pr.head ? aeShortSha(pr.head) : "unknown"}`;

/** The pull request a yes is about: `owner/repo` and its number. */
export type AeYesTarget = Pick<AeMergePr, "repo" | "number">;

const yesPath = (pr: AeYesTarget) => {
  const [owner, repo] = pr.repo.split("/");
  return `/v1/ae/prs/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${pr.number}/yes`;
};

/** A failed call; `unsure` when the answer was lost, so a yes may have been stored. */
export class AeMergeYesError extends Error {
  readonly unsure: boolean;
  constructor(message: string, unsure = false) {
    super(message);
    this.unsure = unsure;
  }
}

const TAKE_NETWORK =
  "Could not reach the server, so the yes was not taken back. Check the connection and try again.";

async function send(
  pr: AeYesTarget,
  what: "say" | "take",
  init: RequestInit,
  timeoutMs?: number,
): Promise<unknown> {
  const lost = () =>
    what === "say"
      ? new AeMergeYesError(AE_MERGE_FOR_ME_UNSURE, true)
      : new AeMergeYesError(TAKE_NETWORK);
  const abort = timeoutMs ? new AbortController() : null;
  const timer = abort ? setTimeout(() => abort.abort(), timeoutMs) : null;
  let res: Response;
  let said: unknown = null;
  try {
    // The browser's own session cookie; both routes refuse a bearer token.
    res = await authenticatedFetch(yesPath(pr), {
      ...init,
      credentials: "same-origin",
      ...(abort ? { signal: abort.signal } : {}),
    });
    // Read before the time runs out: an answer cut short is as unknown as none at all.
    if (what === "say" && (res.ok || res.status >= 500))
      said = await res.json().catch((error: unknown) => {
        if (abort?.signal.aborted || res.ok) throw error;
        return null;
      });
  } catch {
    throw lost();
  } finally {
    if (timer) clearTimeout(timer);
  }
  // A refusal (4xx), or a GitHub read that failed before the write, says nothing was stored; any
  // other 5xx may come after the store wrote.
  if (!res.ok && what === "say" && res.status >= 500) {
    const body = said as { error?: { code?: unknown } } | null;
    if (res.status === 502 && body?.error?.code === AE_GITHUB_UNAVAILABLE)
      throw new AeMergeYesError(AE_MERGE_FOR_ME_NO_GITHUB);
    throw lost();
  }
  if (!res.ok) {
    const copy = aeRefusalCopy(res);
    const text = await aeGitModeErrorText(res, "change");
    await aeThrowIfHeadMoved(copy, text);
    throw new AeMergeYesError(
      text.startsWith("Changing the Git mode failed")
        ? `${what === "say" ? AE_MERGE_FOR_ME_LABEL : AE_MERGE_FOR_ME_TAKE_BACK} failed (${res.status}). Reload the page and try again.`
        : text,
    );
  }
  return said;
}

/**
 * `POST .../yes` for exactly the head the card shows; resolves to the yes the server stored, or
 * to the press it holds (`keptUntil`) while GitHub's hourly limit is spent.
 * Throws the server's sentence, or an unsure error when the answer was lost.
 */
export async function sayAeMergeYes(
  pr: AeYesTarget,
  sha: string,
  sessionId: string,
  coversLook = false,
): Promise<AeSaidYes> {
  const body = await send(
    pr,
    "say",
    {
      method: "POST",
      // This page can show a press that is only held (`keptUntil`).
      headers: { "Content-Type": "application/json", "X-AE-Keep-Press": "1" },
      body: JSON.stringify({ sha, session_id: sessionId, covers_look: coversLook }),
    },
    AE_MERGE_FOR_ME_TIMEOUT_MS,
  );
  const row = (body ?? {}) as Record<string, unknown>;
  const said = yesOf({ at: row.at, head: row.sha, covers_look: row.covers_look });
  if (!said) throw new AeMergeYesError(AE_MERGE_FOR_ME_UNSURE, true);
  if (row.kept !== true) return said;
  const until = typeof row.until === "number" && Number.isFinite(row.until) ? row.until : said.at;
  return { ...said, keptUntil: until };
}

/** `DELETE .../yes`: safe to repeat; works while GitHub is down. Throws the server's sentence. */
export async function takeBackAeMergeYes(pr: AeYesTarget): Promise<void> {
  await send(pr, "take", { method: "DELETE" });
}

/** A yes the gate's read reports for one of the chat's pull requests. */
export interface AeChatYes extends AeYesTarget {
  url: string;
  /** The head the yes names (GitHub's head now, since the read checks they match). */
  head: string | null;
}

/** `GET /v1/ae/git-mode?pr=`: the yes on one pull request, or null when it has none. */
async function readYes(url: string): Promise<AeChatYes | null> {
  const ref = parseAePrUrl(url);
  if (!ref) return null;
  const res = await authenticatedFetch(`/v1/ae/git-mode?${new URLSearchParams({ pr: url })}`, {
    credentials: "same-origin",
  });
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (body?.owner_yes !== true) return null;
  const head = typeof body.head === "string" && SHA.test(body.head) ? body.head : null;
  return { url, repo: ref.repo, number: ref.number, head };
}

/**
 * The yeses on the chat's tracked pull requests (the first AE_MERGE_FOR_ME_YESES_CAP, which the
 * server lists most recently seen first), read from the store, so an agent that removes its
 * merge-wait step cannot hide one. A pull request that cannot be read is left out.
 */
export async function fetchAeChatYeses(urls: readonly string[]): Promise<AeChatYes[]> {
  const unique = [...new Set(urls.filter((url) => parseAePrUrl(url) !== null))];
  const read = await Promise.all(
    unique.slice(0, AE_MERGE_FOR_ME_YESES_CAP).map((url) => readYes(url).catch(() => null)),
  );
  return read.filter((yes): yes is AeChatYes => yes !== null);
}
