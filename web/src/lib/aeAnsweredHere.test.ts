import { beforeEach, describe, expect, it } from "vitest";
import {
  aeAnsweredDequeued,
  aeAnsweredHidden,
  aeAnswerFailed,
  aeAnswerNotSent,
  aeAnswerSendingAgain,
  aeHideAnswered,
  aeResetAnsweredHere,
  aeShownItems,
} from "@/lib/aeAnsweredHere";

const items = [{ id: "c1" }, { id: "c2" }, { id: "step:s1:a" }];

beforeEach(() => aeResetAnsweredHere());

describe("cards answered in this tab", () => {
  it("hides a card the moment its answer is queued, and keeps the same array while nothing changes", () => {
    expect(aeShownItems(items)).toBe(items);
    aeHideAnswered("c1", ["[card c1]"]);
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

  it("opens the card again when its queued line is deleted, by action or by marker", () => {
    aeHideAnswered("c1", ["[card c1]"]);
    aeHideAnswered("c2", ["[card c2]"]);
    aeAnsweredDequeued("Hold [card c1]");
    aeAnsweredDequeued("some long answer", "c2");
    expect(aeShownItems(items)).toHaveLength(3);
  });

  it("forgets a hidden card once the list drops it, so a restored card shows", () => {
    aeHideAnswered("c1");
    aeShownItems([{ id: "c2" }]);
    expect(aeAnsweredHidden("c1")).toBe(false);
    expect(aeShownItems(items)).toHaveLength(3);
  });
});
