// History for Preset insights: what folds away, how it groups and sorts, and the
// "Undo until" words.

import { describe, expect, it } from "vitest";
import type { AePresetSuggestion } from "@/hooks/useAePresetReview";
import { aeIsPresetHistory, aePresetHistoryGroups, aeUndoUntilText } from "./aePresetHistory";

const NOW = Date.parse("2026-12-22T12:00:00Z");

function sg(patch: Partial<AePresetSuggestion> = {}): AePresetSuggestion {
  return {
    id: "a",
    review_id: "rv_1",
    kind: "own",
    preset_title: "Solo",
    title: "Move Builder on Solo from Sonnet 5.5 to Sonnet 5.6",
    why: "",
    status: "applied",
    can_apply: false,
    can_undo: false,
    done_at: "2026-12-21T10:00:00Z",
    history_text: "Builder: Sonnet 5.5 to Sonnet 5.6",
    ...patch,
  };
}

describe("aeIsPresetHistory", () => {
  it("folds applied ones past Undo and dismissed ones, and nothing else", () => {
    expect(aeIsPresetHistory(sg(), NOW)).toBe(true);
    expect(aeIsPresetHistory(sg({ status: "dismissed" }), NOW)).toBe(true);
    expect(aeIsPresetHistory(sg({ can_undo: true, undo_until: "2026-12-23T00:00:00Z" }), NOW)).toBe(
      false,
    );
    // A card left open past the end folds the row without waiting for the server.
    expect(aeIsPresetHistory(sg({ can_undo: true, undo_until: "2026-12-22T11:59:00Z" }), NOW)).toBe(
      true,
    );
    expect(aeIsPresetHistory(sg({ can_undo: true }), NOW)).toBe(false);
    expect(aeIsPresetHistory(sg({ status: "open", can_apply: true }), NOW)).toBe(false);
    expect(aeIsPresetHistory(sg({ status: "undone" }), NOW)).toBe(false);
    expect(aeIsPresetHistory(sg({ kind: "starter", status: "dismissed" }), NOW)).toBe(false);
  });
});

describe("aePresetHistoryGroups", () => {
  it("groups by preset, newest group and line first, with the server's short line", () => {
    const groups = aePresetHistoryGroups(
      [
        sg({ id: "s1", done_at: "2026-12-21T10:00:00Z" }),
        sg({
          id: "q1",
          preset_title: "Quick fix",
          done_at: "2026-12-21T12:00:00Z",
          history_text: "Reviewer 1: Sonnet 5.5 to Sonnet 5.6",
        }),
        sg({ id: "s2", done_at: "2026-12-21T11:00:00Z", history_text: "" }),
        sg({
          id: "b1",
          preset_title: "Balanced",
          status: "dismissed",
          done_at: "2026-12-07T10:00:00Z",
        }),
        sg({ id: "live", status: "open", can_apply: true }),
      ],
      NOW,
    );
    expect(groups.map((g) => g.preset)).toEqual(["Quick fix", "Solo", "Balanced"]);
    expect(groups[1].lines.map((l) => l.id)).toEqual(["s2", "s1"]);
    // No short line from the server: the title stands in.
    expect(groups[1].lines[0].text).toBe("Move Builder on Solo from Sonnet 5.5 to Sonnet 5.6");
    expect(groups[0].lines[0].text).toBe("Reviewer 1: Sonnet 5.5 to Sonnet 5.6");
    expect(groups[2].lines[0].result).toBe("Dismissed");
    expect(groups[0].lines[0].result).toBe("Applied");
    expect(groups[0].lines[0].day).toMatch(/Dec\s21/);
  });

  it("is empty with nothing finished", () => {
    expect(aePresetHistoryGroups(undefined, NOW)).toEqual([]);
    expect(aePresetHistoryGroups([sg({ status: "open" })], NOW)).toEqual([]);
  });
});

describe("aeUndoUntilText", () => {
  it("names the date and time, or nothing", () => {
    expect(aeUndoUntilText("2026-12-23T16:10:00Z")).toMatch(/^Undo until Dec\s2[34], \d/);
    expect(aeUndoUntilText(null)).toBe("");
    expect(aeUndoUntilText("nope")).toBe("");
  });
});
