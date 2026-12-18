// A message the server saved (lib/aeHeldMessages.ts) stays in the chat's list of optimistic
// bubbles, marked `aeHeld`, so it keeps its place and its React key until the real message comes
// (omnigent-ae, 2026-12-17). The rules for that list are about messages on their way: the oldest
// one is taken for the next receipt, and an idle turn clears them. A saved message is not on its
// way, so these helpers keep it out of those rules.
//
// Whether one went in is decided by its stable id: a receipt, an item under that id, or the
// server's word. Only an item that cannot carry the id (a native chat's, a command's) is matched
// by its words, and never for a line the server still lists.
import { AE_HOLD_CARD_PREFIX, aeHeldText, type AeHold } from "@/lib/aeHeldMessages";
import type { AeHeldState } from "@/lib/aeHeldNote";
import type { AnyBlock, MessageContentBlock } from "@/lib/blocks";
import type { PostEventResponse } from "@/lib/sessionsApi";
import type { PendingUserMessage } from "./chatStore";

export interface AeHeldBubble {
  /** `delivered`: the server says it went in, and the chat does not show the real message yet. */
  state: AeHeldState | "delivered";
  lineId: string;
  /** Epoch seconds, the server's clock. */
  savedAt?: number;
}

/** An item of the transcript that has its bubble already; see `aeNoteReceipt` and `settle`. */
export interface AeReceipt {
  itemId: string;
  /** The message it was sent as; absent when the receipt named none. */
  stableId?: string;
  /** Matched to a saved line without its receipt, so that one may still come. */
  early?: true;
  /** Matched by words alone, which proves nothing about a line the server still lists. */
  words?: true;
  /** About a message the server saved: kept past the cap while others can go (see `note`). */
  saved?: true;
}

/** What one look at the server says, beside what the page showed as saved when it asked. */
export interface AeHeldLook {
  holds: AeHold[];
  /** The stable ids among those asked about that have gone in. */
  delivered: string[];
  /** The saved bubbles on the page when it asked: temp id to line id. */
  asked: ReadonlyMap<string, string>;
}

/** One read of the transcript from the server. */
export interface AeRead {
  /** The temp ids that were `delivered` before it began: it must hold their messages. */
  due: ReadonlySet<string>;
  /** The stable ids the server still waits for a terminal to write down. */
  typing: ReadonlySet<string>;
}

interface Shown {
  blocks: AnyBlock[];
  pendingUserMessages: PendingUserMessage[];
  aeReceipts: AeReceipt[];
  isNativeTerminalSession: boolean;
}
type Patch = Pick<Shown, "pendingUserMessages" | "aeReceipts">;

const MAX_RECEIPTS = 256;

// The lines a native harness puts in for attachments (native_attachments.py).
const MARKER = /\[Attached(?: file)?:[^\]]*\]|\[Attachment [^\]]+ could not be loaded\]/g;

const flat = (text: string): string => text.replace(MARKER, " ").replace(/\s+/g, " ").trim();

const textOf = (content: MessageContentBlock[]): string =>
  flat(content.map((b) => ("text" in b && typeof b.text === "string" ? b.text : "")).join(" "));

const fileIds = (content: MessageContentBlock[]): string =>
  content
    .flatMap((b) => ("file_id" in b && b.file_id ? [b.file_id] : []))
    .sort()
    .join(" ");

/** Whether `p` is the command `name`; a plugin's skill is recorded by its full name. */
const isCommand = (p: PendingUserMessage, name: string, args: string): boolean =>
  [name, name.slice(name.lastIndexOf(":") + 1)].some(
    (n) => flat(`/${n} ${args}`) === textOf(p.content),
  );

/** Whether an item under an id of its own reads as the message `p`, and is not older. */
function readsAs(b: AnyBlock, p: PendingUserMessage, native: boolean): boolean {
  // `savedAt` is 0 on a bubble the server called a duplicate: then the bubble's own time bounds it.
  if ((b.ctx.createdAtS ?? 0) < Math.floor(p.aeHeld?.savedAt || p.createdAtS || 0)) return false;
  if (b.ctx.createdBy && p.author && b.ctx.createdBy !== p.author) return false;
  if (b.type === "slash_command") return isCommand(p, b.name, b.arguments);
  if (b.type === "terminal_command") {
    return b.kind === "input" && flat(textOf(p.content).replace(/^!/, "")) === flat(b.input ?? "");
  }
  if (!native || b.type !== "user_message") return false;
  const [text, files] = [textOf(p.content), fileIds(p.content)];
  return (text || files) !== "" && textOf(b.content) === text && fileIds(b.content) === files;
}

/** Whether this page knows the message with this id to be in the chat. */
const isIn = (s: Pick<Shown, "blocks" | "aeReceipts">, stableId: string | undefined): boolean =>
  stableId !== undefined &&
  (s.aeReceipts.some((r) => !r.words && (r.itemId === stableId || r.stableId === stableId)) ||
    s.blocks.some((b) => b.ctx.itemId === stableId));

/**
 * Past the cap the oldest receipt about an ordinary message goes first. A receipt about a saved
 * one is what keeps a look the server answered late from showing it as saved again, and saved
 * messages are few (one per press of the limit), so they never reach the cap between two looks.
 */
const note = (receipts: AeReceipt[], receipt: AeReceipt): AeReceipt[] => {
  const all = [...receipts.filter((r) => r.itemId !== receipt.itemId), receipt];
  if (all.length <= MAX_RECEIPTS) return all;
  const drop = all.findIndex((r) => !r.saved);
  return drop >= 0 && drop < all.length - 1
    ? all.filter((_, i) => i !== drop)
    : all.slice(-MAX_RECEIPTS);
};

/**
 * Take away the saved bubbles whose real message is among `items`: by id, then, for those that
 * `byWords` allows, by words. Each item stands for one message only, at this look and later.
 */
function settle(s: Shown, items: AnyBlock[], byWords: (p: PendingUserMessage) => boolean) {
  let aeReceipts = s.aeReceipts;
  const used = new Set<string>();
  const without = (
    all: PendingUserMessage[],
    isIts: (b: AnyBlock, p: PendingUserMessage) => boolean,
    words?: true,
  ) =>
    all.filter((p) => {
      const { stableId } = p;
      if (!p.aeHeld || !stableId) return true;
      const itemId = items.find((b) => b.ctx.itemId && isIts(b, p))?.ctx.itemId;
      if (!itemId) return true;
      used.add(itemId);
      const receipt = { itemId, stableId, early: true, saved: true, ...(words && { words }) } as const;
      aeReceipts = note(aeReceipts, receipt);
      return false;
    });
  const left = without(s.pendingUserMessages, (b, p) => b.ctx.itemId === p.stableId);
  const pendingUserMessages = without(
    left,
    (b, p) => {
      if (!byWords(p)) return false;
      const taken = aeReceipts.find((r) => r.itemId === b.ctx.itemId);
      return taken ? taken.stableId === p.stableId : readsAs(b, p, s.isNativeTerminalSession);
    },
    true,
  );
  return { pendingUserMessages, aeReceipts, used };
}

/** Whether a receipt is about a saved message whose bubble has made way for its item already. */
export function aeCameEarly(s: Shown, itemId: string, stableId?: string | null): boolean {
  const was = s.aeReceipts.find((r) => r.itemId === itemId);
  return was?.early === true && (!stableId || stableId === was.stableId);
}

/** Remember which message a receipt is about, so that a late answer or look adds no second one. */
export function aeNoteReceipt(s: Shown, itemId: string, stableId?: string | null): AeReceipt[] {
  const early = aeCameEarly(s, itemId, stableId);
  if (early && !stableId) return s.aeReceipts;
  const saved = early || s.pendingUserMessages.some((p) => p.aeHeld && p.stableId === stableId);
  return note(s.aeReceipts, {
    itemId,
    ...(stableId && { stableId }),
    ...(early && { early }),
    ...(saved && stableId && { saved }),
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
  if (!s.pendingUserMessages.some((p) => p.aeHeld)) return rule(s);
  const it = s.pendingUserMessages.find(isIt);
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

/**
 * A command's event names no message, so its words find the bubble: of two that read alike, an
 * ordinary one goes first, then one that is going in, then one that waits, but never while the
 * limit's card is open.
 */
export function aeAroundCommand<S extends Shown>(
  s: S,
  event: { itemId: string; name: string; arguments: string },
  rule: (s: S) => Partial<S>,
): Partial<S> {
  // While the limit's card waits, no saved line has gone in: a command then is someone else's.
  const waits = s.blocks.some(
    (b) =>
      b.type === "elicitation" &&
      b.status === "pending" &&
      b.elicitationId.startsWith(AE_HOLD_CARD_PREFIX),
  );
  const same = s.pendingUserMessages.filter(
    (p) =>
      !(waits && p.aeHeld?.state === "held") && isCommand(p, event.name, event.arguments),
  );
  const it = aeFirstOut(same);
  const patch = aeAroundHeld(s, (p) => p === it, rule);
  if (!it?.aeHeld) return patch;
  return { ...patch, aeReceipts: aeNoteWords(s, event.itemId, it) };
}

/** Remember that an item took the bubble `p` for its words. */
export const aeNoteWords = (
  { aeReceipts }: Pick<Shown, "aeReceipts">,
  itemId: string,
  p: PendingUserMessage | undefined,
): AeReceipt[] =>
  p?.aeHeld && p.stableId
    ? note(aeReceipts, { itemId, stableId: p.stableId, early: true, words: true, saved: true })
    : aeReceipts;

export const aeFirstOut = (same: PendingUserMessage[]): PendingUserMessage | undefined =>
  same.find((p) => !p.aeHeld) ?? same.find((p) => p.aeHeld?.state !== "held") ?? same[0];

/** What a read of the transcript still lacks will not come: it is not shown for ever. */
const notDue = (all: PendingUserMessage[], read: AeRead): PendingUserMessage[] =>
  all.filter(
    (p) =>
      p.aeHeld?.state !== "delivered" ||
      !read.due.has(p.tempId) ||
      (p.stableId !== undefined && read.typing.has(p.stableId)),
  );

const isDelivered = (p: PendingUserMessage): boolean => p.aeHeld?.state === "delivered";

/** What to remember when a read of the transcript begins. */
export const aeDue = (all: PendingUserMessage[]): ReadonlySet<string> =>
  new Set(all.filter(isDelivered).map((p) => p.tempId));

/** The saved bubbles after the whole transcript was read anew into `s.blocks`. */
export function aeAfterRead(s: Shown, read: AeRead): Partial<Patch> {
  if (!s.pendingUserMessages.some((p) => p.aeHeld)) return {};
  const { pendingUserMessages, aeReceipts } = settle(s, s.blocks, isDelivered);
  return { pendingUserMessages: notDue(pendingUserMessages, read), aeReceipts };
}

/**
 * The list after a reconnect found `items` that were committed meanwhile. The messages among them
 * (`sent`) that are not a saved one take the ordinary bubbles from the front.
 */
export function aeAfterRecovered(
  s: Shown,
  items: AnyBlock[],
  sent: AnyBlock[],
  read: AeRead,
): Partial<Patch> {
  const all = s.pendingUserMessages;
  if (!all.some((p) => p.aeHeld)) {
    return sent.length > 0 ? { pendingUserMessages: all.slice(sent.length) } : {};
  }
  const { pendingUserMessages: left, aeReceipts, used } = settle(s, items, () => true);
  const others = sent.filter((b) => !b.ctx.itemId || !used.has(b.ctx.itemId)).length;
  const ordinary = left.filter((p) => !p.aeHeld).slice(others);
  return { pendingUserMessages: notDue(aeWithHeld(left, ordinary), read), aeReceipts };
}

/** The list once the server answered a send with "saved", or with "I already have that one". */
export function aeAnswered(
  s: Shown,
  answer: PostEventResponse,
  stableId: string,
  bubble: PendingUserMessage,
): PendingUserMessage[] {
  const all = s.pendingUserMessages;
  const at = all.findIndex((p) => p.stableId === stableId || p.tempId === bubble.tempId);
  // Its receipt was faster than this answer.
  if (isIn(s, stableId)) return all.filter((_, i) => i !== at);
  if (answer.held) {
    const aeHeld: AeHeldBubble = { state: "held", lineId: answer.lineId ?? "" };
    if (at < 0) return [...all, { ...bubble, stableId, posted: true, aeHeld }];
    return all.map((p, i) =>
      i === at ? { ...p, stableId, posted: true, aeHeld: p.aeHeld ?? aeHeld } : p,
    );
  }
  // It went in at some time before. An ordinary chat clears it with the turn; a native one has no
  // such rule, so there it waits for its item, of whatever age.
  const went: Partial<PendingUserMessage> = s.isNativeTerminalSession
    ? { aeHeld: { state: "delivered", lineId: "", savedAt: 0 } }
    : {};
  return all.map((p, i) => (i === at && !p.aeHeld ? { ...p, stableId, posted: true, ...went } : p));
}

const sideLine = (p: PendingUserMessage) => /^\/(btw|side)\b/.test(textOf(p.content));

/** The chat after one look at the server; the same list when nothing changed. */
export function aeMergeHeld(
  s: Shown,
  look: AeHeldLook,
  newTempId: () => string,
  author: string | null,
): Patch {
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

  const marked = s.pendingUserMessages.flatMap((p): PendingUserMessage[] => {
    const line = lines.find((l) => isLine(p, l));
    if (line) {
      const aeHeld = { state: line.state, lineId: line.id, savedAt: line.saved_at };
      const { state, lineId, savedAt } = p.aeHeld ?? {};
      const same = state === aeHeld.state && lineId === aeHeld.lineId;
      return [same && savedAt === aeHeld.savedAt ? p : { ...p, posted: true, aeHeld }];
    }
    // Sent by this page, or answered after the server was asked: this look knows nothing of it.
    if (!p.aeHeld || isDelivered(p) || !look.asked.has(p.tempId)) return [p];
    // Declined: it leaves in the moment its words reach the message box.
    if (returned.has(p.aeHeld.lineId)) return [p];
    if (!p.stableId || !look.delivered.includes(p.stableId)) return [];
    return [{ ...p, aeHeld: { ...p.aeHeld, state: "delivered" } }];
  });
  // A side question is answered beside the chat and never gets an item in it.
  const inChat = marked.filter((p) => !isDelivered(p) || !sideLine(p));
  const settled = settle({ ...s, pendingUserMessages: inChat }, s.blocks, isDelivered);
  const { aeReceipts } = settled;
  const next = settled.pendingUserMessages.filter((p) => !p.aeHeld || !isIn(s, p.stableId));

  const gone = new Set(look.asked.values());
  let after = -1;
  for (const line of lines) {
    const at = next.findIndex((p) => isLine(p, line));
    if (at >= 0) {
      after = at;
      continue;
    }
    if (isIn(s, line.stable_id)) continue;
    if (gone.has(line.id)) continue; // it left while the server was asked; the next look decides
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
    const later = next.findIndex((p) => (p.createdAtS ?? 0) > (line.saved_at ?? Infinity));
    after = after >= 0 ? after + 1 : later >= 0 ? later : next.length;
    next.splice(after, 0, bubble);
  }
  const same =
    next.length === s.pendingUserMessages.length &&
    next.every((p, i) => p === s.pendingUserMessages[i]);
  return { pendingUserMessages: same ? s.pendingUserMessages : next, aeReceipts };
}
