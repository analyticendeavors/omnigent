// What the owner is told when an act on the waiting list comes too late (2026-12-16).
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetched = vi.hoisted(() => vi.fn());
const toasted = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetched }));
vi.mock("sonner", () => ({ toast: toasted }));

import { aeBindWaitingClient } from "@/lib/aeServerQueue";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { aeAnswerItem, aeClearItem } from "@/lib/aeWaitingInbox";
import { useChatStore } from "@/store/chatStore";

const card = {
  id: "card_a",
  kind: "decide",
  text: "Which budget?",
  choices: ["$10", "$20"],
  pictures: [],
  session_id: "s1",
  asked_at: 0,
} as unknown as AeWaitingItem;

const refuse = (error: object) =>
  fetched.mockImplementation(() => Promise.resolve(Response.json({ error }, { status: 409 })));
const lastToast = () => toasted.mock.calls.at(-1) as [string, { action?: { onClick: () => void } }];

describe("an act that comes too late", () => {
  const enqueueFor = vi.fn();
  beforeEach(() => {
    toasted.mockClear();
    enqueueFor.mockClear();
    aeBindWaitingClient(new QueryClient());
    useChatStore.setState({ enqueueFor } as never);
    refuse({ message: "that question was already answered or closed", settled: true });
  });

  it("says the question was closed and offers the answer as a message, sent only on a press", async () => {
    aeAnswerItem(card, "$10");
    await vi.waitFor(() => expect(toasted).toHaveBeenCalledTimes(1));
    const [words, opts] = lastToast();
    expect(words).toBe("That question was already answered or closed. Your answer was not sent.");
    expect(enqueueFor).not.toHaveBeenCalled();
    opts.action!.onClick();
    expect(enqueueFor).toHaveBeenCalledTimes(1);
    expect(enqueueFor.mock.calls[0]!.slice(0, 2)).toEqual(["s1", expect.stringContaining("$10")]);
  });

  it("gives a typed answer back to the box instead of offering to send it too", async () => {
    const back = vi.fn(() => true);
    aeAnswerItem(card, "$10", back);
    await vi.waitFor(() => expect(back).toHaveBeenCalledTimes(1));
    expect(lastToast()[1].action).toBeUndefined();
  });

  it("says nothing was sent for a dismissal, and never that it is open again", async () => {
    aeClearItem(card, "not_needed");
    await vi.waitFor(() => expect(toasted).toHaveBeenCalledTimes(1));
    expect(lastToast()[0]).toBe("That was already answered or closed. Nothing was sent.");
  });

  it("keeps 'It is open again' and the server's reason for any other refusal", async () => {
    refuse({ message: "this chat is archived" });
    aeAnswerItem(card, "$10");
    await vi.waitFor(() => expect(toasted).toHaveBeenCalledTimes(1));
    expect(lastToast()[0]).toBe("Could not record it: this chat is archived. It is open again.");
  });
});
