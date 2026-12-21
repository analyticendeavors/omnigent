// Apply all for Settings > Roles > Preset insights (omnigent-ae, 2026-12-21). Which
// review is the latest, which suggestions the button counts, how the server's answer
// from `POST /v1/ae/preset-suggestions/apply-all` is read, and the summary line it
// leaves on the card. The server decides what it applies (stale items and any two
// that change the same field are skipped); this file only counts and words it.

import type { AePresetSuggestion } from "@/hooks/useAePresetReview";

export interface AeApplyAllSkip {
  id: string;
  reason: "stale" | "conflict" | "failed";
  message: string;
}

export interface AeApplyAllOutcome {
  applied: AePresetSuggestion[];
  skipped: AeApplyAllSkip[];
}

/** One piece of the summary line; `tone` picks the emphasis colour. */
export interface AeApplyAllSegment {
  text: string;
  tone?: "success" | "warning";
}

/** The button shows only when at least this many suggestions are waiting. */
export const AE_APPLY_ALL_MIN = 2;

const time = (s: AePresetSuggestion) => {
  const at = s.created_at ? Date.parse(s.created_at) : Number.NaN;
  return Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at;
};

/**
 * The review Apply all acts on, and the ids it would apply. The newest suggestion in
 * the list, of any kind or status, names the latest review (ties and missing times
 * keep list order, which is newest first); every open own one of that review that is
 * not stale counts. An older review never becomes the target once a newer one exists,
 * even when the newer one has nothing left open.
 */
export function aeApplyAllTarget(all: AePresetSuggestion[] | undefined): {
  reviewId: string | null;
  ids: string[];
} {
  let latest: AePresetSuggestion | null = null;
  for (const s of all ?? []) if (!latest || time(s) > time(latest)) latest = s;
  if (!latest) return { reviewId: null, ids: [] };
  const reviewId = latest.review_id;
  const ids = (all ?? [])
    .filter(
      (s) =>
        s.review_id === reviewId && s.kind === "own" && s.status === "open" && s.stale !== true,
    )
    .map((s) => s.id);
  return { reviewId: ids.length ? reviewId : null, ids };
}

const REASONS = new Set(["stale", "conflict", "failed"]);

/** Reads the success body; anything missing or malformed reads as empty. */
export function aeParseApplyAll(body: unknown): AeApplyAllOutcome {
  const raw = (body ?? {}) as { applied?: unknown; skipped?: unknown };
  const applied = Array.isArray(raw.applied)
    ? (raw.applied.filter(
        (s) => s && typeof s === "object" && typeof (s as { id?: unknown }).id === "string",
      ) as AePresetSuggestion[])
    : [];
  const skipped: AeApplyAllSkip[] = [];
  if (Array.isArray(raw.skipped)) {
    for (const item of raw.skipped as { id?: unknown; reason?: unknown; message?: unknown }[]) {
      if (!item || typeof item.id !== "string") continue;
      const reason =
        typeof item.reason === "string" && REASONS.has(item.reason) ? item.reason : "failed";
      const message =
        typeof item.message === "string" && item.message.trim()
          ? item.message.trim()
          : "The server did not apply it.";
      skipped.push({ id: item.id, reason: reason as AeApplyAllSkip["reason"], message });
    }
  }
  return { applied, skipped };
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * The summary line: "Applied 3 (Quick fix 2, YOLO 1). Skipped 1: <reason>. Each
 * applied item keeps its own Undo." With several skipped the reasons stay on the rows.
 */
export function aeApplyAllSummary({ applied, skipped }: AeApplyAllOutcome): AeApplyAllSegment[] {
  if (!applied.length && !skipped.length) return [{ text: "Nothing to apply." }];
  const parts: AeApplyAllSegment[] = [];
  if (applied.length) {
    const groups = new Map<string, number>();
    for (const s of applied) {
      const name = s.preset_title || "Other";
      groups.set(name, (groups.get(name) ?? 0) + 1);
    }
    const counts = [...groups].map(([name, n]) => `${name} ${n}`).join(", ");
    parts.push({ text: `Applied ${applied.length}`, tone: "success" }, { text: ` (${counts}).` });
  }
  if (skipped.length) {
    if (parts.length) parts.push({ text: " " });
    parts.push({ text: `Skipped ${skipped.length}`, tone: "warning" });
    parts.push({ text: skipped.length === 1 ? `: ${sentence(skipped[0].message)}` : "." });
  }
  if (applied.length) parts.push({ text: " Each applied item keeps its own Undo." });
  return parts;
}

/** The summary as plain text, for tests and screen readers that flatten it. */
export function aeApplyAllText(parts: AeApplyAllSegment[]): string {
  return parts.map((p) => p.text).join("");
}
