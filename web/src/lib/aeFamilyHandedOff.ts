// The open questions of the handoff chats a chat opened (omnigent-ae, 2026-12-21): the dock's
// "Handed off" band and its grey pill. A handoff chat is its own work, so its questions never
// join the opener's own list or its count; they are shown apart and answered in place.

import type { Conversation } from "@/hooks/useConversations";
import { aeFamilyParent, aeOpenerOf } from "@/lib/aeFamily";
import { useAeRelatedIds } from "@/lib/aeFamilyWaiting";
import { type AeWaitingItem, aeChatQuestions } from "@/lib/aeWaitingCards";

export const AE_HANDED_OFF_TITLE = "Open questions in chats this chat opened. Answer them here.";

/**
 * The open handoff chats `sessionId` opened. A helper or a fork belongs to its own family, and an
 * archived chat or another owner's is left out. A chat whose own row no list holds still counts.
 */
export function aeOpenedChatsOf(rows: readonly Conversation[], sessionId: string): Conversation[] {
  const own = rows.find((row) => row.id === sessionId) ?? ({ id: sessionId } as Conversation);
  const byId = new Map([[sessionId, own]]);
  return rows.filter(
    (row) =>
      row.archived !== true &&
      aeFamilyParent(row.labels) === null &&
      aeOpenerOf(row, byId) === sessionId,
  );
}

/** The ids of the handoff chats `sessionId` opened; empty without one (the master chat). */
export function useAeOpenedChatIds(
  sessionId: string | null | undefined,
  items: readonly AeWaitingItem[] | undefined,
): ReadonlySet<string> {
  return useAeRelatedIds(sessionId, items, aeOpenedChatsOf);
}

export interface AeHandedOff {
  /** Question cards, newest first, answered in the band. */
  cards: AeWaitingItem[];
  /** Pop-ups: what one would run shows only in its own chat, so each is a way there. */
  prompts: AeWaitingItem[];
  /** The questions still open: a card whose answer its chat already holds is listed, not counted. */
  count: number;
}

/** What waits in the handoff chats: their question cards and pop-ups, never a step or a merge. */
export function aeHandedOffItems(
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
  opened: ReadonlySet<string>,
): AeHandedOff {
  const theirs = (items ?? []).filter((item) => item.session_id && opened.has(item.session_id));
  const cards = aeChatQuestions(theirs, sessionId, opened);
  const prompts = theirs.filter((item) => item.kind === "prompt");
  const open = cards.filter((card) => !card.answered_pending);
  return { cards, prompts, count: open.length + prompts.length };
}

/**
 * The answers to the band's cards that the server still holds. A handoff chat's other queued acts
 * (a card cleared, a step marked done) are its own: this chat's Undo must not take them back.
 */
export function aeHandedOffQueued(
  queued: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
  opened: ReadonlySet<string>,
): AeWaitingItem[] {
  const answers = (queued ?? []).filter((item) => item.queued_act === "answer");
  return aeHandedOffItems(answers, sessionId, opened).cards;
}

/** The band's heading: "Handed off · 1 question", or its name alone with every one answered. */
export function aeHandedOffLabel(count: number): string {
  if (count === 0) return "Handed off";
  return `Handed off · ${count} ${count === 1 ? "question" : "questions"}`;
}

/** The track's spoken label with the grey pill; `alone`: nothing else is on the track. */
export function aeHandedOffTrackLabel(
  label: string,
  handed: number,
  alone: boolean,
  open: boolean,
): string {
  if (handed === 0) return label;
  return `${handed} handed off. ${alone ? `${open ? "Close" : "Open"} the questions` : label}`;
}

/** The card hold of the band's typed reply, apart from the chat's own (`useAeCardHold`). */
export const aeHandedOffHoldKey = (sessionId: string) => `handed:${sessionId}`;
