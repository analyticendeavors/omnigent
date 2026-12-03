// The "While you were away" card (omnigent-ae, 2026-12-03): posted once when an Away window
// ends, built by the server only from the owner's own action log lines, and drawn only when
// GET /v1/ae/master-chat/notes lists it and every key and cap is as the server writes it.

/** The most rows the server lists; the rest are counted in `more`. */
export const AE_AWAY_NOTE_MAX_ROWS = 8;
const FIELD_CAP = 120;
const TOTAL_MAX = 100_000;
const CLOCK = /^\d\d:\d\d$/;

export interface AeAwayNoteRow {
  action: string;
  target: string;
  result: string;
}

/** A merge whose merged head differed from the head the server checked. */
export const AE_AWAY_UNCHECKED_HEAD = "merged-unchecked-head";

export interface AeAwayNoteData {
  kind: "away";
  at: string;
  /** Every action log row in the window, shown or not. */
  total: number;
  /** How many of `total` finished (a merge that merged, a Steer action that ran). */
  done: number;
  /** How many of `total` were refusals. */
  refused: number;
  rows: AeAwayNoteRow[];
  more: number;
}

type Obj = Record<string, unknown>;

function exact(value: unknown, keys: string[]): Obj | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const found = Object.keys(value);
  if (found.length !== keys.length || !keys.every((key) => found.includes(key))) return null;
  return value as Obj;
}

function isField(value: unknown): value is string {
  return typeof value === "string" && Array.from(value).length <= FIELD_CAP;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= TOTAL_MAX;
}

/** The card's values, or null unless it is exactly what the server writes. */
export function aeAwayNoteOf(raw: unknown): AeAwayNoteData | null {
  const c = exact(raw, ["v", "kind", "at", "total", "done", "refused", "rows", "more"]);
  if (!c || c.v !== 1 || c.kind !== "away") return null;
  const { at, total, done, refused, more } = c;
  if (typeof at !== "string" || !CLOCK.test(at) || !isCount(total) || !isCount(more)) return null;
  // Rows that are neither done nor refused (a failed merge, a start with no result) count too.
  if (!isCount(done) || !isCount(refused) || done + refused > total) return null;
  if (!Array.isArray(c.rows) || c.rows.length < 1 || c.rows.length > AE_AWAY_NOTE_MAX_ROWS) {
    return null;
  }
  if (c.rows.length + more !== total) return null;
  const rows: AeAwayNoteRow[] = [];
  for (const entry of c.rows) {
    const r = exact(entry, ["action", "target", "result"]);
    if (!r || !isField(r.action) || !r.action || !isField(r.target) || !isField(r.result)) {
      return null;
    }
    rows.push({ action: r.action, target: r.target, result: r.result });
  }
  return { kind: "away", at, total, done, refused, rows, more };
}

/** "While you were away: 3 done, 1 refused" (no refused part when none were). */
export function aeAwayNoteTitle(note: AeAwayNoteData): string {
  const refused = note.refused > 0 ? `, ${note.refused} refused` : "";
  return `While you were away: ${note.done} done${refused}`;
}

export function isAeAwayNote(note: object): note is AeAwayNoteData {
  return (note as { kind?: unknown }).kind === "away";
}
