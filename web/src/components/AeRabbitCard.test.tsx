import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AeRabbitCard } from "@/components/AeRabbitCard";
import type { AeProgressAsk, AeProgressView } from "@/lib/aeProgress";
import { aeWaitWord } from "@/lib/aeProgress";
import { aeRabbitRows, aeRabbitTitle, aeWorkTime } from "@/lib/aeRabbitCard";
import { type AeWaitingItem, aeWaitingIsCard, aeWaitingKindLabel } from "@/lib/aeWaitingCards";

const shown = vi.hoisted(() => ({ items: [] as unknown[], view: null as unknown }));
const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", async (original) => ({
  ...(await original<object>()),
  authenticatedFetch: fetchMock,
}));
vi.mock("@/hooks/useAeProgress", () => ({ useAeProgress: () => ({ data: shown.view }) }));
vi.mock("@/lib/aeWaitingCards", async (original) => ({
  ...(await original<object>()),
  useAeWaitingShown: () => shown.items,
}));

const item = (over: Partial<AeWaitingItem> = {}): AeWaitingItem => ({
  id: "rabbit:conv_a",
  kind: "rabbit",
  text: "4 h of work in this chat, 62 messages. Still one task?",
  choices: [],
  pictures: [],
  session_id: "conv_a",
  session_title: "Long haul",
  asked_at: 1,
  url: "/c/conv_a",
  work_s: 4.6 * 3600,
  messages: 62,
  can_hand_off: true,
  ...over,
});

/** Steps as `state` or `state@owner`. */
const ask = (title: string, ...steps: string[]) =>
  ({
    id: title,
    title,
    checkpoints: steps.map((step, i) => {
      const [state, owner = "agent"] = step.split("@");
      return { id: `${title}-${i}`, state, owner };
    }),
  }) as unknown as AeProgressAsk;
const view = (...asks: AeProgressAsk[]) => ({ hasRecord: true, asks }) as unknown as AeProgressView;

const draw = (client = new QueryClient()) =>
  render(
    <QueryClientProvider client={client}>
      <AeRabbitCard sessionId="conv_a" />
    </QueryClientProvider>,
  );
const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
const sent = () => fetchMock.mock.calls.map(([url, init]) => [url, JSON.parse(init.body).choice]);
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  shown.items = [item()];
  shown.view = null;
  fetchMock.mockReset().mockImplementation(async () => ok());
});
afterEach(cleanup);

describe("the words", () => {
  it("counts asks with a record and messages without one", () => {
    expect(aeRabbitTitle(item(), 3)).toBe("4 h of work in this chat, 3 asks. Still one task?");
    expect(aeRabbitTitle(item(), 1)).toContain("1 ask.");
    expect(aeRabbitTitle(item({ work_s: 2100 }), 0)).toBe(
      "35 min of work in this chat, 62 messages. Still one task?",
    );
    expect(aeWorkTime(0)).toBe("1 min");
  });

  it.each([
    [["done", "done"], "done", 100],
    [["dropped", "parked"], "done", 100],
    [["done", "needs_you", "next"], "waits for your answer", 33],
    [["done", "needs_you@pr:x", "dropped"], "waits for your answer", 50],
    [["done", "next@pr:x"], "one merge left", 50],
    [["next@pr:x", "running@pr:y"], "2 merges left", 0],
    [["next@pr:x", "running"], "2 steps left", 0],
    [["done", "done", "done", "running"], "1 step left", 75],
  ])("says %j as %s", (steps, state, percent) => {
    const [row] = aeRabbitRows(view(ask("A", ...steps))).rows;
    expect(row.state).toBe(state);
    expect(Math.round(row.percent)).toBe(percent);
  });

  it("is a check, never a question card", () => {
    expect(aeWaitingIsCard(item())).toBe(false);
    expect(aeWaitingKindLabel("rabbit")).toBe("CHECK");
    expect(aeWaitWord("rabbit")).toBe("check");
  });
});

describe("the card", () => {
  it("draws nothing for a chat with no check", () => {
    shown.items = [item({ session_id: "conv_b" })];
    draw();
    expect(screen.queryByTestId("ae-rabbit-card")).toBeNull();
  });

  it("draws no rows without a record, and five at most with one", () => {
    const { unmount } = draw();
    expect(screen.getByRole("heading")).toHaveTextContent("62 messages");
    expect(screen.queryAllByTestId("ae-rabbit-row")).toHaveLength(0);
    unmount();
    shown.view = view(...Array.from({ length: 7 }, (_, i) => ask(`Ask ${i}`, "running")));
    draw();
    expect(screen.getByRole("heading")).toHaveTextContent("7 asks");
    expect(screen.getAllByTestId("ae-rabbit-row")).toHaveLength(5);
    expect(screen.getByText("+2 more")).toBeInTheDocument();
  });

  it.each([
    ["Keep going", "keep"],
    ["Park it", "park"],
  ])("posts %s once, and never submits the composer", async (name, choice) => {
    draw();
    expect(button(name)).toHaveAttribute("type", "button");
    fireEvent.click(button(name));
    fireEvent.click(button(name));
    await waitFor(() => expect(button(name)).toBeEnabled());
    expect(sent()).toEqual([["/v1/ae/sessions/conv_a/rabbit", choice]]);
  });

  it.each([
    ["Park it", "parked"],
    ["Keep going", "working"],
  ])("%s leaves the chat's cached row %s", async (name, status) => {
    const client = new QueryClient();
    const row = { id: "conv_a", labels: { "ae.status": "working", "ae.next": "ship it" } };
    client.setQueryData(["pinned-conversations"], { conversations: [row] });
    draw(client);
    fireEvent.click(button(name));
    await waitFor(() => expect(button(name)).toBeEnabled());
    const held = client.getQueryData<{ conversations: unknown[] }>(["pinned-conversations"]);
    expect(held?.conversations).toEqual([
      { id: "conv_a", labels: { "ae.status": status, "ae.next": "ship it" } },
    ]);
  });

  it("asks once more before a hand off, and Back posts nothing", async () => {
    draw();
    fireEvent.click(button("Hand off what is left ›"));
    expect(screen.getByText(/This one becomes a reference\./)).toBeInTheDocument();
    expect(button("Hand off")).toHaveFocus();
    fireEvent.click(button("Back"));
    expect(button("Hand off what is left ›")).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(button("Hand off what is left ›"));
    fireEvent.click(button("Hand off"));
    await waitFor(() => expect(sent()).toEqual([["/v1/ae/sessions/conv_a/rabbit", "handoff"]]));
  });

  it("hides the hand off where the chat cannot do one", () => {
    shown.items = [item({ can_hand_off: false })];
    draw();
    expect(screen.queryByRole("button", { name: /Hand off/ })).toBeNull();
    expect(button("Park it")).toBeInTheDocument();
  });

  it("says why a press was not taken and stays", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ error: { message: "Try again." } }), { status: 502 }),
    );
    draw();
    fireEvent.click(button("Keep going"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again.");
    expect(button("Keep going")).toBeEnabled();
  });
});
