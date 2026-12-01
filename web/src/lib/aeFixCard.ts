// The server watcher's fix list (omnigent-ae, 2026-11-30). Same trust model as the finished
// list: the server builds the pop-up and rechecks each ticked row before anything runs; this
// parser draws it only when every part agrees, and otherwise the pop-up stays a plain form.

import {
  AE_CARD_FIELD,
  AE_CARD_KEY,
  exact,
  isObj,
  parseFooter,
  text,
  useAeMasterChatIdIfCached,
  whole,
  type AeAnsweredKind,
} from "@/lib/aeMasterCard";

export const AE_FIX_MAX_ROWS = 12;
const SESSION_ID = /^[0-9a-f]{32}$/;
const CAPS = { ref: 8, title: 80, subject: 240, label: 120 } as const;
const WHATS = ["helper_merged", "helper_done", "side_chat", "box"] as const;
const FIXES = ["reference", "close_side", "host"] as const;
const SESSION_LABELS = { reference: "Set to reference", close_side: "Close side chat" } as const;

export type AeFixWhat = (typeof WHATS)[number];
export type AeFixKind = (typeof FIXES)[number];

export interface AeFixRow {
  key: string;
  n: number;
  topic: "sessions" | "box";
  /** The session family's lead, linked; null for a box row. */
  family: { id: string; title: string } | null;
  what: AeFixWhat;
  subject: string;
  /** Null: nothing is offered, so the row has no box. */
  fix: AeFixKind | null;
  label: string;
  ticked: boolean;
}

export interface AeFixCardData {
  ref: string;
  total: number;
  more: number;
  rows: AeFixRow[];
  fix: { value: string; label: string };
  leave: { value: string; label: string };
  stop: { value: string; label: string };
}

const ROW_KEYS = ["key", "n", "topic", "family", "what", "subject", "fix", "label", "ticked"];

function isOne<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

function parseRow(raw: unknown, index: number): AeFixRow | null {
  const r = exact(raw, ROW_KEYS);
  if (!r) return null;
  const n = whole(r.n);
  const subject = text(r.subject, CAPS.subject);
  if (n !== index + 1 || r.key !== `f${n}` || !subject) return null;
  if (!isOne(r.what, WHATS) || typeof r.ticked !== "boolean") return null;
  const box = r.what === "box";
  if (r.topic !== (box ? "box" : "sessions")) return null;
  let family: AeFixRow["family"] = null;
  if (!box) {
    const f = exact(r.family, ["id", "title"]);
    const id = f && text(f.id, 64);
    const title = f && text(f.title, CAPS.title);
    if (!id || !title || !SESSION_ID.test(id)) return null;
    family = { id, title };
  } else if (r.family !== null) return null;
  let fix: AeFixKind | null = null;
  let label = "";
  if (r.fix === null) {
    // Only a box finding can be listed without a fix, and it is never ticked.
    if (!box || r.label !== "" || r.ticked) return null;
  } else {
    if (!isOne(r.fix, FIXES) || (r.fix === "host") !== box) return null;
    fix = r.fix;
    const words = text(r.label, CAPS.label);
    // A session fix has fixed words; only the rules file words a box fix.
    if (!words || (r.fix !== "host" && words !== SESSION_LABELS[r.fix])) return null;
    label = words;
  }
  const topic = box ? "box" : "sessions";
  return { key: `f${n}`, n, topic, family, what: r.what, subject, fix, label, ticked: r.ticked };
}

/**
 * The fix list in a pop-up's `requestedSchema`, or null unless every rule holds: version and
 * kind; one to twelve rows numbered from 1; the schema's own properties are exactly `choice`
 * plus one boolean per row with a fix, its default the row's tick; and Fix, Leave and Stop are
 * the enum's values in that order.
 */
export function aeFixCardOf(
  requestedSchema: Record<string, unknown> | null | undefined,
): AeFixCardData | null {
  if (!requestedSchema || !(AE_CARD_KEY in requestedSchema)) return null;
  const card = exact(requestedSchema[AE_CARD_KEY], [
    "v",
    "kind",
    "ref",
    "total",
    "more",
    "rows",
    "fix",
    "leave",
    "stop",
  ]);
  if (!card || card.v !== 1 || card.kind !== "fixes") return null;
  const ref = text(card.ref, CAPS.ref);
  const total = whole(card.total);
  const more = whole(card.more);
  if (!ref || total === null || more === null || more < 0) return null;
  if (!Array.isArray(card.rows) || card.rows.length < 1) return null;
  if (card.rows.length > AE_FIX_MAX_ROWS || card.rows.length !== total) return null;
  const rows: AeFixRow[] = [];
  for (const [i, raw] of card.rows.entries()) {
    const row = parseRow(raw, i);
    if (!row) return null;
    rows.push(row);
  }
  const fixable = rows.filter((r) => r.fix !== null);
  if (fixable.length === 0) return null;
  const fix = parseFooter(card.fix);
  const leave = parseFooter(card.leave);
  const stop = parseFooter(card.stop);
  if (!fix || !leave || !stop) return null;
  const props = requestedSchema.properties;
  if (!isObj(props) || Object.keys(props).length !== fixable.length + 1) return null;
  for (const row of fixable) {
    const field = props[row.key];
    if (!isObj(field) || field.type !== "boolean" || field.default !== row.ticked) return null;
  }
  const choice = props[AE_CARD_FIELD];
  const offered = isObj(choice) && choice.type === "string" ? choice.enum : null;
  const expected = [fix.value, leave.value, stop.value];
  if (!Array.isArray(offered) || offered.length !== expected.length) return null;
  if (!expected.every((value, i) => offered[i] === value)) return null;
  return { ref, total, more, rows, fix, leave, stop };
}

/** The answered fix list, in one line. It never says anything was fixed: only the server knows. */
export function aeFixAnsweredLine(
  card: AeFixCardData,
  response: { action: string; reason?: string; content?: Record<string, unknown> | null },
): { text: string; kind: AeAnsweredKind } {
  if (response.action === "decline" || response.action === "cancel")
    return { text: "Dismissed", kind: "dismissed" };
  if (response.action === "auto_resolved")
    return response.reason === "unanswered"
      ? { text: "Expired, not answered", kind: "expired" }
      : { text: "Closed elsewhere", kind: "elsewhere" };
  const picked = response.content?.[AE_CARD_FIELD];
  if (picked === card.leave.value) return { text: "Left all", kind: "skip" };
  if (picked === card.stop.value) return { text: "Stopped here", kind: "stop" };
  if (picked !== card.fix.value) return { text: "Closed elsewhere", kind: "elsewhere" };
  const ticked = card.rows.filter((r) => r.fix && response.content?.[r.key] === true).length;
  return { text: `You picked "Fix ${ticked} ticked"`, kind: "pick" };
}

/** The fix list to draw for this pop-up: only the master chat's own, never a mirrored one. */
export function useAeFixCard(
  requestedSchema: Record<string, unknown> | null | undefined,
  conversationId: string | null | undefined,
  mirrored: boolean,
): AeFixCardData | null {
  const masterId = useAeMasterChatIdIfCached();
  if (mirrored || !conversationId || conversationId !== masterId) return null;
  return aeFixCardOf(requestedSchema);
}
