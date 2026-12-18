import { describe, expect, it } from "vitest";
import { aeWaitWord } from "@/lib/aeProgress";
import { aeWaitingIsCard, aeWaitingKindLabel } from "@/lib/aeWaitingCards";
import { aeInboxItems } from "@/lib/aeWaitingInbox";

describe("a start card from a chat in the waiting list", () => {
  const base = { text: "t", choices: [], pictures: [], asked_at: 1, url: "" };
  const items = [
    { ...base, id: "start:r1", kind: "start", session_id: "lead", start_id: "r1" },
    { ...base, id: "start:r2", kind: "start", session_id: "other", start_id: "r2" },
  ];

  it("is no question card and has its own label", () => {
    expect(aeWaitingIsCard({ id: "start:r1" })).toBe(false);
    expect(aeWaitingKindLabel("start")).toBe("START");
  });

  it("leaves this chat's own start card to the card above the box and lists another chat's", () => {
    const ids = aeInboxItems(items as never, null, "lead").map((i) => i.id);
    expect(ids).toEqual(["start:r2"]);
    expect(aeInboxItems(items as never, null, null)).toHaveLength(2);
  });

  it("reads as a start on the track", () => {
    expect(aeWaitWord("start")).toBe("start");
  });
});
