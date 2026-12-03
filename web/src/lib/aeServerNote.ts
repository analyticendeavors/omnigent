// A server note in the master chat, drawn as a card (omnigent-ae, 2026-11-30). A message says
// nothing about who wrote it: any session can post the same words. So the page never reads a
// note out of its text. The server records the id of each note it posted and answers
// `GET /v1/ae/master-chat/notes` with that id and the card's values, checked against the stored
// message. The text's first words are only a hint that asking is worth it. Everything that does
// not check out stays today's markdown.
//
// Kept out of the component files (the thin-fork rule): a constant two files share lives here.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { authenticatedFetch } from "@/lib/identity";
import { type AeAwayNoteData, aeAwayNoteOf } from "@/lib/aeAwayNote";

/** How a server note's text starts. A hint to ask the server, never proof of anything. */
export const AE_SERVER_NOTE_HINT = "**Server note · ";
export const AE_SERVER_NOTE_MAX_ROWS = 5;
/** A note can reach the page just before the server has recorded it, so a miss asks again. */
export const AE_SERVER_NOTE_RETRY_MS = [3_000, 10_000];

const TITLE_CAP = 60;
const COUNT_MAX = 99;
const MORE_MAX = 100_000;
const SESSION_ID = /^[0-9a-f]{32}$/;
const CLOCK = /^\d\d:\d\d$/;
/** `HH:MM`, or `Mon D HH:MM` for a stop on an earlier day. */
const STOPPED_AT = /^(?:[A-Z][a-z]{2} \d{1,2} )?\d\d:\d\d$/;

const STOP_REASONS = [
  "lost its runner",
  "hit a rate limit",
  "ran out of context",
  "hit its budget",
  "stopped with an error",
] as const;
const HELPER_STOPPED = "a helper stopped";
const WORKING = "working";
const LEAD_STATES = ["stopped", "working", "idle"] as const;
const ORPHANS = ["archived", "missing"] as const;

export type AeServerNoteLead = (typeof LEAD_STATES)[number];

export interface AeServerNoteRow {
  /** The family's lead (or the orphan itself): where the row's link goes. */
  id: string;
  title: string;
  chip: string;
  lead: AeServerNoteLead;
  /** Helpers still working (a deploy note). */
  helpers: number;
  /** Stopped helpers in this note, the named one included. */
  stopped: number;
  helper: { title: string; chip: string; at: string } | null;
  /** When the lead itself stopped, or null when only a helper did. */
  at: string | null;
  orphan: (typeof ORPHANS)[number] | null;
}

/** What the server watcher posts an urgent note about. */
export const AE_WATCH_TOPICS = ["disk", "unit", "host"] as const;
export type AeWatchTopic = (typeof AE_WATCH_TOPICS)[number];
const DETAIL_CAP = 300;

interface AeServerNoteBase {
  at: string;
  night: boolean;
  /** Families, or watcher findings, beyond the rows shown. */
  more: number;
}

export interface AeFamilyNoteData extends AeServerNoteBase {
  topic: "stopped" | "deploy";
  restartAt: string | null;
  rows: AeServerNoteRow[];
}

export interface AeWatchNoteData extends AeServerNoteBase {
  topic: AeWatchTopic;
  restartAt: null;
  rows: { topic: AeWatchTopic; detail: string }[];
}

export type AeServerNoteData = AeFamilyNoteData | AeWatchNoteData;

export interface AeServerNotes {
  sessionId: string | null;
  notes: ReadonlyMap<string, AeServerNoteData | AeAwayNoteData>;
}

type Obj = Record<string, unknown>;

/** The object when it has exactly `keys`, else null. */
function exact(value: unknown, keys: string[]): Obj | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const found = Object.keys(value);
  if (found.length !== keys.length || !keys.every((key) => found.includes(key))) return null;
  return value as Obj;
}

/** A string of 1 to `cap` characters (code points, as the server counts them). */
function isText(value: unknown, cap: number): value is string {
  return typeof value === "string" && value !== "" && Array.from(value).length <= cap;
}

function isCount(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max;
}

function isOne<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === "string" && pattern.test(value);
}

function parseHelper(raw: unknown): AeServerNoteRow["helper"] {
  const h = exact(raw, ["title", "chip", "at"]);
  if (!h || !isText(h.title, TITLE_CAP) || !isOne(h.chip, STOP_REASONS)) return null;
  return matches(h.at, STOPPED_AT) ? { title: h.title, chip: h.chip, at: h.at } : null;
}

const ROW_KEYS = ["id", "title", "chip", "lead", "helpers", "stopped", "helper", "at", "orphan"];

function parseRow(raw: unknown, topic: AeFamilyNoteData["topic"]): AeServerNoteRow | null {
  const r = exact(raw, ROW_KEYS);
  if (!r || !matches(r.id, SESSION_ID) || !isText(r.title, TITLE_CAP)) return null;
  const { id, title, chip, lead, helpers, stopped, at, orphan } = r;
  if (!isOne(lead, LEAD_STATES) || !isCount(helpers, COUNT_MAX)) return null;
  if (!isCount(stopped, COUNT_MAX) || !(orphan === null || isOne(orphan, ORPHANS))) return null;
  const helper = r.helper === null ? null : parseHelper(r.helper);
  if (r.helper !== null && !helper) return null;
  if (topic === "deploy") {
    if (chip !== WORKING || helper || stopped !== 0 || at !== null) return null;
    return { id, title, chip, lead, helpers, stopped, helper, at, orphan };
  }
  // A helper is named exactly when helpers are counted.
  if (helpers !== 0 || (helper === null) !== (stopped === 0)) return null;
  if (at === null) {
    // Only a helper stopped.
    if (chip !== HELPER_STOPPED || !helper) return null;
    return { id, title, chip, lead, helpers, stopped, helper, at, orphan };
  }
  if (!matches(at, STOPPED_AT) || !isOne(chip, STOP_REASONS) || lead !== "stopped") return null;
  return { id, title, chip, lead, helpers, stopped, helper, at, orphan };
}

const CARD_KEYS = ["v", "kind", "topic", "at", "night", "restart_at", "rows", "more"];

/** The card's values, or null unless every key, cap, enum and id is as the server writes it. */
export function aeServerNoteOf(raw: unknown): AeServerNoteData | null {
  const c = exact(raw, CARD_KEYS);
  if (!c || c.v !== 1 || c.kind !== "note") return null;
  const { topic, at, night, more } = c;
  const topics = ["stopped", "deploy", ...AE_WATCH_TOPICS] as const;
  if (!isOne(topic, topics) || !matches(at, CLOCK)) return null;
  if (typeof night !== "boolean" || !isCount(more, MORE_MAX)) return null;
  const restartAt = c.restart_at;
  if (topic === "deploy" ? !matches(restartAt, CLOCK) || night : restartAt !== null) return null;
  if (!Array.isArray(c.rows) || c.rows.length < 1) return null;
  if (c.rows.length > AE_SERVER_NOTE_MAX_ROWS) return null;
  // Families are counted past the rows only when the rows are full.
  if (more > 0 && c.rows.length !== AE_SERVER_NOTE_MAX_ROWS) return null;
  if (isOne(topic, AE_WATCH_TOPICS)) {
    const found: AeWatchNoteData["rows"] = [];
    for (const entry of c.rows) {
      const r = exact(entry, ["topic", "detail"]);
      if (!r || !isOne(r.topic, AE_WATCH_TOPICS) || !isText(r.detail, DETAIL_CAP)) return null;
      found.push({ topic: r.topic, detail: r.detail });
    }
    if (found[0].topic !== topic) return null;
    return { topic, at, night, restartAt: null, rows: found, more };
  }
  const rows: AeServerNoteRow[] = [];
  for (const entry of c.rows) {
    const row = parseRow(entry, topic);
    if (!row || rows.some((other) => other.id === row.id)) return null;
    rows.push(row);
  }
  return { topic, at, night, restartAt: restartAt as string | null, rows, more };
}

const NO_NOTES: AeServerNotes = { sessionId: null, notes: new Map() };

/** `GET /v1/ae/master-chat/notes`. An older server (404) has no notes; other failures throw. */
export async function fetchAeServerNotes(): Promise<AeServerNotes> {
  const res = await authenticatedFetch("/v1/ae/master-chat/notes", { method: "GET" });
  if (res.status === 404) return NO_NOTES;
  if (!res.ok) throw new Error(`Reading the server notes failed (${res.status}).`);
  const body = (await res.json()) as { session_id?: unknown; notes?: unknown } | null;
  const notes = new Map<string, AeServerNoteData | AeAwayNoteData>();
  for (const entry of Array.isArray(body?.notes) ? body.notes : []) {
    const listed = exact(entry, ["item", "card"]);
    const card = listed ? (aeServerNoteOf(listed.card) ?? aeAwayNoteOf(listed.card)) : null;
    if (card && typeof listed?.item === "string") notes.set(listed.item, card);
  }
  const sessionId = typeof body?.session_id === "string" ? body.session_id : null;
  return { sessionId, notes };
}

const NOTES_QUERY = {
  queryKey: ["ae", "master-chat-notes"] as const,
  queryFn: fetchAeServerNotes,
  retry: false,
};

/**
 * The card the server lists for `itemId` in `sessionId`, or null (draw the text). An answer
 * that lacks the item may be older than the note, so it is asked again at once, then after each
 * of `AE_SERVER_NOTE_RETRY_MS`; after that the message stays text. Needs a query client.
 */
export function useAeServerNote(
  sessionId: string,
  itemId: string,
): AeServerNoteData | AeAwayNoteData | null {
  const client = useQueryClient();
  const { data } = useQuery({ ...NOTES_QUERY, staleTime: Infinity });
  const note = data?.sessionId === sessionId ? (data.notes.get(itemId) ?? null) : null;
  const found = note !== null;
  useEffect(() => {
    if (found) return;
    const ask = () => void client.fetchQuery({ ...NOTES_QUERY, staleTime: 0 }).catch(() => {});
    ask();
    const timers = AE_SERVER_NOTE_RETRY_MS.map((ms) => setTimeout(ask, ms));
    return () => timers.forEach(clearTimeout);
  }, [found, itemId, client]);
  return note;
}
