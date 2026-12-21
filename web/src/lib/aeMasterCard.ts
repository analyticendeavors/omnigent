// The master chat's question card (omnigent-ae, 2026-11-29). The server builds the whole pop-up,
// card data included, and records a pick only when the pending pop-up's message and schema equal
// the ones it built (`ae_omni_policies.owner_confirm`). So the data read here is the server's
// own, and this parser still refuses anything that is not exactly its shape: a pop-up from
// another tool server that borrows the key must not borrow the look, and a card whose parts
// disagree must not be drawn at all. `null` means "draw today's plain card".
//
// Kept out of the component files (the thin-fork rule): a constant two files share lives here.

import { useContext, useSyncExternalStore } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { AE_MASTER_CHAT_QUERY_KEY, readAeMasterChatId } from "@/lib/aeMasterChat";
import { subscribeToQueryKeys } from "@/lib/aeQueryCacheSubscribe";
import { AE_MCP_TOOL_NAME } from "@/lib/aeChoiceCard";
import { aeSafeReading } from "@/lib/aeSafeReading";
import { AE_TYPED_FIELD, AE_TYPED_MAX, aeIsTypedProp, aeTypedAnswered } from "@/lib/aeTypedAnswer";

/** The key of the card's data inside the pop-up's `requestedSchema`. */
export const AE_CARD_KEY = "x-ae-card";
/** The field the pop-up's tiles answer; the ask card may carry the typed answer beside it. */
export const AE_CARD_FIELD = "choice";
/** The words a recommended choice's value ends with; the tile shows a tag instead. */
export const AE_RECOMMENDS_SUFFIX = " (the session recommends)";
export const AE_CARD_MAX_CHOICES = 4;
/** Progress pips are drawn for up to this many questions. */
export const AE_CARD_MAX_PIPS = 12;

/** A session id is exactly 32 lowercase hex characters: a link built from it cannot carry a query. */
const SESSION_ID = /^[0-9a-f]{32}$/;

const CAPS = {
  title: 80,
  topic: 80,
  question: 400,
  label: 120,
  means: 200,
  quote: 240,
  footer: 40,
  waited: 40,
  ref: 8,
  value: 200,
  finishedLine: 100,
} as const;

export interface AeCardChoice {
  value: string;
  n: number;
  label: string;
  means: string | null;
  recommended: boolean;
}

export const AE_CARD_READING_NOTE =
  "This question comes with text to read first. Open the session to read it.";
/** The most a reading holds, in code points; `question_shape.READING_CAP` is the server's copy. */
export const AE_CARD_READING_CAP = 4000;
export const AE_CARD_READING_LABEL = "Written by the session, not checked";

// Control, format, line and paragraph separators, unassigned, private-use and surrogate
// characters (tab and line feed pass), plus the letters and selectors that draw as nothing.
const INVISIBLE = new RegExp(
  String.raw`[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cn}\p{Co}\p{Cs}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u3164\uffa0\ufe00-\ufe0e\u{e0100}-\u{e01ef}]`,
  "u",
);

// U+FE0F is honest only right after a symbol (an emoji); a space other than U+0020 directly
// between two letters draws about one pixel wide and splits a word the server compares.
const STRAY_SELECTOR = /(?<!\p{So})\ufe0f/u;
const SPACE_IN_WORD = /(?<=[\p{L}])[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000](?=[\p{L}])/u;

/** Whether a reading holds no invisible or direction character: the server refuses these first; this is the second lock. */
export function aeReadingShowable(value: string): boolean {
  // The two patterns see the value as it is, tabs and line breaks included, as the server does.
  const shown = value.replace(/[\t\n]/g, "");
  return !INVISIBLE.test(shown) && !STRAY_SELECTOR.test(value) && !SPACE_IN_WORD.test(value);
}

export interface AeQuestionCardData {
  ref: string;
  position: number;
  total: number;
  session: { id: string; title: string };
  waited: string;
  topic: string | null;
  quote: string | null;
  question: string;
  /** The session's own text above its question, drawn plain; null when none was carried. */
  reading: string | null;
  /** The server checked the reading strictly: draw it with safe formatting, not plain. */
  readingFormatted: boolean;
  /** The question came with text to read first that this card could not carry. */
  hasReading: boolean;
  choices: AeCardChoice[];
  skip: { value: string; label: string };
  stop: { value: string; label: string };
}

type Obj = Record<string, unknown>;

/** A card's `reading`: null when absent, undefined when it must refuse the card. */
function readingOf(card: Obj): string | null | undefined {
  if (!("reading" in card)) return null;
  const reading = text(card.reading, AE_CARD_READING_CAP);
  return reading !== null && aeReadingShowable(reading) ? reading : undefined;
}

export function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The object when it has exactly these keys (required ones and any of the optional), else null. */
export function exact(value: unknown, required: string[], optional: string[] = []): Obj | null {
  if (!isObj(value)) return null;
  const allowed = new Set([...required, ...optional]);
  if (Object.keys(value).some((key) => !allowed.has(key))) return null;
  return required.every((key) => key in value) ? value : null;
}

/** A string of 1 to `cap` characters (code points, as the server counts them), else null. */
export function text(value: unknown, cap: number): string | null {
  if (typeof value !== "string" || value === "") return null;
  return Array.from(value).length <= cap ? value : null;
}

export function whole(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function parseChoice(raw: unknown, index: number): AeCardChoice | null {
  const c = exact(raw, ["value", "n", "label", "recommended"], ["means"]);
  if (!c) return null;
  const value = text(c.value, CAPS.value);
  const label = text(c.label, CAPS.label);
  const n = whole(c.n);
  if (!value || !label || n !== index + 1 || typeof c.recommended !== "boolean") return null;
  if (value !== `${n}. ${label}${c.recommended ? AE_RECOMMENDS_SUFFIX : ""}`) return null;
  let means: string | null = null;
  if ("means" in c) {
    means = text(c.means, CAPS.means);
    if (means === null) return null;
  }
  return { value, n, label, means, recommended: c.recommended };
}

export function parseFooter(raw: unknown): { value: string; label: string } | null {
  const f = exact(raw, ["value", "label"]);
  const value = f && text(f.value, CAPS.value);
  const label = f && text(f.label, CAPS.footer);
  return value && label ? { value, label } : null;
}

/**
 * The question card in a pop-up's `requestedSchema`, or null unless every rule holds: the
 * version, kind and field types; position within total; a session id the app links to; one to
 * four choices whose numbers, labels and values agree with the schema's own enum; at most one
 * recommended; Skip and Stop as the last two enum values; every string within its cap; no
 * unknown key.
 */
export function aeMasterCardOf(
  requestedSchema: Record<string, unknown> | null | undefined,
): AeQuestionCardData | null {
  if (!requestedSchema || !(AE_CARD_KEY in requestedSchema)) return null;
  const card = exact(
    requestedSchema[AE_CARD_KEY],
    [
      "v",
      "kind",
      "ref",
      "position",
      "total",
      "session",
      "waited",
      "question",
      "choices",
      "skip",
      "stop",
    ],
    ["topic", "quote", "has_reading", "reading", "reading_format"],
  );
  if (!card || card.v !== 1 || card.kind !== "question") return null;
  const reading = readingOf(card);
  if (reading === undefined || (reading !== null && "has_reading" in card)) return null;
  // Only the one value the server sets, and only with a reading to draw: anything else, and
  // the whole card falls back to the ordinary pop-up.
  if ("reading_format" in card && (reading === null || card.reading_format !== "markdown")) {
    return null;
  }
  const ref = text(card.ref, CAPS.ref);
  const position = whole(card.position);
  const total = whole(card.total);
  const waited = text(card.waited, CAPS.waited);
  const question = text(card.question, CAPS.question);
  if (!ref || position === null || total === null || !waited || !question) return null;
  if (position < 1 || position > total) return null;
  const session = exact(card.session, ["id", "title"]);
  const sessionId = session && text(session.id, 64);
  const title = session && text(session.title, CAPS.title);
  if (!sessionId || !title || !SESSION_ID.test(sessionId)) return null;
  let topic: string | null = null;
  if ("topic" in card && (topic = text(card.topic, CAPS.topic)) === null) return null;
  let quote: string | null = null;
  if ("quote" in card && (quote = text(card.quote, CAPS.quote)) === null) return null;
  if (!Array.isArray(card.choices)) return null;
  if (card.choices.length < 1 || card.choices.length > AE_CARD_MAX_CHOICES) return null;
  const choices: AeCardChoice[] = [];
  for (const [i, raw] of card.choices.entries()) {
    const choice = parseChoice(raw, i);
    if (!choice) return null;
    choices.push(choice);
  }
  if (choices.filter((c) => c.recommended).length > 1) return null;
  const skip = parseFooter(card.skip);
  const stop = parseFooter(card.stop);
  if (!skip || !stop) return null;
  // The schema the pop-up itself offers must list exactly these values, in this order.
  const props = requestedSchema.properties;
  const field = isObj(props) ? props[AE_CARD_FIELD] : null;
  const offered = isObj(field) && field.type === "string" ? field.enum : null;
  const expected = [...choices.map((c) => c.value), skip.value, stop.value];
  if (!Array.isArray(offered) || offered.length !== expected.length) return null;
  if (!expected.every((value, i) => offered[i] === value)) return null;
  return {
    ref,
    position,
    total,
    session: { id: sessionId, title },
    waited,
    topic,
    quote,
    question,
    reading,
    readingFormatted: card.reading_format === "markdown" && aeSafeReading(reading ?? ""),
    // Only the server's exact `true` draws the fixed sentence.
    hasReading: card.has_reading === true,
    choices,
    skip,
    stop,
  };
}

export type AeAnsweredKind = "pick" | "skip" | "stop" | "dismissed" | "expired" | "elsewhere";

/**
 * What an answered card says, never that anything was sent or delivered (only the server's
 * delivery knows that). `kind` tells the card whether anybody actually picked a choice.
 */
export function aeAnsweredLine(
  card: AeQuestionCardData,
  response: { action: string; reason?: string; content?: Record<string, unknown> | null },
): { text: string; kind: AeAnsweredKind } {
  if (response.action === "decline" || response.action === "cancel")
    return { text: "Dismissed", kind: "dismissed" };
  if (response.action === "auto_resolved")
    return response.reason === "unanswered"
      ? { text: "Expired, not answered", kind: "expired" }
      : { text: "Closed elsewhere", kind: "elsewhere" };
  const picked = response.content?.[AE_CARD_FIELD];
  if (picked === card.skip.value) return { text: "Skipped", kind: "skip" };
  if (picked === card.stop.value) return { text: "Stopped here", kind: "stop" };
  const choice = card.choices.find((c) => c.value === picked);
  return choice
    ? { text: `You picked "${choice.label}"`, kind: "pick" }
    : { text: "Closed elsewhere", kind: "elsewhere" };
}

/**
 * The master chat's id from the query cache, or null with no cache (a test, a bare page). It
 * follows the cache the sidebar row fills and never fetches; unlike `useAeMasterChatId` it does
 * not need a provider, because cards render in places without one. It wakes only for that
 * query: another query is added during the render that creates it, and a listener woken then,
 * in the pass that first read the id, makes React warn about an update during a render.
 */
export function useAeMasterChatIdIfCached(): string | null {
  const client = useContext(QueryClientContext);
  return useSyncExternalStore(
    (notify) =>
      client ? subscribeToQueryKeys(client, [AE_MASTER_CHAT_QUERY_KEY], notify) : () => {},
    () => (client ? readAeMasterChatId(client) : null),
    () => null,
  );
}

/**
 * The card to draw for this pop-up, or null for today's plain card. It draws only for a pop-up
 * that belongs to the owner's registered master chat (the card's own conversation is the one the
 * server registered) and never for a prompt mirrored from another session. Anywhere else the
 * same data is just a pop-up another tool server made.
 */
export function useAeMasterCard(
  requestedSchema: Record<string, unknown> | null | undefined,
  conversationId: string | null | undefined,
  mirrored: boolean,
  toolName?: string | null,
): AeQuestionCardData | null {
  const masterId = useAeMasterChatIdIfCached();
  if (mirrored || !conversationId || conversationId !== masterId) return null;
  if (toolName && toolName !== AE_MCP_TOOL_NAME) return null; // another server's key is no card
  return aeMasterCardOf(requestedSchema);
}

// The finished-sessions list card (2026-11-29). Same trust model as the question card: the server
// builds the pop-up and checks what closes; this parser draws it only when every part agrees.

export const AE_FINISHED_MAX_ROWS = 12;
export type AeFinishedStatus = "review" | "working" | "blocked" | "parked";
const FINISHED_STATUSES: readonly string[] = ["review", "working", "blocked", "parked"];
const PR_STATES: readonly string[] = ["merged", "open", "closed"];

export interface AeFinishedRow {
  key: string;
  n: number;
  session: { id: string; title: string };
  status: AeFinishedStatus;
  age: string;
  ticked: boolean;
  pr: { number: number; more: number; state: "merged" | "open" | "closed" } | null;
  /** A pull request is tracked but its state could not be read; never starts ticked. */
  prUnknown: boolean;
  line: string | null;
}

export interface AeFinishedCardData {
  ref: string;
  total: number;
  more: number;
  rows: AeFinishedRow[];
  /** `only`: a spoken "close X", one named session whatever its status. */
  mode: "only" | null;
  close: { value: string; label: string };
  leave: { value: string; label: string };
  stop: { value: string; label: string };
}

function parseFinishedRow(raw: unknown, index: number): AeFinishedRow | null {
  const r = exact(
    raw,
    ["key", "n", "session", "status", "age", "ticked"],
    ["pr", "pr_unknown", "line"],
  );
  if (!r) return null;
  const n = whole(r.n);
  const age = text(r.age, CAPS.waited);
  if (n !== index + 1 || r.key !== `s${n}` || !age || typeof r.ticked !== "boolean") return null;
  if (typeof r.status !== "string" || !FINISHED_STATUSES.includes(r.status)) return null;
  const session = exact(r.session, ["id", "title"]);
  const id = session && text(session.id, 64);
  const title = session && text(session.title, CAPS.title);
  if (!id || !title || !SESSION_ID.test(id)) return null;
  let pr: AeFinishedRow["pr"] = null;
  if ("pr" in r) {
    const p = exact(r.pr, ["number", "more", "state"]);
    const number = p && whole(p.number);
    const more = p && whole(p.more);
    if (!p || !number || number < 1 || more === null || more < 0) return null;
    if (typeof p.state !== "string" || !PR_STATES.includes(p.state)) return null;
    pr = { number, more, state: p.state as "merged" | "open" | "closed" };
  }
  let prUnknown = false;
  if ("pr_unknown" in r) {
    // Only `true` is a value, it excludes a chip, and an unknown state is never ticked.
    if (r.pr_unknown !== true || pr !== null || r.ticked) return null;
    prUnknown = true;
  }
  let line: string | null = null;
  if ("line" in r && (line = text(r.line, CAPS.finishedLine)) === null) return null;
  return {
    key: `s${n}`,
    n,
    session: { id, title },
    status: r.status as AeFinishedStatus,
    age,
    ticked: r.ticked,
    pr,
    prUnknown,
    line,
  };
}

/**
 * The finished list in a pop-up's `requestedSchema`, or null unless every rule holds: version and
 * kind; one to twelve rows numbered from 1 whose keys, ids, status, chip and line pass; the
 * schema's own properties are exactly `choice` plus one boolean per row whose default is the
 * row's tick; and Close, Leave and Stop are the enum's values in that order.
 */
export function aeFinishedCardOf(
  requestedSchema: Record<string, unknown> | null | undefined,
): AeFinishedCardData | null {
  if (!requestedSchema || !(AE_CARD_KEY in requestedSchema)) return null;
  const card = exact(
    requestedSchema[AE_CARD_KEY],
    ["v", "kind", "ref", "total", "more", "rows", "close", "leave", "stop"],
    ["mode"],
  );
  if (!card || card.v !== 1 || card.kind !== "finished") return null;
  if ("mode" in card && card.mode !== "only") return null;
  const ref = text(card.ref, CAPS.ref);
  const total = whole(card.total);
  const more = whole(card.more);
  if (!ref || total === null || more === null || more < 0) return null;
  if (!Array.isArray(card.rows) || card.rows.length < 1) return null;
  if (card.rows.length > AE_FINISHED_MAX_ROWS || card.rows.length !== total) return null;
  const rows: AeFinishedRow[] = [];
  for (const [i, raw] of card.rows.entries()) {
    const row = parseFinishedRow(raw, i);
    if (!row) return null;
    rows.push(row);
  }
  if (new Set(rows.map((r) => r.session.id)).size !== rows.length) return null;
  const close = parseFooter(card.close);
  const leave = parseFooter(card.leave);
  const stop = parseFooter(card.stop);
  if (!close || !leave || !stop) return null;
  const props = requestedSchema.properties;
  if (!isObj(props) || Object.keys(props).length !== rows.length + 1) return null;
  for (const row of rows) {
    const field = props[row.key];
    if (!isObj(field) || field.type !== "boolean" || field.default !== row.ticked) return null;
  }
  const choice = props[AE_CARD_FIELD];
  const offered = isObj(choice) && choice.type === "string" ? choice.enum : null;
  const expected = [close.value, leave.value, stop.value];
  if (!Array.isArray(offered) || offered.length !== expected.length) return null;
  if (!expected.every((value, i) => offered[i] === value)) return null;
  const mode = card.mode === "only" ? "only" : null;
  return { ref, total, more, rows, mode, close, leave, stop };
}

/** The answered finished list, in one line, from what the pop-up recorded. */
export function aeFinishedAnsweredLine(
  card: AeFinishedCardData,
  response: { action: string; reason?: string; content?: Record<string, unknown> | null },
): { text: string; kind: AeAnsweredKind } {
  if (response.action === "decline" || response.action === "cancel")
    return { text: "Dismissed", kind: "dismissed" };
  if (response.action === "auto_resolved")
    return response.reason === "unanswered"
      ? { text: "Expired, not answered", kind: "expired" }
      : { text: "Closed elsewhere", kind: "elsewhere" };
  const picked = response.content?.[AE_CARD_FIELD];
  if (picked === card.leave.value) return { text: "Left all open", kind: "skip" };
  if (picked === card.stop.value) return { text: "Stopped here", kind: "stop" };
  if (picked !== card.close.value) return { text: "Closed elsewhere", kind: "elsewhere" };
  const ticked = card.rows.filter((r) => response.content?.[r.key] === true).length;
  return { text: `You picked "Close ${ticked} ticked"`, kind: "pick" };
}

/** The finished list to draw for this pop-up, under the same master chat rules as the question card. */
export function useAeFinishedCard(
  requestedSchema: Record<string, unknown> | null | undefined,
  conversationId: string | null | undefined,
  mirrored: boolean,
): AeFinishedCardData | null {
  const masterId = useAeMasterChatIdIfCached();
  if (mirrored || !conversationId || conversationId !== masterId) return null;
  return aeFinishedCardOf(requestedSchema);
}

// The master chat's own ask card (2026-11-29, patch 0477). Unlike the two cards above, the server
// checks nothing here: the master chat agent wrote these words and the tool only builds the shape
// (`ae_omni_policies.ask_card`). So the parser is strict the other way round: it refuses a ref,
// a place in a walk, "The session recommends", and any card whose parts disagree, and the card
// says in a fixed line that nothing was checked.

/** The way out of an ask that is not a walk. Fixed here: the data cannot reword it. */
export const AE_ASK_NOT_NOW = "Not now, nothing is sent";
/** The line under the ask card's header. Fixed here, never from the data. */
export const AE_ASK_NOTICE = "Written by the master chat, not checked by the server";
const ASK_RECOMMENDED = " (Recommended)";
const ASK_CAPS = { label: 80, means: 200, question: 400, title: 80 } as const;

export interface AeAskChoice {
  value: string;
  label: string;
  means: string | null;
  recommended: boolean;
  relay: boolean;
}

export interface AeAskCardData {
  question: string;
  /** The master chat's own text above its question, drawn as markdown; null when none. */
  reading: string | null;
  choices: AeAskChoice[];
  session: { id: string; title: string } | null;
  waited: string | null;
  /** In a walk: Skip and Stop; otherwise null and `notNow` is set. */
  skip: { value: string; label: string } | null;
  stop: { value: string; label: string } | null;
  notNow: { value: string; label: string } | null;
  /** The pop-up takes the owner's own words as its answer, so the card has the reply box. */
  typed: boolean;
}

/**
 * Whether the pop-up's fields are the choice alone (false) or the choice beside the tool's typed
 * field, neither required (true). The typed field must be exactly what the tool declares, since the
 * reply box holds words to its own cap and to no other rule. Null for anything else: the plain
 * pop-up draws those.
 */
function askTakesWords(schema: Record<string, unknown>, props: Obj): boolean | null {
  const others = Object.keys(props).filter((name) => name !== AE_CARD_FIELD);
  if (others.length === 0) return false;
  const typed = exact(props[AE_TYPED_FIELD], ["type", "title", "maxLength"]);
  if (others.length !== 1 || !typed || typed.maxLength !== AE_TYPED_MAX) return null;
  if (Array.isArray(schema.required) ? schema.required.length > 0 : schema.required) return null;
  return aeIsTypedProp(AE_TYPED_FIELD, typed, false) ? true : null;
}

function parseAskChoice(raw: unknown): AeAskChoice | null {
  const c = exact(raw, ["value", "label", "recommended"], ["means", "relay"]);
  if (!c) return null;
  const label = text(c.label, ASK_CAPS.label);
  if (!label || typeof c.recommended !== "boolean") return null;
  if (c.value !== `${label}${c.recommended ? ASK_RECOMMENDED : ""}`) return null;
  let means: string | null = null;
  if ("means" in c && (means = text(c.means, ASK_CAPS.means)) === null) return null;
  if ("relay" in c && c.relay !== true) return null;
  const relay = "relay" in c;
  if (relay && means !== null) return null; // a relay tile's line is the tool's, never prose
  return { value: c.value as string, label, means, recommended: c.recommended, relay };
}

/**
 * The ask card in a pop-up's `requestedSchema`, or null unless every rule holds: the version and
 * kind; exactly the allowed keys (so no `ref`, no `position`, no `topic`); one to four choices
 * whose values are the label or the label plus " (Recommended)"; at most one recommended and only
 * the first; `relay` and `waited` only with a session, `waited` only in a walk; either Skip and
 * Stop (a walk) or the one fixed Not now button; every string within its cap; and the schema's own
 * enum listing exactly the choices then the footer values. The one field allowed beside the choice
 * is the typed answer (2026-12-21), which gives the card its reply box.
 */
export function aeAskCardOf(
  requestedSchema: Record<string, unknown> | null | undefined,
): AeAskCardData | null {
  if (!requestedSchema || !(AE_CARD_KEY in requestedSchema)) return null;
  const card = exact(
    requestedSchema[AE_CARD_KEY],
    ["v", "kind", "question", "choices"],
    ["session", "waited", "skip", "stop", "notnow", "reading"],
  );
  if (!card || card.v !== 1 || card.kind !== "ask") return null;
  const reading = readingOf(card);
  if (reading === undefined) return null;
  const question = text(card.question, ASK_CAPS.question);
  if (!question || !Array.isArray(card.choices)) return null;
  if (card.choices.length < 1 || card.choices.length > AE_CARD_MAX_CHOICES) return null;
  const choices: AeAskChoice[] = [];
  for (const raw of card.choices) {
    const choice = parseAskChoice(raw);
    if (!choice) return null;
    choices.push(choice);
  }
  if (choices.some((c, i) => c.recommended && i !== 0)) return null;
  if (new Set(choices.map((c) => c.value)).size !== choices.length) return null;
  let session: AeAskCardData["session"] = null;
  if ("session" in card) {
    const s = exact(card.session, ["id", "title"]);
    const id = s && text(s.id, 64);
    const title = s && text(s.title, ASK_CAPS.title);
    if (!id || !title || !SESSION_ID.test(id)) return null;
    session = { id, title };
  }
  if (!session && choices.some((c) => c.relay)) return null;
  const walk = "skip" in card || "stop" in card;
  if (walk === "notnow" in card) return null; // exactly one of a walk's footers or Not now
  let skip: AeAskCardData["skip"] = null;
  let stop: AeAskCardData["stop"] = null;
  let notNow: AeAskCardData["notNow"] = null;
  if (walk) {
    skip = parseFooter(card.skip);
    stop = parseFooter(card.stop);
    if (!skip || !stop) return null;
  } else {
    notNow = parseFooter(card.notnow);
    if (!notNow || notNow.value !== AE_ASK_NOT_NOW || notNow.label !== AE_ASK_NOT_NOW) return null;
  }
  let waited: string | null = null;
  if ("waited" in card) {
    if (!session || !walk) return null;
    if ((waited = text(card.waited, CAPS.waited)) === null) return null;
  }
  const props = requestedSchema.properties;
  const field = isObj(props) ? props[AE_CARD_FIELD] : null;
  const offered = isObj(field) && field.type === "string" ? field.enum : null;
  const footers = walk ? [skip?.value, stop?.value] : [notNow?.value];
  const expected = [...choices.map((c) => c.value), ...footers];
  if (!Array.isArray(offered) || offered.length !== expected.length) return null;
  if (!expected.every((value, i) => offered[i] === value)) return null;
  const typed = isObj(props) ? askTakesWords(requestedSchema, props) : null;
  if (typed === null) return null;
  return { question, reading, choices, session, waited, skip, stop, notNow, typed };
}

/** The answered ask card in one line. It never says sent: only the tool knows what it posted. */
export function aeAskAnsweredLine(
  card: AeAskCardData,
  response: { action: string; reason?: string; content?: Record<string, unknown> | null },
): { text: string; kind: AeAnsweredKind } {
  if (response.action === "decline" || response.action === "cancel")
    return { text: "Dismissed", kind: "dismissed" };
  if (response.action === "auto_resolved")
    return response.reason === "unanswered"
      ? { text: "Expired, not answered", kind: "expired" }
      : { text: "Closed elsewhere", kind: "elsewhere" };
  const picked = response.content?.[AE_CARD_FIELD] ?? "";
  // The tool refuses a pick sent with words, so the line names neither.
  if (picked !== "" && aeTypedAnswered("", response, "answer"))
    return { text: "Closed elsewhere", kind: "elsewhere" };
  if (card.skip && picked === card.skip.value) return { text: "Skipped", kind: "skip" };
  if (card.stop && picked === card.stop.value) return { text: "Stopped here", kind: "stop" };
  if (card.notNow && picked === card.notNow.value) return { text: "Not now", kind: "dismissed" };
  // The tool also takes the recommended choice's bare label.
  const choice = card.choices.find((c) => c.value === picked || c.label === picked);
  if (choice) return { text: `You picked "${choice.label}"`, kind: "pick" };
  // No id: it only finds the words of a decline, and those returned above.
  const said = aeTypedAnswered("", response, card.typed ? "answer" : undefined);
  return said ? { text: said, kind: "pick" } : { text: "Closed elsewhere", kind: "elsewhere" };
}

/** The ask card to draw for this pop-up, under the same master chat rules as the other cards. */
export function useAeAskCard(
  requestedSchema: Record<string, unknown> | null | undefined,
  conversationId: string | null | undefined,
  mirrored: boolean,
  toolName?: string | null,
): AeAskCardData | null {
  const masterId = useAeMasterChatIdIfCached();
  if (mirrored || !conversationId || conversationId !== masterId) return null;
  if (toolName && toolName !== AE_MCP_TOOL_NAME) return null;
  return aeAskCardOf(requestedSchema);
}

// The master chat's queue card (2026-11-30, patch 0478). The `go_through` tool builds it from the
// server's read-only queue answer and no ticket stands behind it: the server checks nothing, the
// pick only decides where the run starts, and Not now sends nothing. So the parser is as strict
// as the ask card's: no ref, no ticket, no Reject, fixed button words, counts that add up, names
// capped, and reasons only from the tool's own list of words.

export const AE_QUEUE_START_QUESTIONS = "Start with the questions";
export const AE_QUEUE_START_FINISHED = "Start with the finished ones";
export const AE_QUEUE_NOT_NOW = "Not now";
/** The line under the queue card's header. Fixed here, never from the data. */
export const AE_QUEUE_NOTICE =
  "Nothing is checked here. Your pick only chooses where the run starts.";
export const AE_QUEUE_NAMES_PER_ROW = 3;
const QUEUE_REASONS = new Set([
  "a tool permission",
  "a plan approval",
  "a command approval",
  "an MCP form",
  "a multi-select question",
  "several questions in one pop-up",
  "a question with no options",
  "nothing any more",
  "an option the pop-up cannot show whole",
  "marked blocked",
  "an open gate",
  "a helper waits on you",
  "a helper stopped",
  "a helper",
  "a stopped helper",
  "a blocker",
  "a prompt that cannot be relayed",
]);

export interface AeQueueName {
  id: string;
  title: string;
  reason: string | null;
}
export interface AeQueueGroup {
  count: number;
  names: AeQueueName[];
  more: number;
}
export interface AeQueueCardData {
  total: number;
  questions: AeQueueGroup & { oldest: string | null };
  finished: AeQueueGroup & { merged: number };
  there: AeQueueGroup;
  starts: { value: string; label: string; first: "questions" | "finished" }[];
  notNow: { value: string; label: string };
}

function count(value: unknown): number | null {
  const n = whole(value);
  return n !== null && n >= 0 && n <= 100000 ? n : null;
}

function parseQueueGroup(
  raw: unknown,
  extra: string[],
  withReasons: boolean,
): { group: AeQueueGroup; body: Obj } | null {
  const g = exact(raw, ["count", "names", "more"], extra);
  const n = g && count(g.count);
  const more = g && count(g.more);
  if (!g || n === null || more === null || !Array.isArray(g.names)) return null;
  if (g.names.length > AE_QUEUE_NAMES_PER_ROW || g.names.length > n) return null;
  if (more !== n - g.names.length) return null;
  const names: AeQueueName[] = [];
  for (const item of g.names) {
    const e = exact(item, ["id", "title"], withReasons ? ["reason"] : []);
    const id = e && text(e.id, 64);
    const title = e && text(e.title, CAPS.title);
    if (!e || !id || !title || !SESSION_ID.test(id)) return null;
    let reason: string | null = null;
    if (withReasons) {
      if (typeof e.reason !== "string" || !QUEUE_REASONS.has(e.reason)) return null;
      reason = e.reason;
    }
    names.push({ id, title, reason });
  }
  return { group: { count: n, names, more }, body: g };
}

/**
 * The queue card in a pop-up's `requestedSchema`, or null unless every rule holds: the version
 * and kind; exactly the allowed keys; each group's count, listed names (at most three) and "more"
 * agreeing; the total equal to the three counts; reasons only from the fixed words; one fixed
 * start button per non-empty group (questions first) then the fixed Not now; and the schema's
 * own enum listing exactly those values.
 */
export function aeQueueCardOf(
  requestedSchema: Record<string, unknown> | null | undefined,
): AeQueueCardData | null {
  if (!requestedSchema || !(AE_CARD_KEY in requestedSchema)) return null;
  const card = exact(requestedSchema[AE_CARD_KEY], [
    "v",
    "kind",
    "total",
    "questions",
    "finished",
    "there",
    "starts",
    "notnow",
  ]);
  if (!card || card.v !== 1 || card.kind !== "queue") return null;
  const q = parseQueueGroup(card.questions, ["oldest"], false);
  const f = parseQueueGroup(card.finished, ["merged"], false);
  const t = parseQueueGroup(card.there, [], true);
  const total = count(card.total);
  if (!q || !f || !t || total === null) return null;
  if (total !== q.group.count + f.group.count + t.group.count) return null;
  if (q.group.count + f.group.count === 0) return null;
  let oldest: string | null = null;
  if ("oldest" in q.body) {
    if (q.group.count === 0 || (oldest = text(q.body.oldest, CAPS.waited)) === null) return null;
  }
  const merged = count(f.body.merged);
  if (merged === null || merged > f.group.count) return null;
  const wanted: AeQueueCardData["starts"] = [];
  if (q.group.count) {
    wanted.push({
      value: AE_QUEUE_START_QUESTIONS,
      label: AE_QUEUE_START_QUESTIONS,
      first: "questions",
    });
  }
  if (f.group.count) {
    wanted.push({
      value: AE_QUEUE_START_FINISHED,
      label: AE_QUEUE_START_FINISHED,
      first: "finished",
    });
  }
  if (!Array.isArray(card.starts) || card.starts.length !== wanted.length) return null;
  for (const [i, raw] of card.starts.entries()) {
    const s = exact(raw, ["value", "label", "first"]);
    const w = wanted[i];
    if (!s || s.value !== w.value || s.label !== w.label || s.first !== w.first) return null;
  }
  const nn = exact(card.notnow, ["value", "label"]);
  if (!nn || nn.value !== AE_QUEUE_NOT_NOW || nn.label !== AE_QUEUE_NOT_NOW) return null;
  const props = requestedSchema.properties;
  const field = isObj(props) ? props[AE_CARD_FIELD] : null;
  const offered = isObj(field) && field.type === "string" ? field.enum : null;
  const expected = [...wanted.map((s) => s.value), AE_QUEUE_NOT_NOW];
  if (!Array.isArray(offered) || offered.length !== expected.length) return null;
  if (!expected.every((value, i) => offered[i] === value)) return null;
  return {
    total,
    questions: { ...q.group, oldest },
    finished: { ...f.group, merged },
    there: t.group,
    starts: wanted,
    notNow: { value: AE_QUEUE_NOT_NOW, label: AE_QUEUE_NOT_NOW },
  };
}

/** The answered queue card in one line. It never says anything started or was sent. */
export function aeQueueAnsweredLine(
  card: AeQueueCardData,
  response: { action: string; reason?: string; content?: Record<string, unknown> | null },
): { text: string; kind: AeAnsweredKind } {
  if (response.action === "decline" || response.action === "cancel")
    return { text: "Dismissed", kind: "dismissed" };
  if (response.action === "auto_resolved")
    return response.reason === "unanswered"
      ? { text: "Expired, not answered", kind: "expired" }
      : { text: "Closed elsewhere", kind: "elsewhere" };
  const picked = response.content?.[AE_CARD_FIELD];
  if (picked === card.notNow.value) return { text: "Not now", kind: "dismissed" };
  const start = card.starts.find((s) => s.value === picked);
  return start
    ? { text: `You picked "${start.label}"`, kind: "pick" }
    : { text: "Closed elsewhere", kind: "elsewhere" };
}

/** The queue card to draw for this pop-up, under the same master chat rules as the other cards. */
export function useAeQueueCard(
  requestedSchema: Record<string, unknown> | null | undefined,
  conversationId: string | null | undefined,
  mirrored: boolean,
): AeQueueCardData | null {
  const masterId = useAeMasterChatIdIfCached();
  if (mirrored || !conversationId || conversationId !== masterId) return null;
  return aeQueueCardOf(requestedSchema);
}
