// The inbox of everything waiting on the user, across chats (omnigent-ae, 2026-12-10): built
// from the shared waiting list, grouped by chat with stopped chats first. A chat's own question
// cards show in full above it, so they are left out; this chat's steps the list has not read yet
// come from its progress record. What the user does to a row is queued as the chat's line.

import { aeFixLookup } from "@/lib/aeFixJoin";
import type { AeProgressCheckpoint, AeProgressView } from "@/lib/aeProgress";
import { type AeMergePr, aeMergePr } from "@/lib/aeMergeForMe";
import {
  AE_CARD_ANSWER_MAX,
  type AeWaitingItem,
  aeChatQuestions,
  aeIsStepId,
  aeMergeWaitIds,
  aeMovesWithoutCard,
  aeStepMessageUrl,
  aeWaitingIsCard,
  aeWaitingIsOwn,
} from "@/lib/aeWaitingCards";
import { aeWaitsOnOwner } from "@/lib/aeWaitsOnOwner";
import type { AeQueuedAction } from "@/lib/aeQueuedActions";
import {
  type AeDismissReason,
  aeAnswerLine,
  aeCanClear,
  aeCardClearedLine,
  aeExplainLine,
  aeNamesItem,
  aeStepClearedLine,
  aeStepDoneLine,
  aeStepIdOf,
} from "@/lib/aeWaitingActions";
import { AeActRefused, aeQueueAct, aeRefusal } from "@/lib/aeServerQueue";
import { toast } from "sonner";
import { showToast } from "@/components/ui/toast";
import { authenticatedFetch } from "@/lib/identity";
import { useChatStore } from "@/store/chatStore";

/** A step from this chat's progress record, in the waiting list's shape. */
export function aeStepAsItem(
  view: AeProgressView,
  sessionId: string,
  step: AeProgressCheckpoint,
): AeWaitingItem {
  return {
    id: `step:${sessionId}:${step.id}`,
    kind: "task",
    text: step.name,
    choices: [],
    pictures: [],
    session_id: sessionId,
    session_title: null,
    asked_at: step.waitingSince ?? 0,
    // No Jump when the record names no message for the step.
    url: aeStepMessageUrl(view, sessionId, step) ?? "",
    step_id: step.id,
  };
}

/**
 * What the inbox lists: every waiting item but this chat's and its family's question cards
 * (drawn in full above), this chat's merges (the dock has its own line for them) and its steps
 * that wait on a merge, any chat's merge wait whose yes is in (it merges on its own) or that is not ready yet, plus this chat's steps on the user that the list has not read yet and
 * the owner has not acted on (`queued`, the list's queued part). A step that names a question card
 * is never one of them: it shows as its card, and leaves with it.
 */
export function aeInboxItems(
  items: readonly AeWaitingItem[] | undefined,
  view: AeProgressView | null | undefined,
  sessionId: string | null | undefined,
  family?: ReadonlySet<string>,
  queued?: readonly AeWaitingItem[],
): AeWaitingItem[] {
  const all = items ?? [];
  const questions = aeChatQuestions(all, sessionId, family);
  const own = new Set(questions.map((q) => q.id));
  const merging = aeMergeWaitIds(view, sessionId);
  const listed = all.filter(
    (item) =>
      !own.has(item.id) &&
      !merging.has(item.id) &&
      aeWaitsOnOwner(item) &&
      !(sessionId && item.session_id === sessionId && item.id.startsWith("merge:")) &&
      // This chat's own pop-up already shows as its card in the chat and the paused band.
      !(sessionId && item.session_id === sessionId && item.kind === "prompt") &&
      // So does its start card, above the message box.
      !(sessionId && item.session_id === sessionId && item.kind === "start"),
  );
  if (!sessionId || !view) return listed;
  const ids = new Set([...listed, ...(queued ?? [])].map((item) => item.id));
  const steps = aeMovesWithoutCard(view, [...questions, ...(queued ?? [])], sessionId, family)
    .map((step) => aeStepAsItem(view, sessionId, step))
    .filter((item) => !ids.has(item.id));
  return [...listed, ...steps];
}

/** A merge wait of this chat that merges on its own, with its pull request's facts. */
export interface AeMergingRow {
  item: AeWaitingItem;
  pr: AeMergePr;
}

/**
 * This chat's merges whose yes is in at the head: the timeline's merging rows, one per pull
 * request (a look card and a merge step can name the same one).
 */
export function aeMergingRows(
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
): AeMergingRow[] {
  return aeMergeRows(items, (item) => item.merging === true && item.session_id === sessionId);
}

/**
 * This chat's merges that are not ready: the timeline's quiet lines. Every look card has its own,
 * since only its line opens it; a merge step has one unless a look card names its pull request.
 */
export function aeGettingReadyRows(
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
): AeMergingRow[] {
  const quiet = (items ?? []).filter(
    (item) => item.getting_ready === true && !item.merging && item.session_id === sessionId,
  );
  const looks = quiet.filter((item) => item.kind === "look");
  const shown = looks.flatMap((item) => aeMergeRows([item], () => true));
  const urls = new Set(shown.map(({ pr }) => pr.url));
  const steps = aeMergeRows(quiet, (item) => item.kind !== "look");
  return [...shown, ...steps.filter(({ pr }) => !urls.has(pr.url))];
}

/**
 * The presses held through GitHub's limit, of this chat and, on its lead, of its family (the
 * master chat: all): a press made here on a helper's step must not vanish without its box.
 */
export function aeKeptRows(
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
  family?: ReadonlySet<string>,
  master = false,
): AeMergingRow[] {
  if (!sessionId) return [];
  return aeMergeRows(
    items,
    (item) => item.merging === true && (master || aeWaitingIsOwn(item, sessionId, family)),
  ).filter(({ pr }) => pr.kept !== null && pr.yes === null);
}

function aeMergeRows(
  items: readonly AeWaitingItem[] | undefined,
  wanted: (item: AeWaitingItem) => boolean,
): AeMergingRow[] {
  if (!items) return [];
  const seen = new Set<string>();
  return items.flatMap((item) => {
    const pr = wanted(item) ? aeMergePr(item.pr) : null;
    if (!pr || seen.has(pr.url)) return [];
    seen.add(pr.url);
    return [{ item, pr }];
  });
}

/**
 * The rows the track's "N on you" adds to the cards: this chat's and its family's. With a plan the
 * server's count already holds this chat's own plan steps, so those are left out; its conflict
 * and stopped rows are not plan steps and always count. The master chat counts none here.
 */
export function aeOwnRowsOnYou(
  inbox: readonly AeWaitingItem[],
  sessionId: string | null | undefined,
  family: ReadonlySet<string> | undefined,
  { plan, master }: { plan: boolean; master: boolean },
): number {
  if (master || !sessionId) return 0;
  return inbox.filter(
    (item) =>
      aeWaitingIsOwn(item, sessionId, family) &&
      (item.session_id !== sessionId || !plan || !aeIsStepId(item.id)),
  ).length;
}

export interface AeInboxGroup {
  sessionId: string;
  title: string;
  stopped: boolean;
  current: boolean;
  items: AeWaitingItem[];
}

/** By chat: stopped chats first, then this chat, then the rest in the list's order. */
export function aeInboxGroups(
  items: readonly AeWaitingItem[],
  sessionId: string | null | undefined,
): AeInboxGroup[] {
  const groups = new Map<string, AeInboxGroup>();
  for (const item of items) {
    const key = item.session_id ?? "";
    let group = groups.get(key);
    if (!group) {
      group = {
        sessionId: key,
        title: key === sessionId ? "This chat" : item.session_title?.trim() || "A chat",
        stopped: false,
        current: Boolean(sessionId) && key === sessionId,
        items: [],
      };
      groups.set(key, group);
    }
    if (item.session_stopped || item.kind === "stopped") group.stopped = true;
    group.items.push(item);
  }
  const rank = (g: AeInboxGroup) => (g.stopped ? 0 : g.current ? 1 : 2);
  return [...groups.values()].sort((a, b) => rank(a) - rank(b));
}

/** One chat's line in the inbox grouped by chat: "2 answers · 1 pull request", and a red mark. */
export function aeChatSummary(group: AeInboxGroup): { line: string; mark: string | null } {
  let answers = 0;
  let steps = 0;
  let prs = 0;
  let stopped = 0;
  let conflicts = 0;
  let keys = 0;
  let checks = 0;
  for (const item of group.items) {
    if (item.kind === "stopped") stopped += 1;
    else if (item.kind === "secret") keys += 1;
    else if (item.kind === "rabbit") checks += 1;
    else if (aeIsStepId(item.id)) steps += 1;
    else if (item.kind === "merge" || item.kind === "conflict") prs += 1;
    else answers += 1;
    if (item.kind === "conflict") conflicts += 1;
  }
  const part = (n: number, one: string, many: string) =>
    n ? [`${n} ${n === 1 ? one : many}`] : [];
  const line = [
    ...part(answers, "answer", "answers"),
    ...part(keys, "key", "keys"),
    ...part(checks, "check", "checks"),
    ...part(steps, "step", "steps"),
    ...part(prs, "pull request", "pull requests"),
    ...part(stopped, "stopped", "stopped"),
  ].join(" · ");
  const mark = group.stopped ? "stopped on you" : conflicts ? "conflicts" : null;
  return { line, mark };
}

/** "Your move · 4 across 2 chats", or "Your move · 3" for one chat. */
export function aeInboxTitle(count: number, chats: number): string {
  return chats > 1 ? `Your move · ${count} across ${chats} chats` : `Your move · ${count}`;
}

// ── what the user does to a row or a card ──────────────────────────────

/**
 * Queue a line into a chat, behind what already waits there; *action* posts once it sends, and
 * *files* upload with the line.
 */
export function aeDeliver(
  sessionId: string,
  line: string,
  action?: AeQueuedAction,
  files?: File[],
): void {
  useChatStore.getState().enqueueFor(sessionId, line, action, files);
}

/** The words an answer carries when its files say it all. */
export const AE_FILES_ONLY_ANSWER = "see the attached file(s)";

/**
 * A refused act: the item is open again, and the toast says why. One already answered or closed
 * has left the list instead; `resend` then offers the owner's answer as a plain chat message.
 * `lost` offers the same for words that no box holds any more.
 */
function refused(error: unknown, resend?: () => void, lost?: () => void) {
  if (error instanceof AeActRefused && error.settled) {
    if (!resend) {
      showToast("That was already answered or closed. Nothing was sent.");
      return;
    }
    toast("That question was already answered or closed. Your answer was not sent.", {
      duration: 15_000,
      closeButton: true,
      action: { label: "Send it as a message", onClick: resend },
    });
    return;
  }
  const why = `Could not record it: ${error instanceof Error ? error.message : "try again"}. It is open again.`;
  if (!lost) {
    showToast(why);
    return;
  }
  toast(why, {
    duration: 15_000,
    closeButton: true,
    action: { label: "Send it as a message", onClick: lost },
  });
}

/**
 * Answer a card or mark a step done: the server records it at once and sends it with the chat's
 * other queued acts when the chat is free. A step's pasted results, an answer too long for the
 * route, and an answer with files go as the chat's line (the route takes text only); the list
 * shows the item queued until that line sends.
 */
export function aeAnswerItem(
  item: AeWaitingItem,
  text: string,
  // A refused answer: what to do besides the toast (the composer takes its words back).
  onRefused?: () => boolean,
  files?: File[],
): void {
  const sessionId = item.session_id;
  if (!sessionId) throw new Error("This item names no chat.");
  const attached = files && files.length > 0 ? files : undefined;
  const words = attached && !text ? AE_FILES_ONLY_ANSWER : text;
  const done = words === "Done";
  if (!attached && !aeWaitingIsCard(item) && done && aeIsStepId(item.id)) {
    const act = {
      kind: "step",
      stepId: aeStepIdOf(item),
      reason: "already_done",
      as: "done",
    } as const;
    aeQueueAct(item, act, aeStepDoneLine(item, "")).catch((error) => refused(error));
    return;
  }
  if (!attached && aeWaitingIsCard(item) && words.length <= AE_CARD_ANSWER_MAX) {
    const said = aeAnswerLine(item, words);
    aeQueueAct(item, { kind: "answer", answer: words }, said).catch((error) => {
      // The composer puts its own words back in the box, so it needs no second way to send them.
      const back = onRefused?.() ?? false;
      const resend = () => aeDeliver(sessionId, said);
      refused(error, back ? undefined : resend, onRefused && !back ? resend : undefined);
    });
    return;
  }
  const card = aeWaitingIsCard(item);
  const line = card ? aeAnswerLine(item, words) : aeStepDoneLine(item, done ? "" : words);
  // A card's answer with files posts the answer once the line and its files send: the server
  // settles every card kind that way, where a line alone settles only some. Otherwise the line
  // alone carries it; the action holds the item and reports a failed send.
  const action: AeQueuedAction =
    card && attached && words.length <= AE_CARD_ANSWER_MAX
      ? { kind: "answer", itemId: item.id, sessionId, answer: words }
      : { kind: "answer", itemId: item.id, sessionId, lineOnly: true };
  aeDeliver(sessionId, line, action, attached);
}

/** Ask the chat to explain a card more; the card's explain stamp is posted when the line sends. */
export function aeExplainItem(item: AeWaitingItem): void {
  const sessionId = item.session_id;
  if (!sessionId) throw new Error("This item names no chat.");
  aeDeliver(sessionId, aeExplainLine(item), { kind: "explain", itemId: item.id, sessionId });
}

/** Clear a card or a step with a reason; a merge or a stopped chat cannot be cleared. */
export function aeClearItem(item: AeWaitingItem, reason: AeDismissReason): void {
  const sessionId = item.session_id;
  if (!sessionId || !aeCanClear(item)) return;
  if (aeIsStepId(item.id)) {
    const stepId = aeStepIdOf(item);
    const act = { kind: "step", stepId, reason, as: "dropped" } as const;
    aeQueueAct(item, act, aeStepClearedLine(item.text, stepId, reason)).catch((error) =>
      refused(error),
    );
    return;
  }
  aeQueueAct(item, { kind: "dismiss", reason }, aeCardClearedLine(item, reason)).catch((error) =>
    refused(error),
  );
}

/**
 * The open card a line typed in the composer answers, and the answer to record: its text equals
 * one choice of exactly one open card of this chat (trimmed, any case), or it carries exactly one
 * open card's marker, as a pasted vote line does. Two cards that fit answer nothing. A card's own
 * answer line goes as typed: it already names its question.
 */
export function aeComposerAnswer(
  text: string,
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
): { item: AeWaitingItem; choice: string } | null {
  const said = text.trim().toLowerCase();
  if (!said || !items || !sessionId) return null;
  // A card whose answer the server already has is not answered twice.
  const open = items.filter(
    (item) => item.session_id === sessionId && aeWaitingIsCard(item) && !item.answered_pending,
  );
  const named = open.filter((item) => aeNamesItem(item, text));
  if (named.length > 0) return named.length === 1 ? { item: named[0], choice: text.trim() } : null;
  const hits: { item: AeWaitingItem; choice: string }[] = [];
  for (const item of open) {
    const choice = item.choices.find((c) => c.trim().toLowerCase() === said);
    if (choice !== undefined) hits.push({ item, choice });
  }
  return hits.length === 1 ? hits[0] : null;
}

async function postJson(path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await authenticatedFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let data: Record<string, unknown> = {};
  try {
    data = ((await res.json()) as Record<string, unknown> | null) ?? {};
  } catch {
    // An empty or broken body: the status says enough.
  }
  if (!res.ok) throw aeRefusal(data, res.status);
  return data;
}

/**
 * Fix conflicts: the server reads the pull request again and hands back the line, which goes
 * through the chat's own queue so it never lands in the middle of a turn. Throws with the
 * server's reason (a fork, a cooldown, no conflict now).
 */
export async function aeFixConflicts(
  sessionId: string,
  prUrl: string,
): Promise<{ sentAt: number; sessionId: string; title: string | null }> {
  const answered = aeFixLookup(sessionId);
  let data: Awaited<ReturnType<typeof postJson>>;
  try {
    data = await postJson("/v1/ae/prs/fix-conflicts", { session_id: sessionId, pr: prUrl });
    if (typeof data.message !== "string") throw new Error("the server sent no line to send");
    useChatStore.getState().aeEnqueueFix(sessionId, data.message);
  } catch (error) {
    // An earlier press may have waited for this one only.
    setTimeout(() => {
      useChatStore.getState().maybeFlushQueuedHead();
      useChatStore.getState().flushBackgroundQueues();
    });
    throw error;
  } finally {
    answered();
  }
  return {
    sentAt: typeof data.sent_at === "number" ? data.sent_at : Date.now() / 1000,
    sessionId: typeof data.session_id === "string" ? data.session_id : sessionId,
    title: typeof data.session_title === "string" ? data.session_title : null,
  };
}

/** Undo a replace: the older card opens again and the chat is told, through its queue. */
export async function aeRestoreCard(cardId: string, sessionId: string): Promise<void> {
  const data = await postJson(`/v1/ae/cards/${encodeURIComponent(cardId)}/restore`, {});
  if (typeof data.message === "string") aeDeliver(sessionId, data.message);
}

const prKey = (url: string) => url.trim().replace(/\/+$/, "").toLowerCase();

/** The waiting list's conflict item for a pull request, when its chat may be asked to fix it. */
export function aeConflictItemFor(
  items: readonly AeWaitingItem[] | undefined,
  prUrl: string,
): AeWaitingItem | null {
  const key = prKey(prUrl);
  return (
    items?.find((item) => item.kind === "conflict" && item.url && prKey(item.url) === key) ?? null
  );
}
