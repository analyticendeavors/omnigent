import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

import {
  type AeWaitingItem,
  aeNotifyText,
  aeOpenCardCounts,
  aeWaitingCardFor,
  aeWaitingIsCard,
  aeWaitingOrder,
} from "./aeWaitingCards";

const item = (over: Partial<AeWaitingItem>): AeWaitingItem => ({
  id: "card_1",
  kind: "decide",
  text: "Ship it?",
  choices: [],
  pictures: [],
  session_id: "s1",
  session_title: "Drizzle List",
  asked_at: 100,
  url: "/c/s1?message=m1",
  ...over,
});

beforeEach(() => fetchMock.mockReset());

describe("aeWaitingCards", () => {
  it("tells cards from steps, merges and stopped chats", () => {
    expect(aeWaitingIsCard(item({}))).toBe(true);
    expect(aeWaitingIsCard(item({ id: "step:s1:t1" }))).toBe(false);
    expect(aeWaitingIsCard(item({ id: "merge:o/r#1" }))).toBe(false);
    expect(aeWaitingIsCard(item({ id: "stopped:s1" }))).toBe(false);
  });

  it("puts cards first, decide then task then look, oldest first, the rest as served", () => {
    const order = aeWaitingOrder([
      item({ id: "look", kind: "look", asked_at: 1 }),
      item({ id: "d-new", asked_at: 300 }),
      item({ id: "step:s1:a", kind: "task", asked_at: 5 }),
      item({ id: "d-old", asked_at: 200 }),
      item({ id: "task", kind: "task", asked_at: 2 }),
      item({ id: "merge:o/r#2", kind: "merge" }),
    ]).map((i) => i.id);
    expect(order).toEqual(["d-old", "d-new", "task", "look", "step:s1:a", "merge:o/r#2"]);
  });

  it("counts each chat's open question cards, never a step, a merge or a stopped chat", () => {
    const counts = aeOpenCardCounts([
      item({ id: "card_a", session_id: "s1" }),
      item({ id: "card_b", kind: "look", session_id: "s1" }),
      item({ id: "card_c", kind: "task", session_id: "s2" }),
      item({ id: "step:s3:t1", kind: "task", session_id: "s3" }),
      item({ id: "stopped:s4", kind: "stopped", session_id: "s4" }),
      item({ id: "merge:o/r#2", kind: "merge", session_id: null }),
    ]);
    expect([...counts]).toEqual([
      ["s1", 2],
      ["s2", 1],
    ]);
  });

  it("cuts a notification's text to 120 characters", () => {
    const long = "x".repeat(200);
    expect(aeNotifyText(long)).toHaveLength(120);
    expect(aeNotifyText(long).endsWith("…")).toBe(true);
    expect(aeNotifyText("  short\n text ")).toBe("short text");
  });

  it("finds a chat's open question card for its notification, never a step", async () => {
    const items = [
      item({ id: "step:s1:t1", kind: "task" }),
      item({ id: "card_b", session_id: "s1", asked_at: 300 }),
      item({ id: "card_a", session_id: "s1", asked_at: 200 }),
    ];
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ items, counts: {}, total: 3, degraded: [] }),
    });
    const client = new QueryClient();
    expect((await aeWaitingCardFor(client, "s1"))?.id).toBe("card_a");
    expect(await aeWaitingCardFor(client, "s9")).toBeNull();
  });

  it("finds only a card asked since the chat started running (review round 1)", async () => {
    const items = [
      item({ id: "card_old", session_id: "s1", asked_at: 100 }),
      item({ id: "card_new", session_id: "s1", asked_at: 500 }),
    ];
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ items, counts: {}, total: 2, degraded: [] }),
    });
    const client = new QueryClient();
    expect((await aeWaitingCardFor(client, "s1", 400_000))?.id).toBe("card_new");
    expect(await aeWaitingCardFor(client, "s1", 600_000)).toBeNull();
  });

  it("answers none when the list cannot be read", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    expect(await aeWaitingCardFor(new QueryClient(), "s1")).toBeNull();
  });
});
