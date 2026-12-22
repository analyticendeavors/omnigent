// The PR cards' data: one card per pull request the session tracks, read from
// omnigent-ae's `GET /v1/ae/prs/{owner}/{repo}/{n}` and merged through
// `POST .../merge` (packages/ae_omni_policies/src/ae_omni_policies/prs.py). The
// server decides whether Merge is live and why not, so this card and the
// Dashboard's Open PRs card never disagree. omnigent-ae patch P11, 2026-09-24.

import { authenticatedFetch } from "@/lib/identity";

export type AePrCiState = "passing" | "failing" | "pending" | "none" | "unknown";
export type AePrMergeableState =
  | "clean"
  | "unstable"
  | "conflicted"
  | "blocked"
  | "behind"
  | "draft"
  | "checking"
  | "merged"
  | "closed";
export type AePrReviewState =
  "approved" | "changes_requested" | "review_required" | "none" | "unknown";
export type AeMergeMethod = "squash" | "merge";

export interface AePrCard {
  repo: string;
  number: number;
  url: string;
  title: string;
  body?: string;
  additions?: number;
  deletions?: number;
  changed_files?: number;
  state: "open" | "merged" | "closed";
  draft: boolean;
  author: string | null;
  head_ref: string | null;
  base_ref: string | null;
  head_sha: string | null;
  /** GitHub's merge time (ISO), null until merged. */
  merged_at?: string | null;
  update_branch?: { allowed: boolean; reason: string | null };
  ci: { state: AePrCiState; passing: number; failing: number; pending: number; total: number };
  mergeable: { state: AePrMergeableState; detail: string };
  /** Conflicts with its base, drafts included; a server from before sends none. */
  conflict?: boolean;
  review: {
    state: AePrReviewState;
    approvals: number;
    changes_requested: number;
    requested: string[];
  };
  merge: {
    methods: AeMergeMethod[];
    default_method: AeMergeMethod | null;
    /** The method the confirm step preselects and tags, and why (2026-09-28).
     * Optional: a server from before sends neither. */
    recommended_method?: AeMergeMethod | null;
    recommended_reason?: string | null;
    allowed: boolean;
    reason: string | null;
  };
}

export interface AePrComplianceReport {
  body: string;
  verdict: "approved" | "blocked" | "unknown";
  url: string;
  updated_at: string;
  reviewed_sha: string | null;
  revision: "current" | "stale" | "unknown";
}

export async function fetchAePrCompliance(repo: string, number: number) {
  const res = await authenticatedFetch(`/v1/ae/prs/${repo}/${number}/compliance?fresh=true`, {
    method: "GET",
  });
  const body = await readJson(res);
  if (!res.ok) throw new AePrError(res.status, body);
  return body as { report: AePrComplianceReport | null };
}

/** Request a base-branch merge into the displayed head. Acceptance is asynchronous. */
export async function updateAePrBranch(card: AePrCard) {
  const res = await authenticatedFetch(`/v1/ae/prs/${card.repo}/${card.number}/update-branch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sha: card.head_sha }),
  });
  const body = await readJson(res);
  if (!res.ok) throw new AePrError(res.status, body);
  return body as { accepted: true; message: string; head_sha: string };
}

export interface AeMergeResult {
  merged: true;
  repo: string;
  number: number;
  method: AeMergeMethod;
  sha: string | null;
  message: string;
  session: { id: string; status: string | null; offer_review: boolean } | null;
}

/** A non-2xx answer, with omnigent-ae's `{"error": {"code", "message", "card"?}}` read out. */
export class AePrError extends Error {
  readonly status: number;
  readonly code: string;
  readonly card: AePrCard | null;

  constructor(status: number, body: unknown) {
    const error =
      body && typeof body === "object" ? (body as { error?: Record<string, unknown> }).error : null;
    const message =
      typeof error?.message === "string" ? error.message : `Request failed (${status})`;
    super(message);
    this.name = "AePrError";
    this.status = status;
    this.code = typeof error?.code === "string" ? error.code : "http_error";
    this.card = error?.card && typeof error.card === "object" ? (error.card as AePrCard) : null;
  }
}

/** How often an open card re-reads (the server caches GitHub for a minute). */
export const AE_PR_POLL_MS = 30_000;

/** The server has no GitHub token: the cards say so once and stay out of the way. */
export const AE_PR_NOT_CONFIGURED = "github_not_configured";

const PULL =
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)\/?$/;

/** `owner/repo` and the number of a github.com pull request URL, else null. */
export function parseAePrUrl(url: string): { repo: string; number: number } | null {
  const match = PULL.exec(url.trim());
  if (!match || [match[1], match[2]].some((part) => /^\.+$/.test(part))) return null;
  return { repo: `${match[1]}/${match[2]}`.toLowerCase(), number: Number(match[3]) };
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export async function fetchAePrCard(
  repo: string,
  number: number,
  fresh = false,
): Promise<AePrCard> {
  const res = await authenticatedFetch(
    `/v1/ae/prs/${repo}/${number}${fresh ? "?fresh=true" : ""}`,
    { method: "GET" },
  );
  const body = await readJson(res);
  if (!res.ok) throw new AePrError(res.status, body);
  return body as AePrCard;
}

/** Mark the displayed revision ready without merging it. */
export async function markAePrReady(card: AePrCard): Promise<AePrCard> {
  const res = await authenticatedFetch(`/v1/ae/prs/${card.repo}/${card.number}/ready`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sha: card.head_sha }),
  });
  const body = await readJson(res);
  if (!res.ok) throw new AePrError(res.status, body);
  return body as AePrCard;
}

/** Merge pinned to the head SHA the card showed; a refusal carries the fresh card. */
export async function mergeAePr(
  card: Pick<AePrCard, "repo" | "number" | "head_sha">,
  method: AeMergeMethod,
  sessionId?: string,
): Promise<AeMergeResult> {
  const res = await authenticatedFetch(`/v1/ae/prs/${card.repo}/${card.number}/merge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sha: card.head_sha,
      method,
      ...(sessionId ? { session_id: sessionId } : {}),
    }),
  });
  const body = await readJson(res);
  if (!res.ok) throw new AePrError(res.status, body);
  return body as AeMergeResult;
}

/** "6/6 checks", "1 of 6 checks failing", "4/6 passed, 2 running", "No checks". */
export function aeCiText(ci: AePrCard["ci"]): string {
  switch (ci.state) {
    case "passing":
      return `${ci.passing}/${ci.total} checks`;
    case "failing":
      return `${ci.failing} of ${ci.total} checks failing`;
    case "pending":
      return `${ci.passing}/${ci.total} passed, ${ci.pending} running`;
    case "none":
      return "No checks";
    default:
      return "Checks unknown";
  }
}

export const AE_MERGEABLE_TEXT: Record<AePrMergeableState, string> = {
  clean: "No conflicts",
  unstable: "Mergeable",
  conflicted: "Conflicts",
  blocked: "Blocked",
  behind: "Behind base",
  draft: "Draft",
  checking: "Checking conflicts",
  merged: "Merged",
  closed: "Closed",
};

export const AE_REVIEW_TEXT: Record<AePrReviewState, string> = {
  approved: "Approved",
  changes_requested: "Changes requested",
  review_required: "Review requested",
  none: "No review",
  unknown: "Reviews unknown",
};

/**
 * The confirm button: the method and the branch it lands on ("Squash into
 * main"), since the card shows the base nowhere else (2026-10-14).
 */
export function aeMergeLabel(method: AeMergeMethod, base: string | null): string {
  if (base) return `${method === "squash" ? "Squash" : "Merge"} into ${base}`;
  return method === "squash" ? "Squash and merge" : "Create merge commit";
}

/**
 * Whether the card is all clear: Merge is live, nothing conflicts and CI
 * passed (or the repo has none). It then shows one Ready line, no chips.
 */
/** An open pull request that conflicts with its base, drafts included (2026-12-10). */
export function aePrConflicts(card: AePrCard | null | undefined): boolean {
  if (!card || card.state !== "open") return false;
  return card.conflict === true || card.mergeable.state === "conflicted";
}

export function aeReadyToMerge(card: AePrCard): boolean {
  return (
    card.state === "open" &&
    card.merge.allowed &&
    card.mergeable.state === "clean" &&
    (card.ci.state === "passing" || card.ci.state === "none")
  );
}

/** What the Ready line adds after "Ready to merge": the checks, and a review worth naming. */
export function aeReadyDetail(card: AePrCard): string[] {
  const review = card.review.state;
  const named = review === "approved" || review === "review_required";
  return [aeCiText(card.ci), ...(named ? [AE_REVIEW_TEXT[review]] : [])];
}

const PULL_IN_TEXT =
  /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]*(?![0-9])/g;

/** Every distinct github.com pull request URL in `text`, in order. */
export function aePrUrlsIn(text: string): string[] {
  const seen = new Set<string>();
  for (const match of text.matchAll(PULL_IN_TEXT)) {
    if (parseAePrUrl(match[0])) seen.add(match[0]);
  }
  return [...seen];
}
