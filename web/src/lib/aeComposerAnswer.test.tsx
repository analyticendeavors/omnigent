import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));
const toastMock = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: toastMock }));

import { useAeComposerAnswer } from "@/lib/aeComposerAnswer";
import { AE_COMPOSER_INSERT_EVENT } from "@/lib/aeComposerInsert";
import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { useChatStore } from "@/store/chatStore";

let client: QueryClient;

const look = (over: Partial<AeWaitingItem> = {}): AeWaitingItem => ({
  id: "card_look",
  kind: "look",
  text: "Look at the mock",
  choices: ["Build as drawn", "Change it"],
  pictures: [],
  session_id: "s1",
  session_title: "Chat",
  asked_at: 0,
  url: "/c/s1",
  ...over,
});

function hook(items: AeWaitingItem[], sessionId = "s1") {
  client = new QueryClient();
  client.setQueryData(AE_WAITING_QUERY_KEY, {
    items,
    counts: {},
    total: items.length,
    degraded: [],
    queued: [],
    counts_by_session: { [sessionId]: items.length },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useAeComposerAnswer(sessionId), { wrapper }).result.current;
}

beforeEach(() => {
  fetchMock.mockReset();
  toastMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ queue_id: "q1" }) });
  useChatStore.setState({ queuedMessages: [] });
});

describe("composer text equal to a choice", () => {
  it("answers the one card that offers it: recorded on the server and queued in the list", () => {
    expect(hook([look()])("build as drawn")).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe("/v1/ae/cards/card_look/answer");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      answer: "Build as drawn",
      deliver: "queue",
    });
    const list = client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;
    expect(list.items).toEqual([]);
    expect(list.queued.map((one) => [one.id, one.state])).toEqual([["card_look", "queued"]]);
    expect(list.queued[0].queued_line).toMatch(/Build as drawn \[card card_look\]$/);
    // The browser's chat queue no longer carries a card's answer.
    expect(useChatStore.getState().queuedMessages).toEqual([]);
  });

  it("leaves the send alone when two cards offer it, files ride along, or nothing matches", () => {
    expect(hook([look(), look({ id: "card_two" })])("Build as drawn")).toBe(false);
    expect(hook([look()])("Build as drawn", [new File(["x"], "a.txt")])).toBe(false);
    expect(hook([look()])("Build it")).toBe(false);
    expect(useChatStore.getState().queuedMessages).toEqual([]);
  });

  it("skips a card already answered here", () => {
    const send = hook([look()]);
    expect(send("Build as drawn")).toBe(true);
    expect(send("Change it")).toBe(false);
  });
});

// Review round 1, G7: a refused answer cleared what the owner typed and only toasted.
describe("G7: a refused answer from the composer", () => {
  it("puts the typed words back in the message box", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ detail: "This card was closed" }),
    });
    const inserted: string[] = [];
    const onInsert = (e: Event) => inserted.push((e as CustomEvent<{ text: string }>).detail.text);
    window.addEventListener(AE_COMPOSER_INSERT_EVENT, onInsert);
    try {
      expect(hook([look()])("build as drawn ")).toBe(true);
      await vi.waitFor(() => expect(inserted).toEqual(["build as drawn "]));
    } finally {
      window.removeEventListener(AE_COMPOSER_INSERT_EVENT, onInsert);
    }
  });

  it("never puts them in another chat's message box", async () => {
    let refuse = (_: unknown) => {};
    fetchMock.mockReturnValue(
      new Promise((done) => {
        refuse = done;
      }),
    );
    const onInsert = vi.fn();
    window.addEventListener(AE_COMPOSER_INSERT_EVENT, onInsert);
    try {
      hook([look()]);
      const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
      const view = renderHook(({ chat }) => useAeComposerAnswer(chat), {
        wrapper,
        initialProps: { chat: "s1" },
      });
      expect(view.result.current("build as drawn")).toBe(true);
      view.rerender({ chat: "s2" });
      refuse({ ok: false, status: 500, json: async () => ({}) });
      await vi.waitFor(() => expect(toastMock).toHaveBeenCalled());
      expect(onInsert).not.toHaveBeenCalled();
      const [, options] = toastMock.mock.calls[0] as [string, { action: { onClick: () => void } }];
      options.action.onClick();
      const [line] = useChatStore.getState().queuedMessages;
      expect(line.conversationId).toBe("s1");
      expect(line.text).toContain("Build as drawn");
    } finally {
      window.removeEventListener(AE_COMPOSER_INSERT_EVENT, onInsert);
    }
  });
});
