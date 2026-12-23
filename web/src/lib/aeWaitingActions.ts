// What the user does to a waiting item from the inbox or a card (omnigent-ae, 2026-12-10): the
// chat's line is built here, word for word as the server builds it, and queued in the chat with
// the server write beside it (see aeQueuedActions). Every line ends with the item's marker, which
// lets the client tick the item while the line is queued and the server once the chat has it.

import type { AeDismissReason } from "@/lib/aeQueuedActions";
import { type AeWaitingItem, aeIsStepId, aeWaitingIsCard } from "@/lib/aeWaitingCards";

export type { AeDismissReason } from "@/lib/aeQueuedActions";

/** The reason chips, in the order the row shows them. */
export const AE_DISMISS_REASONS: readonly { reason: AeDismissReason; label: string }[] = [
  { reason: "already_done", label: "Already done" },
  { reason: "not_needed", label: "Not needed" },
  { reason: "wrong_ask", label: "Ask was wrong" },
];

/** How long a cleared row can be brought back before its clear is sent. */
export const AE_UNDO_MS = 8_000;

/** The toast after a clear: "Cleared as already done; the chat is told". */
export function aeClearedText(reason: AeDismissReason): string {
  const label = AE_DISMISS_REASONS.find((r) => r.reason === reason)?.label ?? reason;
  return `Cleared as ${label.toLowerCase()}; the chat is told`;
}

export interface AeMarker {
  type: "card" | "vote" | "step";
  value: string;
}

const MARKER_RE = /\[(card|vote|step) ([^\]\s]+)\]/g;
// The server's rule: a marker counts only where it ends a line, outside quotes and fenced code.
const AT_LINE_END = /\[(card|vote|step) ([A-Za-z0-9_.:-]{1,64})\][ \t\r]*$/;
const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;

export function aeMarkerText(marker: AeMarker): string {
  return `[${marker.type} ${marker.value}]`;
}

/** A step's own id: `step_id`, else the tail of `step:<session>:<step id>`. */
export function aeStepIdOf(item: Pick<AeWaitingItem, "id" | "step_id" | "session_id">): string {
  if (item.step_id) return item.step_id;
  const prefix = `step:${item.session_id ?? ""}:`;
  return item.id.startsWith(prefix) ? item.id.slice(prefix.length) : item.id.slice(5);
}

/** The marker a line about this item ends with; null for a merge or a stopped chat. */
export function aeItemMarker(item: AeWaitingItem): AeMarker | null {
  if (aeIsStepId(item.id)) return { type: "step", value: aeStepIdOf(item) };
  if (!aeWaitingIsCard(item)) return null;
  return { type: "card", value: item.id };
}

/** Every marker an item can be answered by: a vote card also takes its tag's. */
export function aeItemMarkers(item: AeWaitingItem): AeMarker[] {
  const own = aeItemMarker(item);
  if (!own) return [];
  return item.kind === "vote" && item.tag ? [own, { type: "vote", value: item.tag }] : [own];
}

/** The markers a message carries: each one ending a line, outside quoted lines and code fences. */
export function aeMarkersIn(text: string): AeMarker[] {
  if (!text.includes("[")) return [];
  const found: AeMarker[] = [];
  let opened: { mark: string; indent: number } | null = null;
  for (const line of text.split("\n")) {
    const fence = FENCE.exec(line.replace(/\r$/, ""));
    if (opened) {
      // Closed only by the same character, at least as long, with nothing after it.
      if (
        fence &&
        fence[2].startsWith(opened.mark) &&
        !fence[3].trim() &&
        fence[1].length <= opened.indent + 3
      ) {
        opened = null;
      }
      continue;
    }
    // A backtick fence's info string holds no backtick, else it is inline code.
    if (fence && !(fence[2][0] === "`" && fence[3].includes("`"))) {
      opened = { mark: fence[2], indent: fence[1].length };
      continue;
    }
    if (line.trimStart().startsWith(">")) continue;
    const m = AT_LINE_END.exec(line);
    if (m) found.push({ type: m[1] as AeMarker["type"], value: m[2] });
  }
  return found;
}

/** The text with its marker at the end, added once. */
export function aeWithMarker(text: string, marker: AeMarker | null): string {
  if (!marker) return text;
  const tail = aeMarkerText(marker);
  const clean = text.trimEnd();
  return clean.includes(tail) ? clean : `${clean} ${tail}`;
}

/** The text without its markers, for a queued message's preview. */
export function aeStripMarkers(text: string): string {
  return text.replace(MARKER_RE, "").replace(/\s+$/, "");
}

/** What a queue tick needs of a queued message. */
export interface AeQueuedLike {
  conversationId: string;
  text: string;
  requiresRetry?: boolean;
}

/** How the lines that carry a marker but are not an answer start, as the server reads them. */
const ANSWER_LEAD = "Answer to your question ";
const EXPLAIN_LEAD = "Explain more about your question ";
const CLEARED_LEAD = "The user cleared ";
const NOTE_LEAD = "Still needed? ";
const KEPT_LEAD = "The user restored your question ";

type LineKind = "answer" | "explain" | "cleared" | "other";

function lineKind(text: string): LineKind {
  if (text.startsWith(EXPLAIN_LEAD)) return "explain";
  if (text.startsWith(CLEARED_LEAD)) return "cleared";
  if (text.startsWith(NOTE_LEAD) || text.startsWith(KEPT_LEAD)) return "other";
  return "answer";
}

function carries(item: AeWaitingItem, text: string): boolean {
  const markers = aeItemMarkers(item);
  return aeMarkersIn(text).some((k) =>
    markers.some((x) => x.type === k.type && x.value === k.value),
  );
}

/**
 * Whether *text* is the owner's own words carrying this item's marker, as a pasted vote line is. A
 * line the cards write (an answer, an explain ask, a clear) already says what it does, so it is not.
 */
export function aeNamesItem(item: AeWaitingItem, text: string): boolean {
  const said = text.trimStart();
  return !said.startsWith(ANSWER_LEAD) && lineKind(said) === "answer" && carries(item, text);
}

/** The chat's queued messages that can still go: same chat, not waiting on a Retry. */
function eligible(item: AeWaitingItem, queued: readonly AeQueuedLike[]): AeQueuedLike[] {
  return queued.filter((m) => m.conversationId === item.session_id && !m.requiresRetry);
}

/**
 * Where an item's answer sits in its chat's queue, 1-based over the messages that can still go;
 * null when none of them answers it. A failed send (`requiresRetry`) never counts: it may never go.
 */
export function aeQueuedPosition(
  item: AeWaitingItem,
  queued: readonly AeQueuedLike[],
): number | null {
  if (!item.session_id || aeItemMarkers(item).length === 0) return null;
  const own = eligible(item, queued);
  const at = own.findIndex((m) => lineKind(m.text) === "answer" && carries(item, m.text));
  return at === -1 ? null : at + 1;
}

/**
 * Whether an answer of this item waits in its chat's queue for Retry after a failed send. Only
 * the card's own display counts it; `aeQueuedPosition` and the holds leave such a line out.
 */
export function aeQueuedRetry(item: AeWaitingItem, queued: readonly AeQueuedLike[]): boolean {
  if (!item.session_id || aeItemMarkers(item).length === 0) return false;
  return queued.some(
    (m) =>
      m.conversationId === item.session_id &&
      m.requiresRetry === true &&
      lineKind(m.text) === "answer" &&
      carries(item, m.text),
  );
}

/** Whether a clear of this item waits in its chat's queue (its row is hidden meanwhile). */
export function aeQueuedClear(item: AeWaitingItem, queued: readonly AeQueuedLike[]): boolean {
  if (!item.session_id) return false;
  return eligible(item, queued).some(
    (m) => lineKind(m.text) === "cleared" && carries(item, m.text),
  );
}

/** Whether an Explain more for this card waits in its chat's queue. */
export function aeQueuedExplain(item: AeWaitingItem, queued: readonly AeQueuedLike[]): boolean {
  if (!item.session_id) return false;
  return eligible(item, queued).some(
    (m) => lineKind(m.text) === "explain" && carries(item, m.text),
  );
}

/** The item a queued message answers, among the waiting items of its chat. */
export function aeQueuedAnswers(
  message: AeQueuedLike,
  items: readonly AeWaitingItem[] | undefined,
): AeWaitingItem | null {
  if (!items || message.requiresRetry || lineKind(message.text) !== "answer") return null;
  if (aeMarkersIn(message.text).length === 0) return null;
  return (
    items.find(
      (item) => item.session_id === message.conversationId && carries(item, message.text),
    ) ?? null
  );
}

// Unicode format characters (category Cf) that can hide words from a reader.
const FORMAT_CHARS =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;

/** The text without invisible format characters, so what is copied is what is shown. */
export function aeStripFormatChars(text: string): string {
  return text.replace(FORMAT_CHARS, "");
}

/** "1st", "2nd", "3rd", "11th". */
export function aeOrdinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

/** The short name a queued message's chip shows: "answers: <name>". */
export function aeAnswerName(item: AeWaitingItem): string {
  const words = item.text.split("? ")[0].replace(/\?$/, "").trim();
  const name = words.length > 40 ? `${words.slice(0, 39)}…` : words;
  return item.kind === "vote" ? `${name} vote` : name;
}

/** The line a Done or a results paste on a plain step sends. */
export function aeStepDoneLine(item: AeWaitingItem, pasted = ""): string {
  const body = pasted.trim();
  const line = `Done: ${item.text}.${body ? ` ${body}` : ""}`;
  return aeWithMarker(line, aeItemMarker(item));
}

// ── the chat's lines, as the server words them ──────────────────────────

/** The text in double quotes, a backslash or a quote inside escaped, as the server quotes it. */
export function aeQuoted(text: string): string {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** The words a clear's reason reads as in the chat's line. */
const REASON_WORDS: Record<AeDismissReason, string> = {
  already_done: "already done",
  not_needed: "not needed",
  wrong_ask: "the ask was wrong",
};

/**
 * "Answer to your question "<q>": <answer> [card <id>]". An answer over several lines takes the
 * marker on a line of its own, since a marker ending a quoted (`>`) last line would not count.
 */
export function aeAnswerLine(item: AeWaitingItem, answer: string): string {
  const gap = answer.includes("\n") ? "\n" : " ";
  return `${ANSWER_LEAD}${aeQuoted(item.text)}: ${answer}${gap}[card ${item.id}]`;
}

/** The Explain more line, which asks the chat to file the question again with more words. */
export function aeExplainLine(item: AeWaitingItem): string {
  return (
    `Explain more about your question ${aeQuoted(item.text)}: the user asked from the card. ` +
    `File it again with ask_later with more words, then close this one with close_card. ` +
    `[card ${item.id}]`
  );
}

/** The line a cleared card sends. */
export function aeCardClearedLine(item: AeWaitingItem, reason: AeDismissReason): string {
  return `The user cleared your question ${aeQuoted(item.text)}: ${REASON_WORDS[reason]}. [card ${item.id}]`;
}

/** The line a cleared step sends. */
export function aeStepClearedLine(name: string, stepId: string, reason: AeDismissReason): string {
  return (
    `The user cleared the step ${aeQuoted(name)}: ${REASON_WORDS[reason]}. ` +
    `Mark it done or dropped in set_progress. [step ${stepId}]`
  );
}

/** Whether a clear can be sent for this item: never for a merge or a stopped chat. */
export function aeCanClear(item: AeWaitingItem): boolean {
  if (!item.session_id) return false;
  return aeIsStepId(item.id) || aeWaitingIsCard(item);
}
