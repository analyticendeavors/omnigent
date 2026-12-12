// W2: a pop-up and a stuck chat on the list are answered in their chat, never as a card.
import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

import { authenticatedFetch } from "@/lib/identity";
import { aeCanAllow, aeResolvePrompt } from "@/lib/aePromptItem";
import { aeWaitingIsCard, aeWaitingKindLabel } from "@/lib/aeWaitingCards";

const fetched = vi.mocked(authenticatedFetch);
afterEach(() => fetched.mockReset());

const popup = {
  id: "prompt:el_1",
  kind: "prompt",
  session_id: "child_1",
  elicitation_id: "el_1",
  is_question: false,
};

describe("W2: pop-ups and stuck chats from the list", () => {
  it("never treats a pop-up or a stuck chat as a question card", () => {
    expect(aeWaitingIsCard({ id: "prompt:el_1" })).toBe(false);
    expect(aeWaitingIsCard({ id: "stuck:c1" })).toBe(false);
    expect(aeWaitingKindLabel("prompt")).toBe("POP-UP");
    expect(aeWaitingKindLabel("stuck")).toBe("STUCK");
  });

  it("allows a helper's tool pop-up through the helper's own resolve route", async () => {
    fetched.mockResolvedValue(Response.json({ queued: false }));
    const qc = new QueryClient();
    await aeResolvePrompt(qc, popup, true);
    expect(String(fetched.mock.calls[0][0])).toBe(
      "/v1/sessions/child_1/elicitations/el_1/resolve",
    );
    expect(JSON.parse(String((fetched.mock.calls[0][1] as RequestInit).body))).toEqual({
      action: "accept",
    });
  });

  it("offers no Allow for a question pop-up or a stuck chat", () => {
    expect(aeCanAllow(popup)).toBe(true);
    expect(aeCanAllow({ ...popup, is_question: true })).toBe(false);
    expect(aeCanAllow({ id: "stuck:c1", kind: "stuck", session_id: "c1" })).toBe(false);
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
