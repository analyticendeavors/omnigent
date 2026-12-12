// Round 4 part W: every counter reads the server's one waiting list.
import type { AeWaitingList } from "@/lib/aeWaitingCards";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

import { authenticatedFetch } from "@/lib/identity";
import {
  AE_WAITING_LIST_POLL_MS,
  aeOnYouCount,
  aeOpenCardCounts,
  aeResetWaitingTag,
  fetchAeWaiting,
} from "@/lib/aeWaitingCards";
import { aeTrackWaitLine, aeWaitWord, type AeProgressPlan } from "@/lib/aeProgress";

const fetched = vi.mocked(authenticatedFetch);

const body = {
  items: [{ id: "card_a", kind: "decide", session_id: "s1" }],
  queued: [{ id: "card_b", kind: "vote", session_id: "s1", state: "queued", queue_id: "q1" }],
  counts: { decide: 1 },
  counts_by_session: { s1: 1 },
  counts_by_family: { s1: 1 },
  total: 1,
  degraded: [],
};

afterEach(() => {
  fetched.mockReset();
  aeResetWaitingTag();
});

describe("W1: counters read the list's counts", () => {
  it("a chat's count is counts_by_session, whatever the items' kinds", () => {
    const list = {
      counts_by_session: { s1: 2, s2: 1 },
      items: [
        { id: "stuck:s1", kind: "stuck", session_id: "s1" },
        { id: "step:s1:a", kind: "task", session_id: "s1" },
      ],
    } as unknown as AeWaitingList;
    expect(aeOpenCardCounts(list).get("s1")).toBe(2);
    expect(aeOnYouCount(list, "s1")).toBe(2);
    expect(aeOnYouCount(list, "s1", new Set(["s2"]))).toBe(3);
  });
});

describe("W3: the list is polled with If-None-Match", () => {
  it("polls every 5 seconds", () => {
    expect(AE_WAITING_LIST_POLL_MS).toBe(5_000);
  });

  it("reads queued and the per-chat counts, sends the tag back and keeps the body on a 304", async () => {
    fetched.mockResolvedValueOnce(Response.json(body, { headers: { ETag: '"t1"' } }));
    const first = await fetchAeWaiting();
    expect(first.queued.map((i) => i.id)).toEqual(["card_b"]);
    expect(first.counts_by_session).toEqual({ s1: 1 });
    fetched.mockResolvedValueOnce(new Response(null, { status: 304 }));
    const second = await fetchAeWaiting();
    const sent = fetched.mock.calls[1][1] as RequestInit;
    expect((sent.headers as Record<string, string>)["If-None-Match"]).toBe('"t1"');
    expect(second).toBe(first);
  });
});

describe("W6: the track line names counts and what it waits on (vote 3A)", () => {
  const plan = (over: Partial<AeProgressPlan>): AeProgressPlan => ({
    left: 8,
    onYou: 1,
    waiting: 0,
    machineFinishAt: null,
    machineUnknown: 3,
    onYouAfter: 1,
    finishBasis: "lower_bound",
    behindYou: 3,
    overdue: 1,
    idle: 0,
    ...over,
  });

  it("says 1 overdue · after your vote", () => {
    expect(aeTrackWaitLine(plan({}), aeWaitWord("vote"))).toBe("1 overdue · after your vote");
    expect(aeTrackWaitLine(plan({ overdue: 0 }), aeWaitWord("merge"))).toBe("after your merge");
    expect(aeTrackWaitLine(plan({ overdue: 2, behindYou: 0 }), "vote")).toBe("2 overdue");
  });

  it("says nothing of its own when the finish is measured", () => {
    expect(aeTrackWaitLine(plan({ finishBasis: "measured" }), "vote")).toBeNull();
  });
});
