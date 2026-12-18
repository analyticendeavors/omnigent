import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AeStartCard } from "@/components/AeStartCard";
import type { AnyBlock } from "@/lib/blocks";
import {
  aeHoldIdOf,
  aePendingHoldCard,
  aeSetStartCardOn,
  aeStartQuestion,
  aeSwapOwns,
} from "@/lib/aeStartCard";
import { useChatStore } from "@/store/chatStore";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", async (original) => ({
  ...(await original<object>()),
  authenticatedFetch: fetchMock,
}));

const SID = "conv_a";
const blank = { agent: null, depth: 0, turn: 0, timestamp: 0, responseId: "", itemId: "card" };
const card = (id = "elicit_hold_h1", status: "pending" | "responded" = "pending"): AnyBlock =>
  ({
    type: "elicitation",
    ctx: blank,
    elicitationId: id,
    message: "",
    phase: "input",
    policyName: "ae_slot_cap",
    contentPreview: "",
    requestedSchema: {},
    status,
  }) as AnyBlock;

const facts = {
  on: true,
  limit: 4,
  used: 4,
  others: 0,
  chats: [
    { id: "c1", title: "Drizzle List Ctd.", why: "answering now" },
    { id: "c2", title: "StreamYard Asset Pack", why: "a job is running" },
  ],
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const posts = () =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === "POST")
    .map(([url, init]) => [url, JSON.parse(init.body)]);

const draw = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AeStartCard sessionId={SID} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
    Promise.resolve(init?.method === "POST" ? json({ ok: true }) : json(facts)),
  );
  aeSetStartCardOn(null);
  useChatStore.setState({ conversationId: SID, blocks: [card()] });
});
afterEach(() => {
  cleanup();
  useChatStore.setState({ conversationId: null, blocks: [] });
});

describe("the words", () => {
  it("asks with the server's count", () => {
    expect(aeStartQuestion(4)).toBe("4 chats are at work. Start this one as the 5th?");
    expect(aeStartQuestion(1)).toBe("1 chat is at work. Start this one as the 2nd?");
    expect(aeStartQuestion(2)).toBe("2 chats are at work. Start this one as the 3rd?");
    expect(aeStartQuestion(10)).toBe("10 chats are at work. Start this one as the 11th?");
    expect(aeStartQuestion(20)).toBe("20 chats are at work. Start this one as the 21st?");
  });

  it("knows a limit card and owns it only while the server has the card on", () => {
    expect(aeHoldIdOf("elicit_hold_h1")).toBe("h1");
    expect(aeHoldIdOf("elicit_other")).toBeNull();
    expect(aePendingHoldCard([card("elicit_hold_h1", "responded")], SID)).toBeNull();
    expect(aePendingHoldCard([card()], SID)).toBe("elicit_hold_h1");
    expect(aeSwapOwns("elicit_hold_h1", null)).toBe(false);
    expect(aeSwapOwns("elicit_hold_h1", false)).toBe(false);
    expect(aeSwapOwns("elicit_hold_h1", true)).toBe(true);
    expect(aeSwapOwns("elicit_other", true)).toBe(false);
  });
});

describe("AeStartCard", () => {
  it("shows the question, the buttons and one tile per chat at work", async () => {
    draw();
    expect(await screen.findByText("4 chats are at work. Start this one as the 5th?")).toBeTruthy();
    expect(screen.getByText("Ready to start")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start it" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
    expect(screen.getByText("Not now puts your words back in the box")).toBeTruthy();
    expect(screen.getAllByTestId("ae-start-tile")).toHaveLength(2);
    expect(screen.getByText("a job is running")).toBeTruthy();
    const url = String(fetchMock.mock.calls[0]![0]);
    expect(url).toBe(`/v1/ae/start-card?session_id=${SID}`);
  });

  it("Start it, Not now and Park it each post one answer", async () => {
    for (const [name, body] of [
      ["Start it", { answer: "start" }],
      ["Not now", { answer: "not_now" }],
      ["Park StreamYard Asset Pack and start this chat", { answer: "park", park_id: "c2" }],
    ] as const) {
      fetchMock.mockClear();
      const view = draw();
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      const button = await screen.findByRole("button", { name });
      fireEvent.click(button);
      fireEvent.click(button);
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await waitFor(() => expect(posts()).toEqual([["/v1/ae/held/h1/start", body]]));
      view.unmount();
    }
  });

  it("a press already answered elsewhere is no error", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(init?.method === "POST" ? json({}, 409) : json(facts)),
    );
    draw();
    fireEvent.click(await screen.findByRole("button", { name: "Start it" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says what failed and lets the person press again", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === "POST"
          ? json({ error: { message: "Not parked: the server answered 500. Try again." } }, 502)
          : json(facts),
      ),
    );
    draw();
    fireEvent.click(await screen.findByRole("button", { name: /Park Drizzle/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("Not parked");
    expect(screen.getByRole("button", { name: "Start it" })).not.toHaveProperty("disabled", true);
  });

  it("stays away, and leaves the approval card, when the server has it off", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json({ on: false })));
    draw();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    expect(screen.queryByTestId("ae-start-card")).toBeNull();
    expect(aeSwapOwns("elicit_hold_h1")).toBe(false);
  });

  it("is not shown without an open limit card", () => {
    useChatStore.setState({ blocks: [card("elicit_hold_h1", "responded")] });
    draw();
    expect(screen.queryByTestId("ae-start-card")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
