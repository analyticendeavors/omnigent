import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AE_FLUSHABLE_STATUSES,
  AE_STATUS_FRESH_MS,
  aeFetchedStatus,
  aeReadMissingStatuses,
  aeResetFetchedStatuses,
} from "@/lib/aeQueueFlushStatus";

beforeEach(() => aeResetFetchedStatuses());

describe("status reads for chats missing from the sidebar", () => {
  it("takes a turn when idle, waiting or failed, never while running", () => {
    expect([...AE_FLUSHABLE_STATUSES].sort()).toEqual(["failed", "idle", "waiting"]);
    expect(AE_FLUSHABLE_STATUSES.has("running")).toBe(false);
  });

  it("reads each chat once, keeps it a few seconds, then flushes again", async () => {
    const fetchStatus = vi.fn(async () => "idle");
    const onRead = vi.fn();
    aeReadMissingStatuses(["a", "a"], fetchStatus, onRead);
    aeReadMissingStatuses(["a"], fetchStatus, onRead);
    await vi.waitFor(() => expect(onRead).toHaveBeenCalledTimes(1));
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    expect(aeFetchedStatus("a")).toBe("idle");
    expect(aeFetchedStatus("a", Date.now() + AE_STATUS_FRESH_MS + 1)).toBeUndefined();
  });

  it("remembers a failed read as unknown, without flushing", async () => {
    const fetchStatus = vi.fn(async () => {
      throw new Error("gone");
    });
    const onRead = vi.fn();
    aeReadMissingStatuses(["b"], fetchStatus, onRead);
    await vi.waitFor(() => expect(fetchStatus).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    aeReadMissingStatuses(["b"], fetchStatus, onRead);
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    expect(onRead).not.toHaveBeenCalled();
    expect(aeFetchedStatus("b")).toBeUndefined();
  });
});
