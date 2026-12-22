import { describe, expect, it } from "vitest";
import { aeMergeRefusalText } from "./aeProgressMergeRefusal";
import type { AePrCard } from "./aePrs";

const card = (over: object = {}) =>
  ({
    number: 42,
    state: "open",
    ci: { state: "passing", passing: 12, failing: 0, pending: 0, total: 12 },
    review: { state: "none" },
    mergeable: { state: "clean", detail: "" },
    ...over,
  }) as AePrCard;

describe("aeMergeRefusalText", () => {
  it.each([
    [
      "CI is still running: 8 of 12 checks passed, 4 to go.",
      { ci: { state: "pending", passing: 8, failing: 0, pending: 4, total: 12 } },
      "#42 was not merged. CI is still running: 8 of 12 checks passed, 4 to go. Press Merge again when they finish.",
    ],
    [
      "CI is failing: 1 of 12 checks.",
      { ci: { state: "failing", passing: 11, failing: 1, pending: 0, total: 12 } },
      "#42 was not merged. CI is failing: 1 of 12 checks. Fix them, then press Merge again.",
    ],
    [
      "Conflicts with main",
      { mergeable: { state: "conflicted", detail: "Conflicts with main" } },
      "#42 was not merged. Conflicts with main. Resolve the conflicts, then press Merge again.",
    ],
    [
      "A reviewer requested changes.",
      { review: { state: "changes_requested" } },
      "#42 was not merged. A reviewer requested changes. Answer the review, then press Merge again.",
    ],
    [
      "Blocked by a rule.",
      { mergeable: { state: "blocked", detail: "" } },
      "#42 was not merged. Blocked by a rule. Open the pull request to see what blocks it, then press Merge again.",
    ],
    ["Already merged.", { state: "merged" }, "#42 is already merged, so this press did nothing."],
  ])("says why and what to do next: %s", (why, over, text) => {
    expect(aeMergeRefusalText({ message: why, code: "merge_blocked" }, card(over))).toBe(text);
  });

  it("adds no second step to a moved head's sentence", () => {
    const message = "New commits arrived since the card was read; look again, then merge.";
    expect(aeMergeRefusalText({ message, code: "merge_head_moved" }, card())).toBe(
      `#42 was not merged. ${message}`,
    );
  });
});
