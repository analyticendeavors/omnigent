import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AeStartRequestCard } from "@/components/AeStartRequestCard";
import { aeStartRequestItem, aeStartRequestQuestion } from "@/lib/aeStartRequest";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", async (original) => ({
  ...(await original<object>()),
  authenticatedFetch: fetchMock,
}));
const overlayMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/aeStatusOverlay", async (original) => ({
  ...(await original<object>()),
  overlayAeStatusIntoCaches: overlayMock,
}));
const shown = vi.hoisted(() => ({ items: [] as AeWaitingItem[] }));
vi.mock("@/lib/aeWaitingCards", async (original) => ({
  ...(await original<object>()),
  useAeWaitingShown: () => shown.items,
}));

const SID = "conv_a";
const item = (over: Partial<AeWaitingItem> = {}): AeWaitingItem => ({
  id: "start:r1",
  kind: "start",
  text: "Start 'Fabric cost page'? Every slot is taken.",
  choices: [],
  pictures: [],
  session_id: SID,
  session_title: "Lead",
  asked_at: 100,
  url: `/c/${SID}`,
  start_id: "r1",
  start_title: "Fabric cost page",
  ...over,
});
const facts = {
  waiting: true,
  title: "Fabric cost page",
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
      <AeStartRequestCard sessionId={SID} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  overlayMock.mockReset();
  fetchMock.mockReset();
  fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
    Promise.resolve(init?.method === "POST" ? json({ ok: true, parked: null }) : json(facts)),
  );
  shown.items = [item()];
});
afterEach(cleanup);

describe("the words", () => {
  it("names the chat it would start", () => {
    expect(aeStartRequestQuestion(4, "Fabric cost page")).toBe(
      "4 chats are at work. Start 'Fabric cost page' as the 5th?",
    );
    expect(aeStartRequestQuestion(1, "X")).toBe("1 chat is at work. Start 'X' as the 2nd?");
  });

  it("finds this chat's oldest start card and nothing of another chat", () => {
    const newer = item({ id: "start:r2", start_id: "r2", asked_at: 200 });
    expect(aeStartRequestItem([newer, item()], SID)?.start_id).toBe("r1");
    expect(aeStartRequestItem([item({ session_id: "conv_b" })], SID)).toBeNull();
    expect(aeStartRequestItem([item({ kind: "rabbit" })], SID)).toBeNull();
    expect(aeStartRequestItem(undefined, SID)).toBeNull();
  });
});

describe("AeStartRequestCard", () => {
  it("shows the swap card with the new chat's title and its own hint", async () => {
    draw();
    await screen.findByText("4 chats are at work. Start 'Fabric cost page' as the 5th?");
    expect(screen.getByText("Ready to start")).toBeTruthy();
    expect(screen.getByText("Not now tells this chat no")).toBeTruthy();
    expect(screen.getByText("Or park one and start it in its place:")).toBeTruthy();
    expect(screen.getAllByTestId("ae-start-tile")).toHaveLength(2);
    expect(fetchMock.mock.calls[0][0]).toBe("/v1/ae/start-requests/r1");
  });

  it("Start it, Not now and Park it each post one answer to the start card", async () => {
    draw();
    fireEvent.click(await screen.findByRole("button", { name: "Start it" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual(["/v1/ae/start-requests/r1/press", { answer: "start" }]);
    cleanup();
    fetchMock.mockClear();
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(init?.method === "POST" ? json({ ok: true, parked: "c2" }) : json(facts)),
    );
    draw();
    fireEvent.click(await screen.findByRole("button", { name: /Park StreamYard Asset Pack/ }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0][1]).toEqual({ answer: "park", park_id: "c2" });
    await waitFor(() =>
      expect(overlayMock).toHaveBeenCalledWith(expect.anything(), "c2", "parked"),
    );
    cleanup();
    fetchMock.mockClear();
    draw();
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(posts()[0]?.[1]).toEqual({ answer: "not_now" }));
  });

  it("a press answered the same way elsewhere is no error; another refusal shows its words", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === "POST"
          ? json({ error: { message: "Already answered", same: true } }, 409)
          : json(facts),
      ),
    );
    draw();
    fireEvent.click(await screen.findByRole("button", { name: "Start it" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(screen.queryByRole("alert")).toBeNull();
    cleanup();
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === "POST"
          ? json({ error: { message: "Not started: the server could not start it." } }, 502)
          : json(facts),
      ),
    );
    draw();
    fireEvent.click(await screen.findByRole("button", { name: "Start it" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Not started: the server could not start it.",
    );
    expect(screen.getByRole("button", { name: "Start it" })).toHaveProperty("disabled", false);
  });

  it("is not shown once answered, or without a start card in this chat", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(json({ waiting: false, title: "Fabric cost page" })),
    );
    const { container } = draw();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
    cleanup();
    fetchMock.mockClear();
    shown.items = [item({ session_id: "conv_b" })];
    draw();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId("ae-start-card")).toBeNull();
  });

  it("draws nothing and asks nothing outside a query client, as in the chat page tests", () => {
    const { container } = render(<AeStartRequestCard sessionId={SID} />);
    expect(container.innerHTML).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
