// Tests for the one-time wake-up helpers: the parser, the "Once, ..." line and the cancel call.

import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/identity", () => ({ authenticatedFetch: mocks.fetch }));

import {
  AE_WAKEUP_POSTING_TEXT,
  aeWakeupOf,
  cancelAeWakeup,
  listAeWakeups,
  wakeupWhen,
} from "./aeWakeups";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => mocks.fetch.mockReset());

describe("aeWakeupOf", () => {
  const good = { id: "w1", session_id: "s", at: 1000, note: "look", state: "pending" };
  it("reads a record", () => {
    expect(aeWakeupOf(good)).toEqual({
      id: "w1",
      sessionId: "s",
      at: 1000,
      note: "look",
      state: "pending",
      reason: null,
    });
  });
  it("drops records without an id, a time or a known state", () => {
    expect(aeWakeupOf({ ...good, id: "" })).toBeNull();
    expect(aeWakeupOf({ ...good, at: "soon" })).toBeNull();
    expect(aeWakeupOf({ ...good, state: "weird" })).toBeNull();
    expect(aeWakeupOf(null)).toBeNull();
  });
});

describe("wakeupWhen", () => {
  const now = new Date(2026, 11, 15, 9, 0);
  const at = (d: Date) => d.getTime() / 1000;
  it("says today, tomorrow, a weekday and a far date", () => {
    expect(wakeupWhen(at(new Date(2026, 11, 15, 18, 5)), now)).toMatch(/^Once, today .*6:05/);
    expect(wakeupWhen(at(new Date(2026, 11, 16, 18, 5)), now)).toMatch(/^Once, tomorrow .*6:05/);
    expect(wakeupWhen(at(new Date(2026, 11, 18, 18, 5)), now)).toMatch(/^Once, Fri .*6:05/);
    expect(wakeupWhen(at(new Date(2027, 0, 20, 18, 5)), now)).toMatch(/^Once, Jan 20, .*6:05/);
  });
});

describe("listAeWakeups and cancelAeWakeup", () => {
  it("lists the chat's wake-ups and skips bad records", async () => {
    mocks.fetch.mockResolvedValue(
      json(200, { wakeups: [{ id: "w1", at: 5, state: "fired" }, { id: "" }] }),
    );
    const list = await listAeWakeups("conv_me");
    expect(mocks.fetch).toHaveBeenCalledWith("/v1/ae/sessions/conv_me/wakeups");
    expect(list.map((w) => w.id)).toEqual(["w1"]);
  });
  it("sends DELETE and resolves on 200", async () => {
    mocks.fetch.mockResolvedValue(json(200, { state: "cancelled" }));
    await cancelAeWakeup("w1");
    expect(mocks.fetch).toHaveBeenCalledWith("/v1/ae/wakeups/w1", { method: "DELETE" });
  });
  it("maps a 409 posting and a 404 to errors", async () => {
    mocks.fetch.mockResolvedValueOnce(
      json(409, { error: { code: "conflict", message: "posting", state: "posting" } }),
    );
    await expect(cancelAeWakeup("w1")).rejects.toThrow(AE_WAKEUP_POSTING_TEXT);
    mocks.fetch.mockResolvedValueOnce(
      json(404, { error: { code: "not_found", message: "no wake-up w1" } }),
    );
    await expect(cancelAeWakeup("w1")).rejects.toThrow("no wake-up w1");
  });
});
