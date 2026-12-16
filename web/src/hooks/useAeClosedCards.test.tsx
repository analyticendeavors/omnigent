import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useAeClosedCards } from "@/hooks/useAeClosedCards";
import { aeMoveToQueued } from "@/lib/aeServerQueue";
import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { useChatStore } from "@/store/chatStore";

const ctx = { agent: null, depth: 0, turn: 0, timestamp: 0, responseId: "r", itemId: null };
const close = (cardId: string, output: string | null) => [
  {
    type: "tool_group",
    ctx,
    executions: [
      { name: "mcp__ae__close_card", callId: `call_${cardId}`, arguments: { card_id: cardId } },
    ],
  },
  ...(output === null
    ? []
    : [{ type: "tool_result", ctx, name: "", callId: `call_${cardId}`, output }]),
];
const list = (): AeWaitingList => ({
  items: ["card_a", "card_b"].map(
    (id) => ({ id, kind: "decide", session_id: "s1", family_root: "s1" }) as AeWaitingItem,
  ),
  queued: [],
  counts: { decide: 2 },
  counts_by_session: { s1: 2 },
  counts_by_family: { s1: 2 },
  total: 2,
  degraded: [],
});

function setup(loaded = true) {
  const qc = new QueryClient();
  if (loaded) qc.setQueryData(AE_WAITING_QUERY_KEY, list());
  useChatStore.setState({ conversationId: "s1", blocks: [] });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  renderHook(() => useAeClosedCards("s1"), { wrapper });
  const land = (blocks: unknown[]) => act(() => useChatStore.setState({ blocks: blocks as never }));
  const held = () => qc.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;
  return { qc, land, held };
}

describe("a card the agent closes", () => {
  afterEach(() => useChatStore.setState({ conversationId: null, blocks: [] }));

  it.each([
    ["plain JSON", '{"closed": true, "card_id": "card_a"}'],
    ["JSON in a string", '[{"type":"text","text":"{\\"closed\\": true}"}]'],
  ])("leaves the list when its result lands (%s), and the list is read again", (_, output) => {
    const { qc, land, held } = setup();
    land(close("card_a", null));
    expect(held().items.map((one) => one.id)).toEqual(["card_a", "card_b"]);
    land(close("card_a", output));
    expect(held().items.map((one) => one.id)).toEqual(["card_b"]);
    expect(held().queued).toEqual([]);
    expect([held().total, held().counts_by_session.s1]).toEqual([1, 1]);
    expect(qc.getQueryState(AE_WAITING_QUERY_KEY)!.isInvalidated).toBe(true);
  });

  it("leaves the queued part too, so its Undo cannot open a closed card", () => {
    const { qc, land, held } = setup();
    act(() => {
      qc.setQueryData(AE_WAITING_QUERY_KEY, aeMoveToQueued(list(), "card_a", "A", "answer", "q1"));
    });
    land(close("card_a", '{"closed": true}'));
    expect([held().queued, held().total]).toEqual([[], 1]);
    expect(qc.getQueryState(AE_WAITING_QUERY_KEY)!.isInvalidated).toBe(true);
  });

  it("leaves a first list that lands after the close", async () => {
    const { qc, land, held } = setup(false);
    land(close("card_a", '{"closed": true}'));
    act(() => {
      qc.setQueryData(AE_WAITING_QUERY_KEY, list());
    });
    await waitFor(() => expect(held().items.map((one) => one.id)).toEqual(["card_b"]));
  });

  it("stays when the close was refused", () => {
    const { qc, land, held } = setup();
    land(close("card_a", '{"error": "Could not close the card: not yours"}'));
    expect(held().items).toHaveLength(2);
    expect(qc.getQueryState(AE_WAITING_QUERY_KEY)!.isInvalidated).toBe(false);
  });
});
