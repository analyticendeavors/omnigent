// A list read that began before the owner answered must not put the answered card back.
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

import { aeBindWaitingClient, aeQueueAct, aeUndoQueued } from "@/lib/aeServerQueue";
import {
  type AeWaitingItem,
  type AeWaitingList,
  aeCountsBySession,
  fetchAeWaiting,
} from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { aeWaitsOnOwner } from "@/lib/aeWaitsOnOwner";

const card = {
  id: "card_1",
  kind: "decide",
  text: "Ship it?",
  choices: ["Yes"],
  pictures: [],
  session_id: "c1",
  asked_at: 1,
  url: "/c/c1",
} as unknown as AeWaitingItem;
const open = () =>
  ({
    items: [card],
    queued: [],
    counts: { decide: 1 },
    counts_by_session: { c1: 1 },
    counts_by_family: { c1: 1 },
    total: 1,
    degraded: [],
  }) as unknown as AeWaitingList;

/** The server: list reads answer when the test lets them, posts by *reply*. */
let release: ((body: unknown) => void)[];
let reply: { ok: boolean; status: number; json: () => Promise<unknown> };
let qc: QueryClient;
let clock: number;

beforeEach(() => {
  clock = 1_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  release = [];
  reply = { ok: true, status: 200, json: async () => ({ queue_id: "qa_1" }) };
  fetchMock.mockReset().mockImplementation((_path: string, init?: RequestInit) => {
    if (init?.method === "POST") return Promise.resolve(reply);
    return new Promise((done) => {
      release.push((body) =>
        done({ ok: true, status: 200, headers: new Headers(), json: async () => body }),
      );
    });
  });
  qc = new QueryClient();
  qc.setQueryData(AE_WAITING_QUERY_KEY, open());
  aeBindWaitingClient(qc);
});
const answer = () => aeQueueAct(card, { kind: "answer", answer: "Yes" }, "Yes");

describe("a list read from before the answer", () => {
  it("shows the card as queued, whether it lands before or after the server took the answer", async () => {
    const early = fetchAeWaiting();
    clock += 10;
    const posting = answer();
    release[0](open());
    expect((await early).items).toEqual([]);

    const during = fetchAeWaiting();
    await posting;
    release[1](open());
    const list = await during;
    expect(list.items).toEqual([]);
    expect(list.queued[0]).toMatchObject({ id: "card_1", state: "queued" });
    expect(list.total).toBe(0);
    expect(list.counts_by_session.c1).toBe(0);
  });

  it("takes no one else's place in the count when the card was not counted any more", async () => {
    const sibling = { ...card, id: "card_2" };
    const early = fetchAeWaiting();
    clock += 10;
    await answer();
    release[0]({ ...open(), items: [{ ...card, answered_pending: true }, sibling] });
    const list = await early;
    expect(list.items.map((i) => i.id)).toEqual(["card_2"]);
    expect([list.total, list.counts_by_session.c1, list.counts.decide]).toEqual([1, 1, 1]);
  });

  it("believes a read that began after the server took it", async () => {
    clock += 10;
    await answer();
    clock += 10;
    const later = fetchAeWaiting();
    release[0](open()); // the queue gave it back: it is open again
    expect((await later).items.map((i) => i.id)).toEqual(["card_1"]);
  });

  it("does not hold a refused or undone answer", async () => {
    const before = fetchAeWaiting();
    clock += 10;
    reply = { ok: false, status: 500, json: async () => ({}) };
    await expect(answer()).rejects.toThrow();
    release[0](open());
    expect((await before).items).toHaveLength(1);

    reply = { ok: true, status: 200, json: async () => ({ queue_id: "qa_1" }) };
    const across = fetchAeWaiting();
    clock += 10;
    await answer();
    await aeUndoQueued("qa_1");
    release.at(-1)!(open());
    expect((await across).items).toHaveLength(1);
  });

  it("drops a card the server had already settled", async () => {
    const before = fetchAeWaiting();
    clock += 10;
    reply = {
      ok: false,
      status: 409,
      json: async () => ({ error: { message: "answered", settled: true } }),
    };
    await expect(answer()).rejects.toThrow("answered");
    release[0](open());
    const list = await before;
    expect(list.items).toEqual([]);
    expect(list.queued).toEqual([]);
  });
});

describe("what waits on the owner", () => {
  it("leaves out an answered item and a conflict its chat has first turn at", () => {
    expect(aeWaitsOnOwner(card)).toBe(true);
    expect(aeWaitsOnOwner({ ...card, answered_pending: true })).toBe(false);
    expect(aeWaitsOnOwner({ ...card, with_chat: true })).toBe(false);
    expect(aeCountsBySession({ items: [{ ...card, with_chat: true }] })).toEqual({});
  });
});
