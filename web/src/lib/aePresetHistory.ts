// History for Settings > Roles > Preset insights (omnigent-ae, 2026-12-21, vote
// preset-history-r1). An applied suggestion keeps its full row and Undo for 24 hours
// (the server sets `undo_until` and `can_undo`, and refuses a late Undo); after that
// it, and any dismissed one, folds into a History section at the bottom of the card,
// grouped by preset, newest first. This file only sorts and words; the server decides
// (its `can_undo`, never the browser clock), and the card reads the list again when the
// nearest `undo_until` passes.

import type { AePresetSuggestion } from "@/hooks/useAePresetReview";

export interface AePresetHistoryLine {
  id: string;
  /** "Dec 21", in the viewer's zone; empty when the time is missing. */
  day: string;
  /** "Reviewer 2: Sonnet 5.5 to Sonnet 5.6", from the server; the title when it sent none. */
  text: string;
  result: "Applied" | "Dismissed";
}

export interface AePresetHistoryGroup {
  /** The preset id, or the title when the server sent no id. */
  key: string;
  preset: string;
  lines: AePresetHistoryLine[];
}

const at = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NaN);

/** True for the user's own suggestion that belongs in History rather than the main list:
 * dismissed, or applied with Undo over. Ids in `keep` (a row mid-action or showing an
 * error) stay in the main list so its message is seen. */
export function aeIsPresetHistory(s: AePresetSuggestion, keep?: ReadonlySet<string>): boolean {
  if (s.kind !== "own" || keep?.has(s.id)) return false;
  return s.status === "dismissed" || (s.status === "applied" && !s.can_undo);
}

/** Milliseconds until the nearest future `undo_until` among rows that still offer Undo,
 * plus a second, capped for setTimeout; null when none is waiting. */
export function aeNextUndoEnd(
  all: AePresetSuggestion[] | undefined,
  now: number = Date.now(),
): number | null {
  let next = Number.POSITIVE_INFINITY;
  for (const s of all ?? []) {
    const until = at(s.undo_until);
    if (s.can_undo && !Number.isNaN(until) && until > now) next = Math.min(next, until);
  }
  if (!Number.isFinite(next)) return null;
  return Math.min(next - now + 1000, 2_147_483_647);
}

/** "Dec 21", or "" for a missing or unreadable time. */
function day(iso: string | null | undefined): string {
  const when = at(iso);
  if (Number.isNaN(when)) return "";
  return new Date(when).toLocaleDateString([], { month: "short", day: "numeric" });
}

/** History grouped by preset id (two presets may share a title, and a renamed one keeps
 * one group), titled by its newest suggestion: the group with the newest change first,
 * each newest first. */
export function aePresetHistoryGroups(
  all: AePresetSuggestion[] | undefined,
  keep?: ReadonlySet<string>,
): AePresetHistoryGroup[] {
  const items = (all ?? []).filter((s) => aeIsPresetHistory(s, keep));
  const time = (s: AePresetSuggestion) => {
    const t = at(s.done_at ?? s.created_at);
    return Number.isNaN(t) ? 0 : t;
  };
  items.sort((a, b) => time(b) - time(a));
  const groups = new Map<string, AePresetHistoryGroup>();
  for (const s of items) {
    const key = s.preset_id ?? `title:${s.preset_title ?? ""}`;
    const group = groups.get(key) ?? { key, preset: s.preset_title || "Other", lines: [] };
    group.lines.push({
      id: s.id,
      day: day(s.done_at ?? s.created_at),
      text: s.history_text || s.title,
      result: s.status === "dismissed" ? "Dismissed" : "Applied",
    });
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** "Undo until Dec 23, 4:10 PM", or "" when the server sent no end. */
export function aeUndoUntilText(iso: string | null | undefined): string {
  const when = at(iso);
  if (Number.isNaN(when)) return "";
  const d = new Date(when);
  const date = d.toLocaleDateString([], { month: "short", day: "numeric" });
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return `Undo until ${date}, ${time}`;
}
