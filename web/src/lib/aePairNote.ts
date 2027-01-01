// A note another chat sent without asking (omnigent-ae, 2027-01-01). The server writes its first
// line (`with_note` in chat_pairs.py); this file reads that line, keeps which chats may still
// write here without asking, and stops a pair. One read per chat serves all of its notes.

import { useEffect, useSyncExternalStore } from "react";
import { authenticatedFetch } from "@/lib/identity";

export interface AePairNote {
  /** The sending chat's title, as the server cleaned it. */
  title: string;
  /** The sending chat's id, as the server wrote it. */
  id: string;
  /** The note without its first line. */
  words: string;
}

const NOTE_RE =
  /^\s*Note from the chat "([^"\n]+)" \(\/c\/([\w-]+)\), not from the user:[ \t]*\n\n/;

/** The note in *text*, or null unless its whole first line is the server's own and words follow. */
export function parseAePairNote(text: string): AePairNote | null {
  const head = NOTE_RE.exec(text);
  if (!head) return null;
  const words = text.slice(head[0].length);
  return words.trim() === "" ? null : { title: head[1]!, id: head[2]!, words };
}

/** Ids compare without the `conv_` prefix: a link and a stored id may differ by it. */
const bare = (id: string) => id.replace(/^conv_/, "");

/**
 * A read older than this is made again when a note comes on screen (the chat was opened) or the
 * window comes back: the pair may have been stopped from the other chat.
 */
export const AE_PAIR_NOTES_TTL_MS = 5_000;

interface ChatPairs {
  /** Chats that may write here without asking, ids without `conv_`. */
  others: ReadonlySet<string>;
  /** When the last read was asked for (ms), and the newest note it covers (epoch seconds). */
  readAt: number;
  newest: number;
  seen: Set<string>;
  /** The latest read wins: an answer from before a Stop never brings the pair back. */
  turn: number;
  queued: boolean;
}

const NONE: ReadonlySet<string> = new Set();
const chats = new Map<string, ChatPairs>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function chatOf(sessionId: string): ChatPairs {
  let chat = chats.get(sessionId);
  if (!chat) {
    chat = { others: NONE, readAt: 0, newest: 0, seen: new Set(), turn: 0, queued: false };
    chats.set(sessionId, chat);
  }
  return chat;
}

function setOthers(chat: ChatPairs, others: ReadonlySet<string>): void {
  chat.others = others;
  for (const listener of listeners) listener();
}

async function readPairs(sessionId: string): Promise<void> {
  const chat = chatOf(sessionId);
  chat.queued = false;
  chat.readAt = Date.now();
  const turn = ++chat.turn;
  try {
    const res = await authenticatedFetch(
      `/v1/ae/pair-notes?session_id=${encodeURIComponent(sessionId)}`,
    );
    if (!res.ok) return;
    const body = (await res.json()) as { others?: unknown } | null;
    if (turn !== chat.turn || !Array.isArray(body?.others)) return;
    setOthers(
      chat,
      new Set(body.others.filter((id): id is string => typeof id === "string").map(bare)),
    );
  } catch {
    // No answer: the footer keeps what the last read said, and the next note reads again.
  }
}

/** Ask once for everything that came on screen together. */
function noteShown(sessionId: string, itemId: string, createdAtS: number | undefined): void {
  const chat = chatOf(sessionId);
  const isNew = !chat.seen.has(itemId) && (createdAtS === undefined || createdAtS > chat.newest);
  chat.seen.add(itemId);
  chat.newest = Math.max(chat.newest, createdAtS ?? 0);
  if (isNew) queueRead(sessionId);
  else readIfOld(sessionId);
}

function readIfOld(sessionId: string): void {
  if (Date.now() - chatOf(sessionId).readAt >= AE_PAIR_NOTES_TTL_MS) queueRead(sessionId);
}

function queueRead(sessionId: string): void {
  const chat = chatOf(sessionId);
  if (chat.queued) return;
  chat.queued = true;
  queueMicrotask(() => void readPairs(sessionId));
}

/** Whether the chat *other* may still write to this chat without asking. */
export function useAePairActive(
  sessionId: string | null,
  other: string,
  itemId: string,
  createdAtS: number | undefined,
): boolean {
  useEffect(() => {
    if (sessionId) noteShown(sessionId, itemId, createdAtS);
  }, [sessionId, itemId, createdAtS]);
  useEffect(() => {
    if (!sessionId) return;
    const back = () => {
      if (document.visibilityState !== "hidden") readIfOld(sessionId);
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [sessionId]);
  return useSyncExternalStore(subscribe, () =>
    sessionId ? (chats.get(sessionId)?.others.has(bare(other)) ?? false) : false,
  );
}

/** End the free notes between two chats, both ways. Throws unless the server says it did. */
export async function stopAePair(sessionId: string, other: string): Promise<void> {
  const res = await authenticatedFetch("/v1/ae/pair-notes/stop", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: sessionId, other }),
  });
  const body = res.ok ? ((await res.json()) as { stopped?: unknown } | null) : null;
  if (body?.stopped !== true) throw new Error(`The pair was not stopped (${res.status}).`);
  const chat = chatOf(sessionId);
  const left = new Set(chat.others);
  left.delete(bare(other));
  setOthers(chat, left);
  // The server knows the chat's earlier ids too, so their footers go with this read.
  void readPairs(sessionId);
}

/** Test hook: forget every chat. */
export function resetAePairNotes(): void {
  chats.clear();
}
