// The inbox of everything waiting on the user, across chats (omnigent-ae, 2026-12-10): built
// from the shared waiting list, grouped by chat with stopped chats first. A chat's own question
// cards show in full above it, so they are left out; this chat's steps the list has not read yet
// come from its progress record. What the user just did to a row (a clear waiting on Undo, a
// line sent) is kept here by item id, so a remount or a poll does not bring the row back early.

import { useSyncExternalStore } from "react";
import type { AeProgressCheckpoint, AeProgressView } from "@/lib/aeProgress";
import {
  AE_CARD_ANSWER_MAX,
  type AeWaitingItem,
  aeChatQuestions,
  aeMovesWithoutCard,
  aeStepMessageUrl,
  aeWaitingIsCard,
} from "@/lib/aeWaitingCards";
import {
  aeItemMarker,
  aeStepDoneLine,
  aeWithMarker,
  answerAeCardForClient,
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
 * What the inbox lists: every waiting item but this chat's question cards (drawn in full above)
 * and this chat's merges (the dock has its own line for them), plus this chat's steps on the
 * user that the list has not read yet.
 */
export function aeInboxItems(
  items: readonly AeWaitingItem[] | undefined,
  view: AeProgressView | null | undefined,
  sessionId: string | null | undefined,
): AeWaitingItem[] {
  const all = items ?? [];
  const questions = aeChatQuestions(all, sessionId);
  const own = new Set(questions.map((q) => q.id));
  const listed = all.filter(
    (item) =>
      !own.has(item.id) &&
      !(sessionId && item.session_id === sessionId && item.id.startsWith("merge:")),
  );
  if (!sessionId || !view) return listed;
  const ids = new Set(listed.map((item) => item.id));
  const steps = aeMovesWithoutCard(view, questions, sessionId)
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

// ── what the user did to a row, by item id ─────────────────────────────

/** A row's own state: hidden while its clear waits on Undo, or the line it sent. */
export type AeRowMark = { cleared: true } | { sent: string };

const marks = new Map<string, AeRowMark>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version += 1;
  for (const listener of listeners) listener();
}

export function aeMarkRow(id: string, mark: AeRowMark | null): void {
  if (mark) marks.set(id, mark);
  else marks.delete(id);
  changed();
}

export function aeRowMark(id: string): AeRowMark | null {
  return marks.get(id) ?? null;
}

/** Drop marks for rows the list no longer has: the server settled them. */
export function aeForgetGoneRows(ids: ReadonlySet<string>): void {
  let any = false;
  for (const id of marks.keys()) {
    if (!ids.has(id)) {
      marks.delete(id);
      any = true;
    }
  }
  if (any) changed();
}

/** Test seam. */
export function aeResetRowMarks(): void {
  marks.clear();
  changed();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Re-renders on any row mark; returns the version so callers read marks fresh. */
export function useAeRowMarks(): number {
  return useSyncExternalStore(subscribe, () => version);
}

/** Send a line into a chat through its own queue, behind what already waits there. */
export function aeDeliver(sessionId: string, line: string): void {
  useChatStore.getState().enqueueFor(sessionId, line);
}

/** A card's question, the part before its first "? ". */
function questionOf(item: AeWaitingItem): string {
  const at = item.text.indexOf("? ");
  return at < 0 ? item.text : item.text.slice(0, at + 1);
}

/**
 * Answer a card or report on a step, and queue the chat's line. A card's answer goes through
 * the answer route (`deliver: "client"`), which settles it and hands back the line; results too
 * long for that route go to the chat as they are, with the card's marker.
 */
export async function aeAnswerItem(item: AeWaitingItem, text: string): Promise<void> {
  if (!item.session_id) throw new Error("This item names no chat.");
  if (!aeWaitingIsCard(item)) {
    aeDeliver(item.session_id, aeStepDoneLine(item, text === "Done" ? "" : text));
    return;
  }
  if (text.length > AE_CARD_ANSWER_MAX) {
    const line = `Results for your question "${questionOf(item)}": ${text}`;
    aeDeliver(item.session_id, aeWithMarker(line, aeItemMarker(item)));
    return;
  }
  aeDeliver(item.session_id, await answerAeCardForClient(item.id, text));
}
