import { beforeEach, describe, expect, it } from "vitest";
import {
  aeAnsweredDequeued,
  aeAnsweredHidden,
  aeAnswerFailed,
  aeAnswerNotSent,
  aeAnswerSendingAgain,
  aeHideAnswered,
  aeHideRestoredAnswers,
  aeResetAnsweredHere,
  aeShownItems,
} from "@/lib/aeAnsweredHere";

const items = [{ id: "c1" }, { id: "c2" }, { id: "step:s1:a" }];

beforeEach(() => aeResetAnsweredHere());

describe("cards answered in this tab", () => {
  it("hides a card the moment its answer is queued, and keeps the same array while nothing changes", () => {
    expect(aeShownItems(items)).toBe(items);
    aeHideAnswered("c1");
    const shown = aeShownItems(items);
    expect(shown.map((i) => i.id)).toEqual(["c2", "step:s1:a"]);
    expect(aeShownItems(items)).toBe(shown);
  });

  it("shows it again with the failed flag when the send fails, and hides it on the retry", () => {
    aeHideAnswered("c1");
    aeAnswerNotSent("c1");
    expect(aeAnswerFailed("c1")).toBe(true);
    expect(aeShownItems(items).map((i) => i.id)).toContain("c1");
    aeAnswerSendingAgain("c1");
    expect(aeAnswerFailed("c1")).toBe(false);
    expect(aeAnsweredHidden("c1")).toBe(true);
  });

  it("never flags a card it did not hide", () => {
    aeAnswerNotSent("c2");
    expect(aeAnswerFailed("c2")).toBe(false);
  });

  it("opens the card again only when the deleted line is that card's answer", () => {
    aeHideAnswered("c1");
    aeHideAnswered("c2");
    // A plain line that happens to quote the marker leaves the card hidden.
    aeAnsweredDequeued(undefined);
    aeAnsweredDequeued({ kind: "explain", itemId: "c1" });
    expect(aeShownItems(items).map((i) => i.id)).toEqual(["step:s1:a"]);
    aeAnsweredDequeued({ kind: "answer", itemId: "c2" });
    expect(aeShownItems(items).map((i) => i.id)).toEqual(["c2", "step:s1:a"]);
  });

  it("keeps the hidden cards through a read that could not see every source", () => {
    aeHideAnswered("c1");
    aeShownItems([{ id: "c2" }], false);
    expect(aeAnsweredHidden("c1")).toBe(true);
    aeShownItems([{ id: "c2" }], true);
    expect(aeAnsweredHidden("c1")).toBe(false);
  });

  it("hides again after a reload the cards whose answers still wait in the queue", () => {
    aeHideRestoredAnswers([
      { aeAction: { kind: "answer", itemId: "c1" } },
      { aeAction: { kind: "answer", itemId: "c2" }, requiresRetry: true },
      { aeAction: { kind: "explain", itemId: "step:s1:a" } },
      {},
    ]);
    expect(aeAnsweredHidden("c1")).toBe(true);
    // A line held for Retry shows its card with the not-sent line.
    expect(aeAnswerFailed("c2")).toBe(true);
    expect(aeShownItems(items).map((i) => i.id)).toEqual(["c2", "step:s1:a"]);
  });

  it("forgets a hidden card once the list drops it, so a restored card shows", () => {
    aeHideAnswered("c1");
    aeShownItems([{ id: "c2" }]);
    expect(aeAnsweredHidden("c1")).toBe(false);
    expect(aeShownItems(items)).toHaveLength(3);
  });
});
