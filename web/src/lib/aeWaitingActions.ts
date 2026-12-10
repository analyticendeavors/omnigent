// What the user does to a waiting item from the inbox or a card (omnigent-ae, 2026-12-10): the
// server only records it (explain, dismiss, an answer with `deliver: "client"`) and answers with
// the line the chat must read; that line goes into the chat through its own queue, so it keeps
// its place behind messages already waiting there. Every line ends with the item's marker, which
// lets the server tick the item once the chat has it and the client tick it while it is queued.

import { AeCardAnswerError, type AeWaitingItem, aeWaitingIsCard } from "@/lib/aeWaitingCards";
import { authenticatedFetch } from "@/lib/identity";

export type AeDismissReason = "already_done" | "not_needed" | "wrong_ask";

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
  if (item.id.startsWith("step:")) return { type: "step", value: aeStepIdOf(item) };
  if (!aeWaitingIsCard(item)) return null;
  return { type: "card", value: item.id };
}

/** Every marker an item can be answered by: a vote card also takes its tag's. */
export function aeItemMarkers(item: AeWaitingItem): AeMarker[] {
  const own = aeItemMarker(item);
  if (!own) return [];
  return item.kind === "vote" && item.tag ? [own, { type: "vote", value: item.tag }] : [own];
}

/** The markers a message carries. */
export function aeMarkersIn(text: string): AeMarker[] {
  return [...text.matchAll(MARKER_RE)].map((m) => ({
    type: m[1] as AeMarker["type"],
    value: m[2],
  }));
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

/**
 * Where an item's answer sits in its chat's queue, 1-based; null when no queued message carries
 * one of its markers. A failed send (`requiresRetry`) never counts: it may never go.
 */
export function aeQueuedPosition(
  item: AeWaitingItem,
  queued: readonly AeQueuedLike[],
): number | null {
  if (!item.session_id) return null;
  const markers = aeItemMarkers(item);
  if (markers.length === 0) return null;
  const own = queued.filter((m) => m.conversationId === item.session_id);
  const at = own.findIndex(
    (m) =>
      !m.requiresRetry &&
      aeMarkersIn(m.text).some((k) => markers.some((x) => x.type === k.type && x.value === k.value)),
  );
  return at === -1 ? null : at + 1;
}

/** The item a queued message answers, among the waiting items of its chat. */
export function aeQueuedAnswers(
  message: AeQueuedLike,
  items: readonly AeWaitingItem[] | undefined,
): AeWaitingItem | null {
  if (!items || message.requiresRetry) return null;
  const found = aeMarkersIn(message.text);
  if (found.length === 0) return null;
  return (
    items.find(
      (item) =>
        item.session_id === message.conversationId &&
        aeItemMarkers(item).some((x) => found.some((k) => k.type === x.type && k.value === x.value)),
    ) ?? null
  );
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

// ── the write routes ─────────────────────────────────────────────────────

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

const SETTLED_409 = "already answered or closed";
const AGENT_TAIL = / Tell the user\b.*$/s;

/** POST a write route and return the line the chat must read. */
async function postForLine(path: string, body: unknown, what: string): Promise<string> {
  const res = await authenticatedFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await readJson(res)) as {
    message?: unknown;
    error?: { message?: string };
    detail?: unknown;
  } | null;
  if (res.ok) {
    if (typeof json?.message === "string" && json.message.trim()) return json.message;
    throw new AeCardAnswerError(res.status, `The server sent no line for the chat; ${what} again.`);
  }
  const said = json?.error?.message ?? (typeof json?.detail === "string" ? json.detail : null);
  if (res.status === 409 && (!said || said.includes(SETTLED_409))) {
    throw new AeCardAnswerError(409, "Already answered", true);
  }
  throw new AeCardAnswerError(
    res.status,
    res.status === 404
      ? "This question is gone"
      : (said?.replace(AGENT_TAIL, "") ?? `Could not ${what} (${res.status}); try again.`),
  );
}

const cardPath = (cardId: string, action: string) =>
  `/v1/ae/cards/${encodeURIComponent(cardId)}/${action}`;

/** Answer a card and get its line back; the server posts nothing itself. */
export function answerAeCardForClient(cardId: string, answer: string): Promise<string> {
  return postForLine(cardPath(cardId, "answer"), { answer, deliver: "client" }, "send the answer");
}

/** Stamp the card's explain ask and get the line that asks the chat. */
export function explainAeCard(cardId: string): Promise<string> {
  return postForLine(cardPath(cardId, "explain"), {}, "ask the chat");
}

/** Settle a card as cleared by the user, with the reason. */
export function dismissAeCard(cardId: string, reason: AeDismissReason): Promise<string> {
  return postForLine(cardPath(cardId, "dismiss"), { reason }, "clear it");
}

/** Keep a step out of the list until its id or name changes. */
export function dismissAeStep(
  sessionId: string,
  stepId: string,
  reason: AeDismissReason,
): Promise<string> {
  return postForLine(
    "/v1/ae/steps/dismiss",
    { session_id: sessionId, step_id: stepId, reason },
    "clear it",
  );
}

/** Clear any waiting item; null for one that cannot be cleared (a merge, a stopped chat). */
export function dismissAeItem(
  item: AeWaitingItem,
  reason: AeDismissReason,
): Promise<string> | null {
  if (item.id.startsWith("step:")) {
    if (!item.session_id) return null;
    return dismissAeStep(item.session_id, aeStepIdOf(item), reason);
  }
  if (!aeWaitingIsCard(item)) return null;
  return dismissAeCard(item.id, reason);
}
