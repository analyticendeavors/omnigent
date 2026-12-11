// The inbox of everything waiting on the user, across chats (omnigent-ae, 2026-12-10): built
// from the shared waiting list, grouped by chat with stopped chats first. A chat's own question
// cards show in full above it, so they are left out; this chat's steps the list has not read yet
// come from its progress record. What the user does to a row is queued as the chat's line.

import type { AeProgressCheckpoint, AeProgressView } from "@/lib/aeProgress";
import {
  AE_CARD_ANSWER_MAX,
  type AeWaitingItem,
  aeChatQuestions,
  aeMergeWaitIds,
  aeMovesWithoutCard,
  aeStepMessageUrl,
  aeWaitingIsCard,
} from "@/lib/aeWaitingCards";
import type { AeQueuedAction } from "@/lib/aeQueuedActions";
import {
  type AeDismissReason,
  aeAnswerLine,
  aeCanClear,
  aeCardClearedLine,
  aeExplainLine,
  aeStepClearedLine,
  aeStepDoneLine,
  aeStepIdOf,
} from "@/lib/aeWaitingActions";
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
 * that wait on a merge, plus this chat's steps on the user that the list has not read yet.
 */
export function aeInboxItems(
  items: readonly AeWaitingItem[] | undefined,
  view: AeProgressView | null | undefined,
  sessionId: string | null | undefined,
  family?: ReadonlySet<string>,
): AeWaitingItem[] {
  const all = items ?? [];
  const questions = aeChatQuestions(all, sessionId, family);
  const own = new Set(questions.map((q) => q.id));
  const merging = aeMergeWaitIds(view, sessionId);
  const listed = all.filter(
    (item) =>
      !own.has(item.id) &&
      !merging.has(item.id) &&
      !(sessionId && item.session_id === sessionId && item.id.startsWith("merge:")),
  );
  if (!sessionId || !view) return listed;
  const ids = new Set(listed.map((item) => item.id));
  const steps = aeMovesWithoutCard(view, questions, sessionId, family)
    .map((step) => aeStepAsItem(view, sessionId, step))
    .filter((item) => !ids.has(item.id));
  return [...listed, ...steps];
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

/** "Your move · 4 across 2 chats", or "Your move · 3" for one chat. */
export function aeInboxTitle(count: number, chats: number): string {
  return chats > 1 ? `Your move · ${count} across ${chats} chats` : `Your move · ${count}`;
}

// ── what the user does to a row or a card ──────────────────────────────

/** Queue a line into a chat, behind what already waits there; *action* posts once it sends. */
export function aeDeliver(sessionId: string, line: string, action?: AeQueuedAction): void {
  useChatStore.getState().enqueueFor(sessionId, line, action);
}

/**
 * Answer a card or report on a step: the chat's line is queued, and a card's answer is recorded
 * on the server only when that line sends. Results too long for the answer route go as the line
 * alone; its marker still ticks the card once the chat has it.
 */
export function aeAnswerItem(item: AeWaitingItem, text: string): void {
  const sessionId = item.session_id;
  if (!sessionId) throw new Error("This item names no chat.");
  if (!aeWaitingIsCard(item)) {
    aeDeliver(sessionId, aeStepDoneLine(item, text === "Done" ? "" : text));
    return;
  }
  const line = aeAnswerLine(item, text);
  if (text.length > AE_CARD_ANSWER_MAX) {
    aeDeliver(sessionId, line);
    return;
  }
  aeDeliver(sessionId, line, { kind: "answer", itemId: item.id, sessionId, answer: text });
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
  if (item.id.startsWith("step:")) {
    const stepId = aeStepIdOf(item);
    aeDeliver(sessionId, aeStepClearedLine(item.text, stepId, reason), {
      kind: "step-dismiss",
      itemId: item.id,
      sessionId,
      stepId,
      stepName: item.text,
      reason,
    });
    return;
  }
  aeDeliver(sessionId, aeCardClearedLine(item, reason), {
    kind: "dismiss",
    itemId: item.id,
    sessionId,
    reason,
  });
}
