// W2: a pop-up and a stuck chat on the list are answered in their chat, never as a card.
import { describe, expect, it } from "vitest";

import { aeWaitingIsCard, aeWaitingKindLabel } from "@/lib/aeWaitingCards";

describe("W2: pop-ups and stuck chats from the list", () => {
  it("never treats a pop-up or a stuck chat as a question card", () => {
    expect(aeWaitingIsCard({ id: "prompt:el_1" })).toBe(false);
    expect(aeWaitingIsCard({ id: "stuck:c1" })).toBe(false);
    expect(aeWaitingKindLabel("prompt")).toBe("POP-UP");
    expect(aeWaitingKindLabel("stuck")).toBe("STUCK");
  });
});

describe("W2: the dock's list", () => {
  it("lists a helper's pop-up and a stuck chat, and leaves this chat's own pop-up to its card", async () => {
    const { aeInboxItems } = await import("@/lib/aeWaitingInbox");
    const base = { text: "t", choices: [], pictures: [], asked_at: null, url: "" };
    const items = [
      { ...base, id: "prompt:el_1", kind: "prompt" as const, session_id: "child_1" },
      { ...base, id: "prompt:el_2", kind: "prompt" as const, session_id: "lead" },
      { ...base, id: "stuck:c9", kind: "stuck" as const, session_id: "c9" },
    ];
    const ids = aeInboxItems(items as never, null, "lead").map((i) => i.id);
    expect(ids).toEqual(["prompt:el_1", "stuck:c9"]);
  });
});
