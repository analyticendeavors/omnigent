// The master chat's decisions card (omnigent-ae, 2026-12-03): "Needs you" rows with their
// buttons, then folded "I handled" and "Watching" rows. The server builds the whole pop-up from
// its snapshot (`ae_omni_policies.brief_card`), so titles and links are never model-written;
// this parser still draws it only when every part is exactly the server's shape. Pull request
// links must be github.com pull request addresses (`parseAePrUrl`). `null` means "draw today's
// plain card". The card claims no server check: Merge is the owner's click on the pull request
// merge route, where the server's merge gate decides.

import { AE_MCP_TOOL_NAME } from "@/lib/aeChoiceCard";
import { parseAePrUrl } from "@/lib/aePrs";
import {
  AE_CARD_FIELD,
  AE_CARD_KEY,
  exact,
  isObj,
  parseFooter,
  text,
  useAeMasterChatIdIfCached,
  whole,
} from "@/lib/aeMasterCard";

export const AE_BRIEF_MAX_ROWS = 8;
const SESSION_ID = /^[0-9a-f]{32}$/;
const KINDS: readonly string[] = ["merge", "answer", "open"];

export interface AeBriefRow {
  key: string;
  n: number;
  kind: "merge" | "answer" | "open";
  why: string;
  age: string;
  session: { id: string; title: string };
  pr: { url: string; repo: string; number: number } | null;
  /** The pop-up value Answer sends; null on the other kinds. */
  value: string | null;
}

export interface AeBriefCardData {
  total: number;
  more: number;
  rows: AeBriefRow[];
  handled: { count: number; lines: string[] };
  watching: string;
  /** The rows behind the Watching counts. */
  watch: {
    look: string[];
    lot: string[];
    orphans: { n: number; prs: { url: string; repo: string; number: number }[] };
  };
  /** Reads that failed: the counts may be low. */
  sources: string[];
  done: { value: string; label: string };
}

function parseLines(raw: unknown, max: number): string[] | null {
  if (!Array.isArray(raw) || raw.length > max) return null;
  const out: string[] = [];
  for (const line of raw) {
    const t = text(line, 100);
    if (!t) return null;
    out.push(t);
  }
  return out;
}

function parseWatch(raw: unknown): AeBriefCardData["watch"] | null {
  const w = exact(raw, ["look", "lot", "orphans"]);
  const look = w && parseLines(w.look, 3);
  const lot = w && parseLines(w.lot, 3);
  const o = w && exact(w.orphans, ["n", "prs"]);
  const n = o && whole(o.n);
  if (!look || !lot || !o || n === null || !Array.isArray(o.prs) || o.prs.length > 3) return null;
  const prs: AeBriefCardData["watch"]["orphans"]["prs"] = [];
  for (const item of o.prs) {
    const p = exact(item, ["url", "repo", "number"]);
    const url = p && text(p.url, 200);
    const ref = url ? parseAePrUrl(url) : null;
    if (!p || !url || !ref || ref.repo !== String(p.repo).toLowerCase() || ref.number !== p.number)
      return null;
    prs.push({ url, repo: ref.repo, number: ref.number });
  }
  if (n < prs.length) return null;
  return { look, lot, orphans: { n, prs } };
}

function parseRow(raw: unknown, index: number): AeBriefRow | null {
  const r = exact(raw, ["key", "n", "kind", "why", "age", "session"], ["pr", "value", "answer_id"]);
  if (!r) return null;
  const n = whole(r.n);
  const why = text(r.why, 80);
  const age = text(r.age, 40);
  if (n !== index + 1 || r.key !== `r${n}` || !why || !age) return null;
  if (typeof r.kind !== "string" || !KINDS.includes(r.kind)) return null;
  const s = exact(r.session, ["id", "title"]);
  const id = s && text(s.id, 64);
  const title = s && text(s.title, 80);
  if (!id || !title || !SESSION_ID.test(id)) return null;
  let pr: AeBriefRow["pr"] = null;
  if (r.kind === "merge") {
    const p = exact(r.pr, ["url", "repo", "number"]);
    const url = p && text(p.url, 200);
    const ref = url ? parseAePrUrl(url) : null;
    if (!p || !url || !ref || ref.repo !== String(p.repo).toLowerCase() || ref.number !== p.number)
      return null;
    pr = { url, repo: ref.repo, number: ref.number };
  } else if ("pr" in r) return null;
  let value: string | null = null;
  if (r.kind === "answer") {
    value = text(r.value, 40);
    if (value !== `Answer ${n}`) return null;
    if ("answer_id" in r && !(typeof r.answer_id === "string" && SESSION_ID.test(r.answer_id)))
      return null;
  } else if ("value" in r || "answer_id" in r) return null;
  return { key: `r${n}`, n, kind: r.kind as AeBriefRow["kind"], why, age, session: { id, title }, pr, value };
}

/** The decisions card in a pop-up's `requestedSchema`, or null unless every rule holds. */
export function aeBriefCardOf(
  requestedSchema: Record<string, unknown> | null | undefined,
): AeBriefCardData | null {
  if (!requestedSchema || !(AE_CARD_KEY in requestedSchema)) return null;
  const card = exact(requestedSchema[AE_CARD_KEY], [
    "v",
    "kind",
    "total",
    "rows",
    "more",
    "handled",
    "watching",
    "watch",
    "sources",
    "done",
  ]);
  if (!card || card.v !== 1 || card.kind !== "brief") return null;
  const total = whole(card.total);
  const more = whole(card.more);
  if (total === null || more === null || more < 0 || !Array.isArray(card.rows)) return null;
  if (card.rows.length > AE_BRIEF_MAX_ROWS || card.rows.length + more !== total) return null;
  const rows: AeBriefRow[] = [];
  for (const [i, raw] of card.rows.entries()) {
    const row = parseRow(raw, i);
    if (!row) return null;
    rows.push(row);
  }
  const h = exact(card.handled, ["count", "lines"]);
  const handledCount = h && whole(h.count);
  if (!h || handledCount === null || handledCount < 0 || !Array.isArray(h.lines)) return null;
  const lines: string[] = [];
  for (const line of h.lines) {
    const t = text(line, 100);
    if (!t) return null;
    lines.push(t);
  }
  if (lines.length > handledCount) return null;
  const watch = parseWatch(card.watch);
  const sources = parseLines(card.sources, 5);
  const watching = text(card.watching, 300);
  const done = parseFooter(card.done);
  if (!watching || !done || !watch || !sources) return null;
  const answers = rows.filter((r) => r.value !== null).map((r) => r.value);
  const props = requestedSchema.properties;
  const choice = isObj(props) ? props[AE_CARD_FIELD] : null;
  const offered = isObj(choice) && choice.type === "string" ? choice.enum : null;
  const expected = [done.value, ...answers];
  if (!Array.isArray(offered) || offered.length !== expected.length) return null;
  if (!expected.every((value, i) => offered[i] === value)) return null;
  return { total, more, rows, handled: { count: handledCount, lines }, watching, watch, sources, done };
}

/** The answered card in one line, from what the pop-up recorded. */
export function aeBriefAnsweredLine(
  card: AeBriefCardData,
  response: { action: string; reason?: string; content?: Record<string, unknown> | null },
): { text: string; kind: "pick" | "dismissed" | "expired" | "elsewhere" } {
  if (response.action === "decline" || response.action === "cancel")
    return { text: "Dismissed", kind: "dismissed" };
  if (response.action === "auto_resolved")
    return response.reason === "unanswered"
      ? { text: "Expired, not answered", kind: "expired" }
      : { text: "Closed elsewhere", kind: "elsewhere" };
  const picked = response.content?.[AE_CARD_FIELD];
  const row = card.rows.find((r) => r.value !== null && r.value === picked);
  if (row) return { text: `You chose to answer ${row.session.title}`, kind: "pick" };
  return picked === card.done.value
    ? { text: "Done", kind: "pick" }
    : { text: "Closed elsewhere", kind: "elsewhere" };
}

/** The decisions card to draw for this pop-up, under the same master chat rules as the others. */
export function useAeBriefCard(
  requestedSchema: Record<string, unknown> | null | undefined,
  conversationId: string | null | undefined,
  mirrored: boolean,
  toolName?: string | null,
): AeBriefCardData | null {
  const masterId = useAeMasterChatIdIfCached();
  if (toolName && toolName !== AE_MCP_TOOL_NAME) return null; // another server's key is no card
  if (mirrored || !conversationId || conversationId !== masterId) return null;
  return aeBriefCardOf(requestedSchema);
}
