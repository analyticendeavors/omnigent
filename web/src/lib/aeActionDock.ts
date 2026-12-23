// The action dock's model: what waits on the user in this chat, most urgent
// first. Pure, so ordering, badges, hiding and the deploy lifecycle are
// unit-tested (aeActionDock.test.ts). omnigent-ae, 2026-10-20.

import type { AeLimitWindow } from "@/components/AePlanLimits";
import { aeCompactTokens } from "@/lib/aeCompactSuggestion";
import { type AeAccountChoice, type AeLimitGate, aeLimitGateShort } from "@/lib/aeLimitGate";
import type { AePrDeploy } from "@/lib/aePrDeploy";
import { type AePrReceipt, aePrReceipt } from "@/lib/aePrReceipt";
import { type AePrCard, aeCiText, aePrConflicts, aeReadyToMerge, parseAePrUrl } from "@/lib/aePrs";
import { aeSplitReading } from "@/lib/aeReadFirst";

export type AeDockKind =
  "question" | "childPrompt" | "limit" | "context" | "merge" | "draft" | "waiting" | "deploy";

/**
 * Urgency: a question blocks the agent, and so does a prompt from a session this chat
 * started (listed right after it), a usage limit is about to, a long context
 * costs on every reply, a merge
 * waits on a click, a draft on a click before review, an open pull request
 * that is not ready on checks or a person, a deploy only on time.
 */
export const AE_DOCK_KINDS: readonly AeDockKind[] = [
  "question",
  "childPrompt",
  "limit",
  "context",
  "merge",
  "draft",
  "waiting",
  "deploy",
];

/** An accepted Update branch counts as running this long while the head stays put. */
export const AE_BRANCH_UPDATE_MS = 60_000;

/** The `["ae-pr-branch-update", repo, number]` cache entry the card and the dock share. */
export type AeBranchUpdate = { sha: string; started: number } | null | undefined;

/**
 * True while an accepted update has not yet moved the head. The card clears the
 * entry when it sees the new head; with no card mounted, it can outlive the update.
 */
export function aeBranchUpdatePending(
  entry: AeBranchUpdate,
  headSha: string | null,
  now: number,
): boolean {
  return Boolean(entry) && entry!.sha === headSha && now - entry!.started < AE_BRANCH_UPDATE_MS;
}

/** A deploy item that went live stays this long, then clears. */
export const AE_DOCK_LIVE_MS = 60_000;

interface ItemBase {
  /** Unique across the dock. */
  key: string;
  /** Identifies the item for dismissal; a question's is its card's `data-ae-question`. */
  anchor: string;
  /** Age within its kind: lower is older. */
  order: number;
}

export interface AeDockQuestion extends ItemBase {
  kind: "question";
  text: string;
}

/**
 * A prompt a session this chat started is waiting on (omnigent-ae, 2026-10-27). The tray
 * renders its real card from the chat store by `anchor` (the elicitation id) and resolves
 * it in the child.
 */
export interface AeDockChildPrompt extends ItemBase {
  kind: "childPrompt";
  childId: string;
  childTitle: string;
  /** The question, the command or the prompt's first line. */
  text: string;
}

export interface AeDockMerge extends ItemBase {
  kind: "merge";
  url: string;
  repo: string;
  number: number;
  card: AePrCard;
}

/** An open draft pull request, waiting to be marked ready for review. */
export interface AeDockDraft extends ItemBase {
  kind: "draft";
  url: string;
  repo: string;
  number: number;
  card: AePrCard;
  /** Its chat is at work, so marking it ready is the chat's, not the user's. */
  working: boolean;
}

/** An open pull request that is neither a draft nor ready: checks, conflicts, review, behind. */
export interface AeDockWaiting extends ItemBase {
  kind: "waiting";
  url: string;
  repo: string;
  number: number;
  card: AePrCard;
  /** The thread receipt's word and tone, so the dock and the receipt agree. */
  receipt: AePrReceipt;
}

export interface AeDockDeploy extends ItemBase {
  kind: "deploy";
  url: string;
  repo: string;
  number: number;
  deploy: AePrDeploy;
  /** When this page saw it turn live; null while waiting. */
  liveAt: number | null;
}

/** The account's 5-hour or weekly window at or past the gate (aeLimitGate.ts). */
export interface AeDockLimit extends ItemBase {
  kind: "limit";
  gate: AeLimitGate;
  /** Every window on the chat's login, for the icon's hover card. */
  windows?: readonly AeLimitWindow[];
  /** The chat can move to another login in place: a Claude session with another login to go to. */
  canSwitchAccount: boolean;
  /** The logins it can move to. */
  accountChoices: AeAccountChoice[];
  /** A copy on another login is possible too: the same, and a fork is allowed. */
  canCopyAccount: boolean;
}

/** The chat's context passed the "Suggest compacting at" size (aeCompactSuggestion.ts). */
export interface AeDockContext extends ItemBase {
  kind: "context";
  sessionId: string;
  tokens: number;
}

export type AeDockItem =
  | AeDockQuestion
  | AeDockChildPrompt
  | AeDockLimit
  | AeDockContext
  | AeDockMerge
  | AeDockDraft
  | AeDockWaiting
  | AeDockDeploy;

/** "owner/repo#123", a pull request item's anchor. */
export function aeDockPrAnchor(repo: string, number: number): string {
  return `${repo.toLowerCase()}#${number}`;
}

export interface AeDockQuestionSource {
  id: string;
  message?: string | null;
  askUserQuestion?: Record<string, unknown> | null;
  codexCommand?: { command: string } | null;
}

/** The line for a pending question that carries no words of its own. */
export const AE_DOCK_NO_QUESTION_TEXT = "A question is waiting";

/** One line for a pending question: the first AskUserQuestion, the command, or the prompt. */
export function aeDockQuestionText(source: AeDockQuestionSource): string {
  const questions = source.askUserQuestion?.questions;
  if (Array.isArray(questions)) {
    const first = questions[0] as { question?: unknown } | undefined;
    if (typeof first?.question === "string" && first.question.trim()) {
      return aeSplitReading(first.question.trim()).question;
    }
  }
  if (source.codexCommand?.command) return `Run ${source.codexCommand.command}?`;
  const message = (source.message ?? "").trim().split("\n")[0];
  return message || AE_DOCK_NO_QUESTION_TEXT;
}

export function aeDockQuestions(sources: readonly AeDockQuestionSource[]): AeDockQuestion[] {
  return sources.map((source, order) => ({
    kind: "question",
    key: `question:${source.id}`,
    anchor: source.id,
    order,
    text: aeDockQuestionText(source),
  }));
}

export interface AeDockChildPromptSource extends AeDockQuestionSource {
  /** The child session that owns the prompt; the verdict is posted to it. */
  childId: string;
  childTitle: string;
}

export function aeDockChildPrompts(
  sources: readonly AeDockChildPromptSource[],
): AeDockChildPrompt[] {
  return sources.map((source, order) => ({
    kind: "childPrompt",
    key: `childPrompt:${source.id}`,
    anchor: source.id,
    order,
    childId: source.childId,
    childTitle: source.childTitle,
    text: aeDockQuestionText(source),
  }));
}

/** "Halcyon Orbital: Keep the measure?", the bar's line for a child's prompt. */
export function aeDockChildPromptText(item: AeDockChildPrompt): string {
  return item.childTitle ? `${item.childTitle}: ${item.text}` : item.text;
}

export interface AeDockPr {
  url: string;
  repo: string;
  number: number;
  card?: AePrCard;
}

/**
 * The dock's pull requests: every github.com one the session tracks, by repo and
 * number (the list's own order moves as they are touched). Never read from the
 * transcript: the page holds only its newest items, so an older link would drop out.
 */
export function aeDockTrackedPrs(
  tracked: readonly { url: string }[] | undefined,
): { url: string; repo: string; number: number }[] {
  const byAnchor = new Map<string, { url: string; repo: string; number: number }>();
  for (const { url } of tracked ?? []) {
    const parsed = parseAePrUrl(url);
    if (!parsed) continue;
    const anchor = aeDockPrAnchor(parsed.repo, parsed.number);
    if (!byAnchor.has(anchor)) byAnchor.set(anchor, { url, ...parsed });
  }
  return [...byAnchor.values()].sort((a, b) => a.repo.localeCompare(b.repo) || a.number - b.number);
}

/** Whether to ask about a merged pull request's deploy: merged within `keepMs`, or at no known time. */
export function aeDockDeployRecent(pr: AeDockPr, now: number, keepMs: number): boolean {
  if (pr.card?.state !== "merged") return false;
  const mergedAt = Date.parse(pr.card.merged_at ?? "");
  return !Number.isFinite(mergedAt) || now - mergedAt < keepMs;
}

/** The tracked pull requests that are ready to merge, lowest number first. */
export function aeDockMerges(prs: readonly AeDockPr[]): AeDockMerge[] {
  const items: AeDockMerge[] = [];
  prs.forEach((pr, order) => {
    if (!pr.card || pr.card.draft || !aeReadyToMerge(pr.card)) return;
    const anchor = aeDockPrAnchor(pr.repo, pr.number);
    items.push({ kind: "merge", key: `merge:${anchor}`, anchor, order, ...pr, card: pr.card });
  });
  return items;
}

/**
 * The tracked open draft pull requests, lowest number first. While the chat works (`working`),
 * marking one ready is its own next step, so a draft is not listed; one with conflicts is, for
 * its Fix conflicts.
 */
export function aeDockDrafts(prs: readonly AeDockPr[], working = false): AeDockDraft[] {
  const items: AeDockDraft[] = [];
  prs.forEach((pr, order) => {
    if (pr.card?.state !== "open" || !pr.card.draft) return;
    if (working && !aePrConflicts(pr.card)) return;
    const anchor = aeDockPrAnchor(pr.repo, pr.number);
    const key = `draft:${anchor}`;
    items.push({ kind: "draft", key, anchor, order, ...pr, card: pr.card, working });
  });
  return items;
}

/** The tracked other open pull requests (not drafts, not ready), lowest number first. */
export function aeDockWaiting(prs: readonly AeDockPr[]): AeDockWaiting[] {
  const items: AeDockWaiting[] = [];
  prs.forEach((pr, order) => {
    if (pr.card?.state !== "open" || pr.card.draft || aeReadyToMerge(pr.card)) return;
    const anchor = aeDockPrAnchor(pr.repo, pr.number);
    const receipt = aePrReceipt(pr.card);
    items.push({
      kind: "waiting",
      key: `waiting:${anchor}`,
      anchor,
      order,
      ...pr,
      card: pr.card,
      receipt,
    });
  });
  return items;
}

/**
 * What this page saw of each deploy: `waiting` once seen waiting, then the
 * time it turned live. A pull request first seen live went live before the
 * page looked, so it gets no item.
 */
export type AeDeployTrack = Record<string, { liveAt: number | null }>;

export function aeDeployTrack(
  previous: AeDeployTrack,
  deploys: ReadonlyMap<string, AePrDeploy>,
  now: number,
): AeDeployTrack {
  let next: AeDeployTrack | null = null;
  for (const [anchor, deploy] of deploys) {
    const seen = previous[anchor];
    if (deploy.state === "waiting" && !seen) {
      next ??= { ...previous };
      next[anchor] = { liveAt: null };
    } else if (deploy.state === "live" && seen && seen.liveAt === null) {
      next ??= { ...previous };
      next[anchor] = { liveAt: now };
    }
  }
  return next ?? previous;
}

/** Merged release-repo pull requests waiting for a deploy, or live under a minute. */
export function aeDockDeploys(
  prs: readonly AeDockPr[],
  deploys: ReadonlyMap<string, AePrDeploy>,
  track: AeDeployTrack,
  dismissed: ReadonlySet<string>,
  now: number,
): AeDockDeploy[] {
  const items: AeDockDeploy[] = [];
  prs.forEach((pr, order) => {
    if (pr.card?.state !== "merged") return;
    const anchor = aeDockPrAnchor(pr.repo, pr.number);
    const deploy = deploys.get(anchor);
    const seen = track[anchor];
    if (!deploy || !seen || dismissed.has(anchor)) return;
    if (deploy.state === "unknown") return;
    if (deploy.state === "live" && (seen.liveAt === null || now - seen.liveAt >= AE_DOCK_LIVE_MS)) {
      return;
    }
    items.push({
      kind: "deploy",
      key: `deploy:${anchor}`,
      anchor,
      order,
      url: pr.url,
      repo: pr.repo,
      number: pr.number,
      deploy,
      liveAt: deploy.state === "live" ? seen.liveAt : null,
    });
  });
  return items;
}

/**
 * Most urgent first, oldest first within a kind, minus questions whose card is
 * on screen (it floats just above the dock). Every other item stays, wherever
 * the feed is scrolled.
 */
export function aeDockArrange(
  items: readonly AeDockItem[],
  questionsOnScreen: ReadonlySet<string>,
): AeDockItem[] {
  const rank = (item: AeDockItem) => AE_DOCK_KINDS.indexOf(item.kind);
  return items
    .filter((item) => item.kind !== "question" || !questionsOnScreen.has(item.anchor))
    .sort((a, b) => rank(a) - rank(b) || a.order - b.order);
}

export interface AeDockBadge {
  kind: AeDockKind;
  count: number;
  label: string;
}

export interface AeDockSummary {
  lead: AeDockItem;
  /** Other items of the lead's kind ("+1 more"). */
  more: number;
  /** One badge per other kind present, in urgency order. */
  badges: AeDockBadge[];
  total: number;
}

export function aeDockSummary(
  items: readonly AeDockItem[],
  clock: (iso: string) => string = aeClock,
): AeDockSummary | null {
  const lead = items[0];
  if (!lead) return null;
  const badges: AeDockBadge[] = [];
  for (const kind of AE_DOCK_KINDS) {
    if (kind === lead.kind) continue;
    const ofKind = items.filter((item) => item.kind === kind);
    if (ofKind.length) {
      badges.push({ kind, count: ofKind.length, label: aeDockBadgeLabel(ofKind, clock) });
    }
  }
  const more = items.filter((item) => item.kind === lead.kind).length - 1;
  return { lead, more, badges, total: items.length };
}

/**
 * "Question waiting", "2 questions", "#180 ready", "#181 draft", "#228 checks 11/12",
 * "2 not ready", "#179 deploy 10:50 PM", "2 deploying".
 */
export function aeDockBadgeLabel(
  items: readonly AeDockItem[],
  clock: (iso: string) => string = aeClock,
): string {
  const first = items[0]!;
  const many = items.length > 1;
  switch (first.kind) {
    case "question":
      return many ? `${items.length} questions` : "Question waiting";
    case "childPrompt":
      return many ? `${items.length} child prompts` : "Child prompt";
    case "limit":
      return aeLimitGateShort(first.gate);
    case "context":
      return `${aeCompactTokens(first.tokens)} tokens`;
    case "merge":
      return many ? `${items.length} to merge` : `#${first.number} ready`;
    case "draft":
      return many ? `${items.length} drafts` : `#${first.number} draft`;
    case "waiting":
      return many ? `${items.length} not ready` : `#${first.number} ${aeWaitingText(first)}`;
    case "deploy": {
      if (many) {
        const live = items.every((item) => item.kind === "deploy" && item.deploy.state === "live");
        return `${items.length} ${live ? "live" : "deploying"}`;
      }
      if (first.deploy.state === "live") return `#${first.number} live`;
      if (first.deploy.hold_until)
        return `#${first.number} deploy ${clock(first.deploy.hold_until)}`;
      return `#${first.number} deploying`;
    }
  }
}

/** "just now", "4m ago", "2h ago", "3d ago". */
export function aeAgo(fromIso: string | null, now: number): string | null {
  if (!fromIso) return null;
  const then = Date.parse(fromIso);
  if (Number.isNaN(then)) return null;
  const minutes = Math.max(0, Math.floor((now - then) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

/** "10:50 PM" in the viewer's clock. */
export function aeClock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** "you" for "you@example.com", as the Admin Center shows it. */
export function aeHolderName(setBy: string): string {
  const at = setBy.indexOf("@");
  return at > 0 ? setBy.slice(0, at) : setBy;
}

/**
 * What a deploy line says after the number: "merged 4m ago · deploy waits on
 * 2 busy sessions", "· held until 10:50 PM by owner", or "live in ae-v0.18.0.32".
 */
export function aeDeployText(
  item: AeDockDeploy,
  now: number,
  clock: (iso: string) => string = aeClock,
): string {
  const { deploy } = item;
  if (deploy.state === "live") return `live in ${deploy.running ?? "the running release"}`;
  const ago = aeAgo(deploy.merged_at, now);
  const merged = ago ? `merged ${ago}` : "merged";
  if (deploy.hold_until) {
    const by = deploy.hold_by ? ` by ${aeHolderName(deploy.hold_by)}` : "";
    return `${merged} · held until ${clock(deploy.hold_until)}${by}`;
  }
  if (deploy.mid_turn > 0) {
    const sessions = deploy.mid_turn === 1 ? "1 busy session" : `${deploy.mid_turn} busy sessions`;
    return `${merged} · deploy waits on ${sessions}`;
  }
  return `${merged} · waiting for deploy`;
}

/** The merge line's detail: "ready to merge · 5/5 checks". */
export function aeMergeText(item: AeDockMerge): string {
  return `ready to merge · ${aeCiText(item.card.ci)}`;
}

/** The draft line's detail: "draft · 5/5 checks". */
export function aeDraftText(item: AeDockDraft): string {
  return `draft · ${aeCiText(item.card.ci)}`;
}

/** The waiting line's detail, the receipt's word: "checks 11/12", "conflicts", "behind main". */
export function aeWaitingText(item: AeDockWaiting): string {
  // Blue is the receipt's "behind · update branch"; the dock's own button says the rest.
  if (item.receipt.tone === "blue") return `behind ${item.card.base_ref ?? "base"}`;
  return item.receipt.word;
}

/** The least the tray scrolls in: with no room above the bar it still shows something. */
const AE_TRAY_MIN_HEIGHT = 96;

/**
 * The tray's scroll height in px: at most `share` of the viewport (60% unless told), and no
 * more than fits between `top` (the floating chat header's bottom, 0 without one) and the
 * bar, with a gap at the top. Null while the bar is unmeasured. The 96 px floor never
 * reaches into the header: with a header it is capped at the room between them.
 */
export function aeTrayMaxHeight(
  viewport: number,
  barTop: number,
  chrome: number,
  share = 0.6,
  top = 0,
): number | null {
  if (barTop <= 0) return null;
  const room = barTop - top - 8 - chrome;
  const floor = top > 0 ? Math.min(AE_TRAY_MIN_HEIGHT, Math.max(0, room)) : AE_TRAY_MIN_HEIGHT;
  return Math.max(floor, Math.floor(Math.min(viewport * share, room)));
}

/** The dock's header and accessible name: "3 waiting". */
export function aeDockCountText(total: number): string {
  return `${total} waiting`;
}
