import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AE_WAITING_QUERY_KEY, aeReadWaitingList, aeWaitingRefresher } from "./aeWaitingCards";

const card = { id: "card_a", kind: "task", session_id: "s1" };

describe("the waiting list while a chat works and reads are slow", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("finishes a read that takes longer than the gap between changes", async () => {
    const qc = new QueryClient();
    qc.setQueryData(AE_WAITING_QUERY_KEY, aeReadWaitingList({ items: [card] as never }));
    const read = vi.fn(
      () =>
        new Promise((done) => {
          setTimeout(() => done(aeReadWaitingList({ items: [] })), 12_000);
        }),
    );
    const stop = new QueryObserver(qc, {
      queryKey: AE_WAITING_QUERY_KEY,
      queryFn: read,
      staleTime: Infinity,
    }).subscribe(() => {});
    const refresher = aeWaitingRefresher(qc);
    for (let second = 0; second < 14; second += 1) {
      refresher.changed(["s1"]);
      // oxlint-disable-next-line no-await-in-loop -- the clock moves one second at a time
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(qc.getQueryData(AE_WAITING_QUERY_KEY)).toMatchObject({ items: [] });
    expect(read).toHaveBeenCalledTimes(1);
    refresher.dispose();
    stop();
  });
});
