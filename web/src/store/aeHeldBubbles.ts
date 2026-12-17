// A message the server saved (lib/aeHeldMessages.ts) stays in the chat's list of optimistic
// bubbles, marked `aeHeld`, so it keeps its place and its React key until the real message comes
// (omnigent-ae, 2026-12-17). The rules for that list are about messages on their way: the oldest
// one is taken for the next receipt, and an idle turn clears them. A saved message is not on its
// way, so these helpers keep it out of those rules and match it by its stable id.
import { aeHeldText, type AeHold } from "@/lib/aeHeldMessages";
import type { AeHeldState } from "@/lib/aeHeldNote";
import type { AnyBlock, MessageContentBlock } from "@/lib/blocks";
import type { PostEventResponse } from "@/lib/sessionsApi";
import type { PendingUserMessage } from "./chatStore";

export interface AeHeldBubble {
  state: AeHeldState;
  lineId: string;
  /** Epoch seconds, the server's clock. */
  savedAt?: number;
}

/** What one look at the server says, beside what the page showed as saved when it asked. */
export interface AeHeldLook {
  holds: AeHold[];
  /** The stable ids among those asked about that have gone in. */
  delivered: string[];
  /** The saved bubbles on the page when it asked: temp id to line id. */
  asked: ReadonlyMap<string, string>;
}

interface Shown {
  blocks: AnyBlock[];
  pendingUserMessages: PendingUserMessage[];
}

const textOf = (content: MessageContentBlock[]): string =>
  content
    .map((b) => ("text" in b && typeof b.text === "string" ? b.text : ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

const fileIds = (content: MessageContentBlock[]): string[] =>
  content.flatMap((b) => ("file_id" in b && b.file_id ? [b.file_id] : []));

/** Seconds a transcript item may be stamped before the line that became it. */
const CLOCK_SLACK_S = 5;

/**
 * Whether the real message is already in the transcript. A native chat's item has its own id, so
 * there the words and files decide, among the items since the message was saved.
 */
function inTranscript(blocks: AnyBlock[], p: PendingUserMessage, since: number): boolean {
  if (p.stableId && blocks.some((b) => b.ctx.itemId === p.stableId)) return true;
  const text = textOf(p.content);
  const files = fileIds(p.content);
  if (!text && files.length === 0) return false;
  return blocks.some((b) => {
    if (b.type !== "user_message") return false;
    if ((b.ctx.createdAtS ?? b.ctx.clientCreatedAtS ?? 0) < since - CLOCK_SLACK_S) return false;
    const has = fileIds(b.content);
    return textOf(b.content).endsWith(text) && files.every((id) => has.includes(id));
  });
}

/** `next` is the new list of messages on their way; the saved ones in `all` stay where they are. */
export function aeWithHeld(
  all: PendingUserMessage[],
  next: PendingUserMessage[],
): PendingUserMessage[] {
  const left = new Set(next.map((p) => p.tempId));
  const known = new Set(all.map((p) => p.tempId));
  const saved = new Set(all.flatMap((p) => (p.aeHeld && p.stableId ? [p.stableId] : [])));
  return [
    ...next.filter((p) => !known.has(p.tempId) && !(p.stableId && saved.has(p.stableId))),
    ...all.filter((p) => p.aeHeld || left.has(p.tempId)),
  ];
}

/**
 * Run a rule of the optimistic list without the saved messages. One that `isIt` names is the
 * message the event is about, so the rule sees it first in line, as an ordinary sent message.
 */
export function aeAroundHeld<S extends Shown>(
  s: S,
  isIt: (p: PendingUserMessage) => boolean,
  rule: (s: S) => Partial<S>,
): Partial<S> {
  const it = s.pendingUserMessages.find(isIt);
  if (!it && !s.pendingUserMessages.some((p) => p.aeHeld)) return rule(s);
  const all = s.pendingUserMessages.map((p) => (p === it ? { ...p, aeHeld: undefined } : p));
  const onTheWay = all.filter((p) => !p.aeHeld);
  onTheWay.sort((a, b) => Number(b.tempId === it?.tempId) - Number(a.tempId === it?.tempId));
  const patch = rule({ ...s, pendingUserMessages: onTheWay });
  if (!patch.pendingUserMessages) return patch;
  return { ...patch, pendingUserMessages: aeWithHeld(all, patch.pendingUserMessages) };
}

/** The message a receipt is about: its item id on most chats, the named id on a native one. */
export const aeNamedBy =
  (ids: (string | null | undefined)[]) =>
  (p: PendingUserMessage): boolean =>
    p.stableId !== undefined && ids.includes(p.stableId);

/** The saved command line a slash receipt is about; a plugin's skill is recorded by its full name. */
export const aeHeldCommand =
  (name: string, args: string) =>
  (p: PendingUserMessage): boolean => {
    if (!p.aeHeld) return false;
    const line = (n: string) => `/${n} ${args}`.replace(/\s+/g, " ").trim();
    return [line(name), line(name.slice(name.lastIndexOf(":") + 1))].includes(textOf(p.content));
  };

/** The list after a reconnect found messages that were committed meanwhile. */
export function aeAfterRecovered(
  all: PendingUserMessage[],
  itemIds: (string | null)[],
): PendingUserMessage[] {
  const left = all.filter((p) => !aeNamedBy(itemIds)(p));
  const others = itemIds.length - (all.length - left.length);
  return aeWithHeld(left, left.filter((p) => !p.aeHeld).slice(Math.max(0, others)));
}

/** The list once the server answered a send with "saved", or with "I already have that one". */
export function aeAnswered(
  s: Shown,
  answer: PostEventResponse,
  stableId: string,
  bubble: PendingUserMessage | null,
): PendingUserMessage[] {
  const all = s.pendingUserMessages;
  if (answer.held) {
    const aeHeld: AeHeldBubble = { state: "held", lineId: answer.lineId ?? "" };
    const at = all.findIndex((p) => p.stableId === stableId || p.tempId === bubble?.tempId);
    if (at < 0) return bubble ? [...all, { ...bubble, posted: true, aeHeld }] : all;
    return all.map((p, i) =>
      i === at ? { ...p, stableId, posted: true, aeHeld: p.aeHeld ?? aeHeld } : p,
    );
  }
  return all.flatMap((p) => {
    if (p.tempId !== bubble?.tempId || p.aeHeld) return [p];
    return inTranscript(s.blocks, p, 0) ? [] : [{ ...p, posted: true }];
  });
}

const sideLine = (p: PendingUserMessage) => /^\/(btw|side)\b/.test(textOf(p.content));

/** The list after one look at the server, or the same list when nothing changed. */
export function aeMergeHeld(
  s: Shown,
  look: AeHeldLook,
  newTempId: () => string,
  author: string | null,
): PendingUserMessage[] {
  const plain = (hold: AeHold) => hold.lines.filter((line) => !line.unsure);
  const lines = look.holds.flatMap((hold) => {
    const { state } = hold;
    return state === "returned" ? [] : plain(hold).map((line) => ({ ...line, state }));
  });
  const returned = new Set(
    look.holds.flatMap((hold) => (hold.state === "returned" ? plain(hold).map((l) => l.id) : [])),
  );
  type Line = (typeof lines)[number];
  const isLine = (p: PendingUserMessage, line: Line) =>
    (p.stableId !== undefined && p.stableId === line.stable_id) || p.aeHeld?.lineId === line.id;

  const next = s.pendingUserMessages.flatMap((p) => {
    const line = lines.find((l) => isLine(p, l));
    if (line) {
      if (p.aeHeld?.state === line.state && p.aeHeld.lineId === line.id) return [p];
      const aeHeld = { state: line.state, lineId: line.id, savedAt: line.saved_at };
      return [{ ...p, posted: true, aeHeld }];
    }
    // Sent by this page, or answered after the server was asked: this look knows nothing of it.
    if (!p.aeHeld || !look.asked.has(p.tempId)) return [p];
    // Declined: it leaves in the moment its words reach the message box.
    if (returned.has(p.aeHeld.lineId)) return [p];
    if (!p.stableId || !look.delivered.includes(p.stableId)) return [];
    // It went in, and waits for its receipt as any sent message does.
    const { aeHeld, ...sent } = p;
    const since = aeHeld.savedAt ?? p.createdAtS ?? 0;
    return sideLine(p) || inTranscript(s.blocks, p, since) ? [] : [sent];
  });

  const gone = new Set(look.asked.values());
  let after = -1;
  for (const line of lines) {
    const at = next.findIndex((p) => isLine(p, line));
    if (at >= 0) {
      after = at;
      continue;
    }
    if (gone.has(line.id)) continue; // its receipt came while the server was asked
    const { content } = line.event.data;
    const bubble: PendingUserMessage = {
      tempId: newTempId(),
      content: Array.isArray(content)
        ? (content as MessageContentBlock[])
        : [{ type: "input_text", text: aeHeldText(line) }],
      posted: true,
      aeHeld: { state: line.state, lineId: line.id, savedAt: line.saved_at },
      ...(line.saved_at !== undefined ? { createdAtS: Math.floor(line.saved_at) } : {}),
      ...(line.stable_id ? { stableId: line.stable_id } : {}),
      ...(author !== null ? { author } : {}),
    };
    if (inTranscript(s.blocks, bubble, line.saved_at ?? 0)) continue;
    const later = next.findIndex((p) => (p.createdAtS ?? 0) > (line.saved_at ?? Infinity));
    after = after >= 0 ? after + 1 : later >= 0 ? later : next.length;
    next.splice(after, 0, bubble);
  }
  const same =
    next.length === s.pendingUserMessages.length &&
    next.every((p, i) => p === s.pendingUserMessages[i]);
  return same ? s.pendingUserMessages : next;
}
