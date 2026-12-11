import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { aeAnsweredHidden, aeResetAnsweredHere } from "@/lib/aeAnsweredHere";
import { useAeComposerAnswer } from "@/lib/aeComposerAnswer";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { useChatStore } from "@/store/chatStore";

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
  const client = new QueryClient();
  client.setQueryData(AE_WAITING_QUERY_KEY, {
    items,
    counts: {},
    total: items.length,
    degraded: [],
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useAeComposerAnswer(sessionId), { wrapper }).result.current;
}

beforeEach(() => {
  aeResetAnsweredHere();
  useChatStore.setState({ queuedMessages: [] });
});

describe("composer text equal to a choice", () => {
  it("answers the one card that offers it: hidden here, its line queued with the marker", () => {
    expect(hook([look()])("build as drawn")).toBe(true);
    expect(aeAnsweredHidden("card_look")).toBe(true);
    expect(useChatStore.getState().queuedMessages.map((m) => m.text)).toEqual([
      expect.stringMatching(/Build as drawn \[card card_look\]$/),
    ]);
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
