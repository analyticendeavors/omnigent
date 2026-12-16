// W5 (vote 4A): Dismiss on a stopped chat's row clears it on the server, in every tab.
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

import { type AeWaitingItem, type AeWaitingList, fetchAeWaiting } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { aeDismissStopped, aeDropRunning, aeWithoutStopped } from "@/lib/aeStoppedDismiss";

const row = (id: string, kind: string, session: string) =>
  ({
    id,
    kind,
    session_id: session,
    text: id,
    choices: [],
    pictures: [],
    asked_at: 0,
    url: "",
  }) as unknown as AeWaitingItem;

const LIST = {
  items: [row("stopped:c1", "stopped", "c1"), row("card_1", "vote", "c2")],
  queued: [],
  counts: { stopped: 1, vote: 1 },
  counts_by_session: { c1: 1, c2: 1 },
  total: 2,
  degraded: [],
} as unknown as AeWaitingList;

beforeEach(() => void fetchMock.mockReset());

describe("W5: Dismiss on a stopped chat", () => {
  it("drops the stopped row and its count, and leaves the rest", () => {
    const next = aeWithoutStopped(LIST, "c1");
    expect(next.items.map((i) => i.id)).toEqual(["card_1"]);
    expect(next.counts_by_session.c1).toBe(0);
    expect(next.total).toBe(1);
    expect(aeWithoutStopped(LIST, "c9")).toBe(LIST);
  });

  it("posts the chat's id to the stopped dismiss route", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    const qc = new QueryClient();
    qc.setQueryData(AE_WAITING_QUERY_KEY, LIST);
    await aeDismissStopped(qc, "c1");
    expect(fetchMock.mock.calls[0][0]).toBe("/v1/ae/stopped/dismiss");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ session_id: "c1" });
  });

  it("says why when the chat is no longer stopped", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 409 });
    const qc = new QueryClient();
    qc.setQueryData(AE_WAITING_QUERY_KEY, LIST);
    await expect(aeDismissStopped(qc, "c1")).rejects.toThrow("that chat is not stopped any more");
  });
});

describe("a stopped chat that runs again", () => {
  const ids = (list: AeWaitingList | undefined) => list?.items.map((i) => i.id);
  const seeded = () => {
    const qc = new QueryClient();
    qc.setQueryData(AE_WAITING_QUERY_KEY, { ...LIST, counts_by_family: { c1: 1, c2: 1 } });
    return { qc, held: () => qc.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY) };
  };

  it("leaves the list, with its counts, when its live status says running", () => {
    const { qc, held } = seeded();
    aeDropRunning(qc, [{ id: "c1", status: "running", turn_active: true }]);
    expect(ids(held())).toEqual(["card_1"]);
    expect(held()).toMatchObject({
      total: 1,
      counts_by_session: { c1: 0 },
      counts_by_family: { c1: 0 },
    });
  });

  it.each([
    ["still failed", { status: "failed" }],
    ["only its children run", { status: "running", turn_active: false }],
    ["a frame that names no status", {}],
  ])("stays: %s", (_why, frame) => {
    const { qc, held } = seeded();
    aeDropRunning(qc, [{ id: "c1", ...frame }]);
    expect(ids(held())).toEqual(["stopped:c1", "card_1"]);
  });

  it("is not brought back by a slow read that began before it ran, and shows if it stops again", async () => {
    const { qc } = seeded();
    const answers: ((r: unknown) => void)[] = [];
    fetchMock.mockImplementation(
      () =>
        new Promise((done) => {
          answers.push(done);
        }),
    );
    const reply = () => ({ ok: true, status: 200, json: async () => LIST });
    const slow = fetchAeWaiting();
    aeDropRunning(qc, [{ id: "c1", status: "running" }]);
    answers[0]!(reply());
    expect(ids(await slow)).toEqual(["card_1"]);
    const again = fetchAeWaiting();
    aeDropRunning(qc, [{ id: "c1", status: "failed" }]);
    answers[1]!(reply());
    expect(ids(await again)).toEqual(["stopped:c1", "card_1"]);
  });
});
