// History for Settings > Roles > Preset insights (omnigent-ae, 2026-12-21, vote
// preset-history-r1). An applied suggestion keeps its full row and Undo for 24 hours
// (the server sets `undo_until` and `can_undo`, and refuses a late Undo); after that
// it, and any dismissed one, folds into a History section at the bottom of the card,
// grouped by preset, newest first. This file only sorts and words; the server decides.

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
  preset: string;
  lines: AePresetHistoryLine[];
}

const at = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NaN);

/** True for the user's own suggestion that belongs in History rather than the main list. */
export function aeIsPresetHistory(s: AePresetSuggestion, now: number = Date.now()): boolean {
  if (s.kind !== "own") return false;
  if (s.status === "dismissed") return true;
  if (s.status !== "applied") return false;
  // The server ends Undo; a card left open past `undo_until` folds the row without a refetch.
  const until = at(s.undo_until);
  return !s.can_undo || (!Number.isNaN(until) && until <= now);
}

/** "Dec 21", or "" for a missing or unreadable time. */
function day(iso: string | null | undefined): string {
  const when = at(iso);
  if (Number.isNaN(when)) return "";
  return new Date(when).toLocaleDateString([], { month: "short", day: "numeric" });
}

/** History grouped by preset: the group with the newest change first, each newest first. */
export function aePresetHistoryGroups(
  all: AePresetSuggestion[] | undefined,
  now: number = Date.now(),
): AePresetHistoryGroup[] {
  const items = (all ?? []).filter((s) => aeIsPresetHistory(s, now));
  const time = (s: AePresetSuggestion) => {
    const t = at(s.done_at ?? s.created_at);
    return Number.isNaN(t) ? 0 : t;
  };
  items.sort((a, b) => time(b) - time(a));
  const groups = new Map<string, AePresetHistoryLine[]>();
  for (const s of items) {
    const preset = s.preset_title || "Other";
    const lines = groups.get(preset) ?? [];
    lines.push({
      id: s.id,
      day: day(s.done_at ?? s.created_at),
      text: s.history_text || s.title,
      result: s.status === "dismissed" ? "Dismissed" : "Applied",
    });
    groups.set(preset, lines);
  }
  return [...groups].map(([preset, lines]) => ({ preset, lines }));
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
