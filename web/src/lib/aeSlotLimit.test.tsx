// Tests for the server's slot limit in the UI (omnigent-ae, 2026-09-24):
// `limit` from `GET /v1/ae/capacity`, three only until it answers.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock("@/lib/identity", () => ({ authenticatedFetch: mocks.fetch }));

import {
  AE_SLOT_LIMIT_QUERY_KEY,
  aeRestingIdsOf,
  fetchAeSlotLimit,
  fetchAeSlotRules,
  parseAeSlotLimit,
  readAeSlotLimit,
  refreshAeSlotLimit,
  rememberAeSlotLimit,
  useAeHelpersCount,
  useAeSlotLimit,
} from "./aeSlotLimit";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function Probe() {
  return <span data-testid="limit">{useAeSlotLimit()}</span>;
}

function renderProbe(qc: QueryClient) {
  return render(
    <QueryClientProvider client={qc}>
      <Probe />
    </QueryClientProvider>,
  );
}

// A block body: a function returned from beforeEach runs as its teardown.
beforeEach(() => {
  mocks.fetch.mockReset();
});
afterEach(cleanup);

describe("parseAeSlotLimit", () => {
  it("takes a whole number of one or more and nothing else", () => {
    expect(parseAeSlotLimit(4)).toBe(4);
    expect(parseAeSlotLimit(1)).toBe(1);
    for (const bad of [0, -1, 3.5, "4", null, undefined]) {
      expect(parseAeSlotLimit(bad)).toBeNull();
    }
  });
});

describe("fetchAeSlotLimit", () => {
  it("reads limit from the capacity route", async () => {
    mocks.fetch.mockResolvedValue(json(200, { limit: 4, working: [] }));
    await expect(fetchAeSlotLimit()).resolves.toBe(4);
    expect(mocks.fetch).toHaveBeenCalledWith("/v1/ae/capacity", { method: "GET" });
  });

  it("throws when the route fails or carries no limit", async () => {
    mocks.fetch.mockResolvedValueOnce(json(404, { detail: "Not Found" }));
    await expect(fetchAeSlotLimit()).rejects.toThrow("404");
    mocks.fetch.mockResolvedValueOnce(json(200, { working: [] }));
    await expect(fetchAeSlotLimit()).rejects.toThrow("no slot limit");
  });
});

describe("rememberAeSlotLimit and readAeSlotLimit", () => {
  it("falls back to three, then keeps what a capacity answer carried", () => {
    const qc = new QueryClient();
    expect(readAeSlotLimit(qc)).toBe(3);
    expect(rememberAeSlotLimit(qc, "five")).toBeNull();
    expect(readAeSlotLimit(qc)).toBe(3);
    expect(rememberAeSlotLimit(qc, 5)).toBe(5);
    expect(readAeSlotLimit(qc)).toBe(5);
  });
});

describe("useAeSlotLimit", () => {
  it("shows three until the server answers, then the server's limit", async () => {
    let answer: (response: Response) => void = () => undefined;
    mocks.fetch.mockReturnValue(
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
    );
    const qc = new QueryClient();
    renderProbe(qc);
    expect(screen.getByTestId("limit")).toHaveTextContent("3");
    answer(json(200, { limit: 4 }));
    await waitFor(() => expect(screen.getByTestId("limit")).toHaveTextContent("4"));
    expect(qc.getQueryData(AE_SLOT_LIMIT_QUERY_KEY)).toBe(4);
  });

  it("takes the limit and the helpers setting from one answer", async () => {
    mocks.fetch.mockResolvedValue(json(200, { limit: 5, helpers_count: true }));
    const qc = new QueryClient();
    function Both() {
      return (
        <span data-testid="both">
          {useAeSlotLimit()}/{String(useAeHelpersCount())}
        </span>
      );
    }
    render(
      <QueryClientProvider client={qc}>
        <Both />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("both")).toHaveTextContent("5/true"));
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("asks again after a policy save instead of sharing a request begun before it", async () => {
    let finishOld: (res: Response) => void = () => {};
    mocks.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finishOld = resolve;
      }),
    );
    const qc = new QueryClient();
    const old = fetchAeSlotRules();
    mocks.fetch.mockResolvedValueOnce(json(200, { limit: 6, helpers_count: true }));
    await refreshAeSlotLimit(qc);
    const fresh = await fetchAeSlotRules();
    expect(fresh).toEqual({ limit: 6, helpersCount: true, slotsUsed: null, restingIds: [] });
    expect(mocks.fetch.mock.calls.length).toBeGreaterThanOrEqual(2);
    finishOld(json(200, { limit: 3, helpers_count: false }));
    await expect(old).resolves.toEqual({ limit: 3, helpersCount: false, slotsUsed: null, restingIds: [] });
  });

  it("stays on three when the route cannot answer", async () => {
    mocks.fetch.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    renderProbe(new QueryClient());
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
    expect(screen.getByTestId("limit")).toHaveTextContent("3");
  });
});

describe("aeRestingIdsOf", () => {
  // Shape of a real GET /v1/ae/capacity answer (the server spreads each status group
  // to the top level), copied from the held messages server test with one resting row.
  const row = (id: string) => ({
    id,
    title: "Busy",
    status: "working",
    live_status: null,
    blocked: false,
    failed: false,
    started: 1700000000,
    elapsed_s: 97582628,
    next: null,
    gate: null,
    fork: null,
    overflow: false,
    task: null,
    elapsed: "1129d 10h",
    family: id,
    helper: false,
  });
  const capacity = {
    limit: 3,
    helpers_count: false,
    own_helper: null,
    others_working: 0,
    slots_used: 1,
    moon: true,
    now: "2026-12-18T08:30:28+00:00",
    today: "2026-12-18",
    timezone: "UTC",
    working: [row("c6265312d9514f9694a6900d4f41b037")],
    resting: [{ ...row("a"), quiet_since: 1700000100 }, { id: 4 }, null, row("b")],
    blocked: [],
    review: [],
    parked: [],
    reference: [],
    unlabelled_running: [],
  };

  it("reads the resting rows' ids of a capacity answer", () => {
    expect(aeRestingIdsOf(capacity)).toEqual(["a", "b"]);
  });

  it("is none when the server has the moon off, or an older server says nothing", () => {
    expect(aeRestingIdsOf({ ...capacity, moon: false })).toEqual([]);
    expect(aeRestingIdsOf({ ...capacity, moon: undefined })).toEqual([]);
    expect(aeRestingIdsOf({ moon: true })).toEqual([]);
  });

  it("reaches the rules the sidebar reads", async () => {
    mocks.fetch.mockResolvedValueOnce(json(200, capacity));
    await expect(fetchAeSlotRules()).resolves.toEqual({
      limit: 3,
      helpersCount: false,
      slotsUsed: 1,
      restingIds: ["a", "b"],
    });
  });
});
