import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

import {
  type AeQueuedAction,
  aeActionInFlight,
  aeActionNotSent,
  aeActionSending,
  aeQueuedSent,
  aeReadQueuedAction,
  aeResetActionsInFlight,
} from "@/lib/aeQueuedActions";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";

function respond(status = 200) {
  return { ok: status < 300, status, json: async () => ({}) } as Response;
}

const ANSWER: AeQueuedAction = { kind: "answer", itemId: "c1", sessionId: "s1", answer: "Yes" };

beforeEach(() => {
  fetchMock.mockReset();
  aeResetActionsInFlight();
});

describe("the write a sent line carries", () => {
  it("posts each kind to its route with its body", async () => {
    fetchMock.mockResolvedValue(respond());
    await aeQueuedSent(ANSWER, null);
    await aeQueuedSent({ kind: "explain", itemId: "c1", sessionId: "s1" }, null);
    await aeQueuedSent({ kind: "dismiss", itemId: "c1", sessionId: "s1", reason: "not_needed" }, null);
    await aeQueuedSent(
      {
        kind: "step-dismiss",
        itemId: "step:s1:s7",
        sessionId: "s1",
        stepId: "s7",
        stepName: "Run the tests",
        reason: "wrong_ask",
      },
      null,
    );
    expect(fetchMock.mock.calls.map(([url, init]) => [url, JSON.parse(init.body)])).toEqual([
      ["/v1/ae/cards/c1/answer", { answer: "Yes", deliver: "client" }],
      ["/v1/ae/cards/c1/explain", {}],
      ["/v1/ae/cards/c1/dismiss", { reason: "not_needed" }],
      ["/v1/ae/steps/dismiss", { session_id: "s1", step_id: "s7", reason: "wrong_ask" }],
    ]);
  });

  it("takes a 409 or 404 quietly and refreshes the waiting list", async () => {
    const client = new QueryClient();
    const refresh = vi.spyOn(client, "invalidateQueries");
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(respond(409)).mockResolvedValueOnce(respond(404));
    await aeQueuedSent(ANSWER, client);
    await aeQueuedSent(ANSWER, client);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledWith({ queryKey: AE_WAITING_QUERY_KEY });
    expect(debug).toHaveBeenCalledTimes(2);
    debug.mockRestore();
  });

  it("retries a network failure once, then leaves it", async () => {
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    fetchMock.mockRejectedValue(new TypeError("offline"));
    await aeQueuedSent(ANSWER, null);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockReset();
    fetchMock.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(respond());
    await aeQueuedSent(ANSWER, null);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    debug.mockRestore();
  });

  it("holds the item from the send until the list is read again", async () => {
    let finish: (r: Response) => void = () => {};
    fetchMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    );
    aeActionSending(ANSWER);
    expect(aeActionInFlight("c1")).toBe(ANSWER);
    const done = aeQueuedSent(ANSWER, null);
    finish(respond());
    await done;
    expect(aeActionInFlight("c1")).toBeNull();
    // A send that fails lets the row go back to answerable.
    aeActionSending(ANSWER);
    aeActionNotSent(ANSWER);
    expect(aeActionInFlight("c1")).toBeNull();
  });

  it("lets an earlier send's lapse never end a later retry's hold", () => {
    vi.useFakeTimers();
    try {
      // The first send fails and the line waits on Retry; the retry goes out a minute later.
      aeActionSending(ANSWER);
      aeActionNotSent(ANSWER);
      vi.advanceTimersByTime(60_000);
      aeActionSending(ANSWER);
      // The first send's 120 s timer fires here: the retry's hold stays.
      vi.advanceTimersByTime(60_000);
      expect(aeActionInFlight("c1")).toBe(ANSWER);
      // The retry's own timer still lapses it.
      vi.advanceTimersByTime(60_000);
      expect(aeActionInFlight("c1")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a stored action", () => {
  it("reads back only a whole, known action", () => {
    expect(aeReadQueuedAction(JSON.parse(JSON.stringify(ANSWER)))).toEqual(ANSWER);
    expect(aeReadQueuedAction({ kind: "answer", itemId: "c1", sessionId: "s1" })).toBeUndefined();
    expect(aeReadQueuedAction({ kind: "dismiss", itemId: "c", sessionId: "s" })).toBeUndefined();
    expect(
      aeReadQueuedAction({ kind: "step-dismiss", itemId: "x", sessionId: "s", reason: "not_needed" }),
    ).toBeUndefined();
    expect(aeReadQueuedAction({ kind: "nuke", itemId: "c", sessionId: "s" })).toBeUndefined();
    expect(aeReadQueuedAction("answer")).toBeUndefined();
  });
});
