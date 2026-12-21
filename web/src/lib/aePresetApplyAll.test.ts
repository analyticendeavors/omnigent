import { describe, expect, it } from "vitest";
import type { AePresetSuggestion } from "@/hooks/useAePresetReview";
import {
  aeApplyAllSummary,
  aeApplyAllTarget,
  aeApplyAllText,
  aeParseApplyAll,
} from "./aePresetApplyAll";

function sg(patch: Partial<AePresetSuggestion> = {}): AePresetSuggestion {
  return {
    id: "sg_1",
    review_id: "rv_new",
    kind: "own",
    preset_title: "Quick fix",
    title: "Move Builder",
    why: "",
    status: "open",
    can_apply: true,
    can_undo: false,
    created_at: "2026-12-21T07:00:00Z",
    ...patch,
  };
}

describe("aeApplyAllTarget", () => {
  it("picks the review of the newest open own suggestion and counts its non-stale open ones", () => {
    const target = aeApplyAllTarget([
      sg({ id: "old", review_id: "rv_old", created_at: "2026-12-07T07:00:00Z" }),
      sg({ id: "a" }),
      sg({ id: "b" }),
      sg({ id: "stale", stale: true, can_apply: false }),
      sg({ id: "done", status: "applied", created_at: "2026-12-22T07:00:00Z" }),
      sg({ id: "starter", kind: "starter", created_at: "2026-12-23T07:00:00Z" }),
    ]);
    expect(target).toEqual({ reviewId: "rv_new", ids: ["a", "b"] });
  });

  it("falls back to list order when times are missing, and is empty with nothing open", () => {
    const target = aeApplyAllTarget([
      sg({ id: "a", review_id: "rv_first", created_at: undefined }),
      sg({ id: "b", review_id: "rv_second", created_at: undefined }),
    ]);
    expect(target).toEqual({ reviewId: "rv_first", ids: ["a"] });
    expect(aeApplyAllTarget([sg({ status: "applied" })])).toEqual({ reviewId: null, ids: [] });
  });
});

describe("aeApplyAllTarget with a finished newest review", () => {
  it("never falls back to an older review's open suggestions", () => {
    const target = aeApplyAllTarget([
      sg({ id: "new-done", review_id: "rv_new", status: "applied" }),
      sg({ id: "new-gone", review_id: "rv_new", status: "dismissed" }),
      sg({ id: "old-a", review_id: "rv_old", created_at: "2026-12-07T07:00:00Z" }),
      sg({ id: "old-b", review_id: "rv_old", created_at: "2026-12-07T07:00:00Z" }),
    ]);
    expect(target).toEqual({ reviewId: null, ids: [] });
  });
});

describe("aeParseApplyAll", () => {
  it("keeps well formed items and fills in a missing reason or message", () => {
    const out = aeParseApplyAll({
      applied: [sg({ id: "a" }), { nope: 1 }],
      skipped: [
        { id: "x", reason: "conflict", message: "Builder is changed by two suggestions." },
        { id: "y", reason: "odd" },
        { reason: "stale" },
      ],
    });
    expect(out.applied.map((s) => s.id)).toEqual(["a"]);
    expect(out.skipped).toEqual([
      { id: "x", reason: "conflict", message: "Builder is changed by two suggestions." },
      { id: "y", reason: "failed", message: "The server did not apply it." },
    ]);
    expect(aeParseApplyAll(null)).toEqual({ applied: [], skipped: [] });
  });
});

describe("aeApplyAllSummary", () => {
  it("groups applied counts by preset and gives the one skip reason", () => {
    const parts = aeApplyAllSummary({
      applied: [sg({ id: "a" }), sg({ id: "b" }), sg({ id: "c", preset_title: "YOLO" })],
      skipped: [
        { id: "d", reason: "stale", message: "Planner on Quick fix changed since the review" },
      ],
    });
    expect(aeApplyAllText(parts)).toBe(
      "Applied 3 (Quick fix 2, YOLO 1). Skipped 1: Planner on Quick fix changed since the review. Each applied item keeps its own Undo.",
    );
    expect(parts.find((p) => p.tone === "success")?.text).toBe("Applied 3");
    expect(parts.find((p) => p.tone === "warning")?.text).toBe("Skipped 1");
  });

  it("leaves several skip reasons to the rows, and says when there was nothing", () => {
    const skip = { reason: "conflict" as const, message: "Same field." };
    expect(
      aeApplyAllText(
        aeApplyAllSummary({
          applied: [],
          skipped: [
            { id: "a", ...skip },
            { id: "b", ...skip },
          ],
        }),
      ),
    ).toBe("Skipped 2.");
    expect(aeApplyAllText(aeApplyAllSummary({ applied: [], skipped: [] }))).toBe(
      "Nothing to apply.",
    );
    expect(aeApplyAllText(aeApplyAllSummary({ applied: [sg()], skipped: [] }))).toBe(
      "Applied 1 (Quick fix 1). Each applied item keeps its own Undo.",
    );
  });
});
