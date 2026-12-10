import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));
const navigateMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/routing", () => ({
  useNavigate: () => navigateMock,
  Link: ({ to, children, ...rest }: { to: string; children: React.ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));
const copyMock = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/clipboard", () => ({ copyText: copyMock }));
// The chat's queue: every line the inbox hands a chat lands here.
const chat = vi.hoisted(() => ({
  queuedMessages: [] as { conversationId: string; text: string; requiresRetry?: boolean }[],
  enqueued: [] as { sessionId: string; text: string }[],
}));
vi.mock("@/store/chatStore", () => {
  const state = {
    get queuedMessages() {
      return chat.queuedMessages;
    },
    enqueueFor: (sessionId: string, text: string) => chat.enqueued.push({ sessionId, text }),
  };
  const useChatStore = Object.assign((select: (s: typeof state) => unknown) => select(state), {
    getState: () => state,
  });
  return { useChatStore };
});

import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { aeInboxGroups, aeInboxItems, aeResetRowMarks } from "@/lib/aeWaitingInbox";
import { AeWaitingInbox } from "./AeWaitingInbox";

const item = (over: Partial<AeWaitingItem>): AeWaitingItem => ({
  id: "card_x",
  kind: "decide",
  text: "Add the top 6 missing venues?",
  choices: ["Add top 6", "Hold"],
  choice_details: ["Reads these 6 tonight", ""],
  pictures: [],
  session_id: "conv_a",
  session_title: "Drizzle search build",
  asked_at: 0,
  url: "/c/conv_a?message=m1",
  ...over,
});
const VOTE = item({
  id: "card_vote",
  kind: "vote",
  text: "Reid votes on holiday navigation",
  choices: [],
  page: "/home/u/pages/nav.html",
  tag: "holiday-nav",
  session_stopped: true,
});
const RUN = item({
  id: "card_run",
  kind: "run",
  text: "Run the desktop prompt and paste the EverOut list",
  choices: [],
  more: "Open EverOut and list Jan 16",
  session_id: "conv_b",
  session_title: "Drizzle collector",
});
const STEP = item({
  id: "step:conv_b:s4",
  kind: "task",
  text: "Reid answers coverage cards",
  choices: [],
  session_id: "conv_b",
  session_title: "Drizzle collector",
  step_id: "s4",
});

function respond(body: unknown, status = 200) {
  return { ok: status < 300, status, json: async () => body } as Response;
}

const posts = () =>
  fetchMock.mock.calls.map(([url, init]) => [url, JSON.parse(String(init?.body ?? "{}"))]);

function renderInbox(items: AeWaitingItem[], sessionId: string | null = "conv_x") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AeWaitingInbox items={items} sessionId={sessionId} nowMs={0} />
    </QueryClientProvider>,
  );
}
const row = (id: string) =>
  screen.getAllByTestId("ae-progress-move").find((el) => el.dataset.item === id)!;

beforeEach(() => {
  aeResetRowMarks();
  chat.queuedMessages = [];
  chat.enqueued.length = 0;
  navigateMock.mockReset();
  copyMock.mockClear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) =>
    respond({ ok: true, message: `line for ${url}` }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the inbox", () => {
  it("groups by chat, stopped chats first with a red mark, under one count", () => {
    renderInbox([RUN, STEP, VOTE, item({})]);
    expect(screen.getByRole("heading")).toHaveTextContent("Your move · 4 across 2 chats");
    const groups = screen.getAllByTestId("ae-inbox-group");
    expect(groups[0]).toHaveAttribute("data-stopped");
    expect(groups[0]).toHaveTextContent(/Drizzle search build\s*stopped on you/);
    expect(groups[1]).toHaveTextContent("Drizzle collector");
    expect(groups[1]).not.toHaveAttribute("data-stopped");
  });

  it("gives each kind its own buttons", () => {
    renderInbox([VOTE, RUN, STEP, item({})]);
    const vote = within(row("card_vote"));
    expect(vote.getByTestId("ae-kind-tag")).toHaveTextContent("VOTE");
    expect(vote.getByText("Open page")).toBeTruthy();
    expect(vote.getByText("Paste vote line")).toBeTruthy();
    const run = within(row("card_run"));
    expect(run.getByTestId("ae-kind-tag")).toHaveTextContent("DESKTOP");
    fireEvent.click(run.getByText("Copy prompt"));
    expect(copyMock).toHaveBeenCalledWith("Open EverOut and list Jan 16");
    expect(within(row("step:conv_b:s4")).getByText("Done")).toBeTruthy();
    const decide = within(row("card_x")).getByTestId("ae-row-choice");
    expect(decide).toHaveTextContent("Add top 6");
    expect(decide).toHaveAttribute("title", "Reads these 6 tonight");
    fireEvent.click(vote.getByText("Open page"));
    expect(navigateMock).toHaveBeenCalledWith(
      `/c/conv_a?file=${encodeURIComponent("/home/u/pages/nav.html")}`,
    );
  });

  it("sends a desktop run's results through the answer route and the chat's queue", async () => {
    renderInbox([RUN]);
    fireEvent.click(within(row("card_run")).getByText("Paste results"));
    fireEvent.change(screen.getByLabelText("Results"), { target: { value: "31 missing" } });
    fireEvent.click(screen.getByText("Send results"));
    await waitFor(() =>
      expect(within(row("card_run")).getByTestId("ae-row-tick")).toHaveTextContent(
        "Results sent, chat reads them next",
      ),
    );
    expect(posts()).toEqual([
      ["/v1/ae/cards/card_run/answer", { answer: "31 missing", deliver: "client" }],
    ]);
    expect(chat.enqueued).toEqual([
      { sessionId: "conv_b", text: "line for /v1/ae/cards/card_run/answer" },
    ]);
  });

  it("marks a plain step done with no route: its line goes to the queue", async () => {
    renderInbox([STEP]);
    fireEvent.click(within(row("step:conv_b:s4")).getByText("Paste results"));
    fireEvent.click(screen.getByText("Done, nothing to paste"));
    await waitFor(() =>
      expect(chat.enqueued).toEqual([
        { sessionId: "conv_b", text: "Done: Reid answers coverage cards. [step s4]" },
      ]),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ticks a row whose answer waits in the queue, but never for a failed send", () => {
    chat.queuedMessages = [
      { conversationId: "conv_a", text: "hi" },
      { conversationId: "conv_a", text: "Two rows. [vote holiday-nav]" },
    ];
    const { unmount } = renderInbox([VOTE]);
    expect(within(row("card_vote")).getByTestId("ae-row-tick")).toHaveTextContent(
      "✓ Answered, in your queue (2nd)",
    );
    unmount();
    chat.queuedMessages = [
      { conversationId: "conv_a", text: "Two rows. [vote holiday-nav]", requiresRetry: true },
    ];
    renderInbox([VOTE]);
    expect(within(row("card_vote")).queryByTestId("ae-row-tick")).toBeNull();
  });

  it("keeps a delivered answer ticked from the server's answered_pending", () => {
    renderInbox([{ ...VOTE, answered_pending: true }]);
    expect(within(row("card_vote")).getByTestId("ae-row-tick")).toHaveTextContent(
      "Answered, the chat reads it next",
    );
  });
});

describe("clearing a row", () => {
  it("opens the reason chips as a labelled group, and Keep closes them", () => {
    renderInbox([STEP]);
    fireEvent.click(screen.getByRole("button", { name: "Clear: Reid answers coverage cards" }));
    const group = screen.getByRole("group", { name: /Why clear it\?/ });
    expect(
      within(group)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Already done", "Not needed", "Ask was wrong", "Keep"]);
    fireEvent.click(within(group).getByText("Keep"));
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("hides the row with an Undo toast, and sends the clear after 8 seconds", async () => {
    vi.useFakeTimers();
    renderInbox([STEP, VOTE]);
    fireEvent.click(within(row("step:conv_b:s4")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Already done"));
    expect(screen.queryByText("Reid answers coverage cards")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Cleared as already done; the chat is told",
    );
    await act(async () => vi.advanceTimersByTimeAsync(7_900));
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(posts()).toEqual([
      ["/v1/ae/steps/dismiss", { session_id: "conv_b", step_id: "s4", reason: "already_done" }],
    ]);
    await act(async () => {});
    expect(chat.enqueued).toEqual([{ sessionId: "conv_b", text: "line for /v1/ae/steps/dismiss" }]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("Undo brings the row back and sends nothing", async () => {
    vi.useFakeTimers();
    renderInbox([VOTE]);
    fireEvent.click(within(row("card_vote")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Not needed"));
    fireEvent.click(screen.getByText("Undo"));
    expect(row("card_vote")).toBeTruthy();
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a clear at once when the box closes or the page hides", async () => {
    const first = renderInbox([VOTE]);
    fireEvent.click(within(row("card_vote")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Ask was wrong"));
    first.unmount();
    expect(posts()).toEqual([["/v1/ae/cards/card_vote/dismiss", { reason: "wrong_ask" }]]);
    fetchMock.mockClear();
    aeResetRowMarks();
    renderInbox([RUN]);
    fireEvent.click(within(row("card_run")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Not needed"));
    window.dispatchEvent(new Event("pagehide"));
    expect(posts()).toEqual([["/v1/ae/cards/card_run/dismiss", { reason: "not_needed" }]]);
  });
});

describe("what the inbox lists", () => {
  it("leaves out this chat's question cards and merges, and keeps every other chat's", () => {
    const own = item({ id: "card_own", session_id: "conv_x" });
    const merge = item({ id: "merge:o/r#3", kind: "merge", session_id: "conv_x" });
    const listed = aeInboxItems([own, merge, VOTE, RUN], null, "conv_x").map((i) => i.id);
    expect(listed).toEqual(["card_vote", "card_run"]);
  });

  it("puts this chat right after the stopped ones", () => {
    const mine = item({ id: "step:conv_x:s1", session_id: "conv_x", kind: "task" });
    const groups = aeInboxGroups([RUN, mine, VOTE], "conv_x");
    expect(groups.map((g) => [g.title, g.stopped])).toEqual([
      ["Drizzle search build", true],
      ["This chat", false],
      ["Drizzle collector", false],
    ]);
  });
});
