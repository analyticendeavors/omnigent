import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
const copyMock = vi.hoisted(() => vi.fn(async (_text: string) => {}));
const continueMock = vi.hoisted(() => vi.fn(async (_sid: string) => {}));
const retryMock = vi.hoisted(() =>
  vi.fn(async (_sid: string) => ({ queued: true, recovered: true }) as Record<string, unknown>),
);
const getSessionMock = vi.hoisted(() =>
  vi.fn(async (_sid: string) => ({ status: "failed", archived: false, pendingElicitations: [] })),
);
vi.mock("@/lib/sessionsApi", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getSession: getSessionMock,
  continueFailedTurn: continueMock,
  retrySession: retryMock,
}));
vi.mock("@/lib/clipboard", () => ({ copyText: copyMock }));
// The chat's queue, live: every line the inbox hands a chat lands here and re-renders the rows.
vi.mock("@/store/chatStore", async () => {
  const { create } = await import("zustand");
  interface Queued {
    queueId: string;
    conversationId: string;
    text: string;
    requiresRetry?: boolean;
    aeAction?: unknown;
  }
  let seq = 0;
  const useChatStore = create<{
    queuedMessages: Queued[];
    enqueueFor: (conversationId: string, text: string, aeAction?: unknown) => void;
    aeEnqueueFix: (conversationId: string, text: string) => void;
  }>()((set, get) => ({
    queuedMessages: [],
    aeEnqueueFix: (conversationId, text) => get().enqueueFor(conversationId, text),
    enqueueFor: (conversationId, text, aeAction) =>
      set((s) => ({
        queuedMessages: [
          ...s.queuedMessages,
          { queueId: `q_${++seq}`, conversationId, text, ...(aeAction ? { aeAction } : {}) },
        ],
      })),
  }));
  return { useChatStore };
});

import { FileViewerContext } from "@/shell/FileViewerContext";
import { aeBindWaitingClient } from "@/lib/aeServerQueue";
import { aeResetActionsInFlight } from "@/lib/aeQueuedActions";
import { aeResetStoppedSent } from "@/lib/aeStoppedSent";
import { type AeWaitingItem, type AeWaitingList, fetchAeWaiting } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { aeInboxGroups, aeInboxItems } from "@/lib/aeWaitingInbox";
import { useChatStore } from "@/store/chatStore";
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
  more: "  Open EverOut\u200B and list Jan 16\u202E\n",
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

const queue = () => useChatStore.getState().queuedMessages;
const setQueue = (queuedMessages: ReturnType<typeof queue>) =>
  act(() => useChatStore.setState({ queuedMessages }));

/** The server's posts the inbox made: path and parsed body, list reads left out. */
const posts = () =>
  fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
    .map(([path, init]) => ({
      path: path as string,
      body: JSON.parse((init as RequestInit).body as string) as Record<string, unknown>,
    }));
const okPost = async (_path: string, init?: RequestInit) => {
  if (init?.method !== "POST") throw new Error("no list server in this test");
  return { ok: true, status: 200, json: async () => ({ queue_id: "qa_1" }) };
};

function renderInbox(items: AeWaitingItem[], sessionId: string | null = "conv_x") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const counts: Record<string, number> = {};
  for (const one of items) counts[one.session_id!] = (counts[one.session_id!] ?? 0) + 1;
  client.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, {
    items,
    counts: {},
    total: items.length,
    degraded: [],
    queued: [],
    counts_by_session: counts,
    counts_by_family: {},
  });
  clientOf = client;
  // The page binds it through the list hook; the inbox alone is rendered here.
  aeBindWaitingClient(client);
  return render(
    <QueryClientProvider client={client}>
      <AeWaitingInbox items={items} sessionId={sessionId} nowMs={0} />
    </QueryClientProvider>,
  );
}
let clientOf: QueryClient;
const cached = () => clientOf.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;
const findRow = (id: string) =>
  screen.queryAllByTestId("ae-progress-move").find((el) => el.dataset.item === id) ?? null;
const row = (id: string) => findRow(id)!;

beforeEach(() => {
  useChatStore.setState({ queuedMessages: [] });
  aeResetActionsInFlight();
  navigateMock.mockReset();
  copyMock.mockClear();
  continueMock.mockClear();
  retryMock.mockClear();
  getSessionMock.mockClear();
  aeResetStoppedSent();
  fetchMock.mockReset();
  fetchMock.mockImplementation(okPost);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the inbox", () => {
  it("draws a web link in a card's words as a named link", () => {
    const run = "https://github.com/acme/widgets/actions/workflows/release.yml";
    renderInbox([item({ text: `Start ${run} now?` })]);
    const link = screen.getByRole("link", { name: "widgets - release.yml" });
    expect(link).toHaveAttribute("href", run);
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("groups by chat, stopped chats first with a red mark, under one count", () => {
    renderInbox([RUN, STEP, VOTE, item({})]);
    expect(screen.getByRole("heading")).toHaveTextContent("Your move · 4 across 2 chats");
    const groups = screen.getAllByTestId("ae-inbox-group");
    expect(groups[0]).toHaveAttribute("data-stopped");
    expect(groups[0]).toHaveTextContent(/Drizzle search build\s*stopped on you/);
    expect(groups[1]).toHaveTextContent("Drizzle collector");
    expect(groups[1]).not.toHaveAttribute("data-stopped");
  });

  it("opens a multi_select card's row in full instead of one-click choices", () => {
    renderInbox([item({ multi_select: true })]);
    expect(within(row("card_x")).queryAllByTestId("ae-row-choice")).toEqual([]);
    fireEvent.click(within(row("card_x")).getByTestId("ae-row-open"));
    expect(navigateMock).toHaveBeenCalledWith(item({}).url);
  });

  it("gives each kind its own buttons", () => {
    renderInbox([VOTE, RUN, STEP, item({})]);
    const vote = within(row("card_vote"));
    expect(vote.getByTestId("ae-kind-tag")).toHaveTextContent("VOTE");
    expect(vote.getByText("Open page")).toBeTruthy();
    expect(vote.getByText("Paste vote line")).toBeTruthy();
    const run = within(row("card_run"));
    expect(run.getByTestId("ae-kind-tag")).toHaveTextContent("DESKTOP");
    expect(run.getByText("Show prompt")).toBeTruthy();
    expect(within(row("step:conv_b:s4")).getByText("Done")).toBeTruthy();
    // A mini card shows the question in full and every choice; none is pink unless recommended.
    const choices = within(row("card_x")).getAllByTestId("ae-row-choice");
    expect(choices.map((b) => b.textContent)).toEqual(["Add top 6", "Hold"]);
    expect(choices[0]).toHaveAttribute("title", "Reads these 6 tonight");
    expect(choices[0]!.className).not.toContain("border-brand-accent");
    fireEvent.click(vote.getByText("Open page"));
    expect(navigateMock).toHaveBeenCalledWith(
      `/c/conv_a?file=${encodeURIComponent("/home/u/pages/nav.html")}`,
    );
  });

  it("opens a row's page in the viewer in its own chat, and navigates for another chat", () => {
    const openFile = vi.fn();
    const other = { ...VOTE, id: "card_vote_b", session_id: "conv_b", session_title: "B" };
    const viewerFor = (conversationId: string) => ({ openFile, conversationId }) as never;
    render(
      <QueryClientProvider client={new QueryClient()}>
        {/* oxlint-disable-next-line react/jsx-no-constructed-context-values -- a test renders it once */}
        <FileViewerContext.Provider value={viewerFor("conv_a")}>
          <AeWaitingInbox items={[VOTE, other]} sessionId="conv_a" nowMs={0} />
        </FileViewerContext.Provider>
      </QueryClientProvider>,
    );
    fireEvent.click(within(row("card_vote")).getByText("Open page"));
    expect(openFile).toHaveBeenCalledWith(VOTE.page);
    expect(navigateMock).not.toHaveBeenCalled();
    fireEvent.click(within(row("card_vote_b")).getByText("Open page"));
    expect(navigateMock).toHaveBeenCalledWith(`/c/conv_b?file=${encodeURIComponent(VOTE.page!)}`);
    expect(openFile).toHaveBeenCalledTimes(1);
  });

  it("shows a run's prompt before it is copied, and copies only the words on screen", async () => {
    renderInbox([RUN]);
    const run = within(row("card_run"));
    expect(run.queryByTestId("ae-row-prompt")).toBeNull();
    fireEvent.click(run.getByText("Show prompt"));
    expect(run.getByTestId("ae-row-prompt").textContent).toBe("Open EverOut and list Jan 16");
    fireEvent.click(run.getByText("Hide prompt"));
    expect(run.queryByTestId("ae-row-prompt")).toBeNull();
    // Copy puts the prompt on screen as it copies, cleaned of invisible format characters.
    await act(async () => fireEvent.click(run.getByText("Copy prompt")));
    const shown = run.getByTestId("ae-row-prompt").textContent;
    expect(shown).toBe("Open EverOut and list Jan 16");
    expect(copyMock).toHaveBeenCalledWith(shown);
    expect(run.getByText("Copied")).toBeTruthy();
  });

  it("posts a run's results as the card's answer to the server's queue, and moves the card to queued", async () => {
    renderInbox([RUN]);
    fireEvent.click(within(row("card_run")).getByText("Paste results"));
    fireEvent.change(screen.getByLabelText("Results"), { target: { value: "31 missing" } });
    fireEvent.click(screen.getByText("Send results"));
    await act(async () => {});
    expect(posts()).toEqual([
      { path: "/v1/ae/cards/card_run/answer", body: { answer: "31 missing", deliver: "queue" } },
    ]);
    expect(queue()).toEqual([]);
    expect(cached().items).toEqual([]);
    expect(cached().counts_by_session.conv_b).toBe(0);
    expect(cached().queued[0]).toMatchObject({
      id: "card_run",
      state: "queued",
      queued_act: "answer",
      queue_id: "qa_1",
    });
  });

  it("makes the row answerable again when the server's list gives it back after a refused post", async () => {
    fetchMock.mockImplementation(async (_path: string, init?: RequestInit) => {
      if (init?.method !== "POST") throw new Error("no list server in this test");
      return { ok: false, status: 409, json: async () => ({ detail: "gone" }) };
    });
    const first = renderInbox([item({})]);
    fireEvent.click(within(row("card_x")).getAllByTestId("ae-row-choice")[0]!);
    await act(async () => {});
    expect(posts()).toHaveLength(1);
    first.unmount();
    // The refused post reads the list again: the card is open, with the server's error on it.
    renderInbox([item({ queue_error: "the chat refused it" })]);
    expect(within(row("card_x")).queryByTestId("ae-row-tick")).toBeNull();
    expect(within(row("card_x")).getAllByTestId("ae-row-choice")).toHaveLength(2);
    expect(within(row("card_x")).getByText("Your answer did not send; answer again.")).toBeTruthy();
  });

  it("marks the recommended choice on a mini card", () => {
    renderInbox([item({ recommended: 1 })]);
    const choices = within(row("card_x")).getAllByTestId("ae-row-choice");
    expect(choices[1]!.className).toContain("bg-primary");
    expect(choices[1]).toHaveTextContent("HoldRecommended");
    expect(choices[0]!.className).not.toContain("bg-primary");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("marks a plain step done with a step post to the server's queue, and no chat line", async () => {
    renderInbox([STEP]);
    fireEvent.click(within(row("step:conv_b:s4")).getByText("Paste results"));
    fireEvent.click(screen.getByText("Done, nothing to paste"));
    await act(async () => {});
    expect(posts()).toEqual([
      {
        path: "/v1/ae/steps/dismiss",
        body: {
          session_id: "conv_b",
          step_id: "s4",
          reason: "already_done",
          as: "done",
          deliver: "queue",
        },
      },
    ]);
    expect(queue()).toEqual([]);
    expect(cached().queued[0]).toMatchObject({ id: "step:conv_b:s4", queued_act: "done" });
  });

  it("ticks from queued lines that can still go, counting only those", () => {
    setQueue([
      { queueId: "q_a", conversationId: "conv_a", text: "stuck", requiresRetry: true },
      { queueId: "q_b", conversationId: "conv_a", text: "hi" },
      // An edited line goes back as typed: no write, but its marker still ticks the row.
      { queueId: "q_c", conversationId: "conv_a", text: "Two rows. [vote holiday-nav]" },
    ]);
    const { unmount } = renderInbox([VOTE]);
    expect(within(row("card_vote")).getByTestId("ae-row-tick")).toHaveTextContent(
      "✓ Answered, in your queue (2nd)",
    );
    unmount();
    setQueue([
      {
        queueId: "q_d",
        conversationId: "conv_a",
        text: "Two rows. [vote holiday-nav]",
        requiresRetry: true,
      },
    ]);
    renderInbox([VOTE]);
    expect(within(row("card_vote")).queryByTestId("ae-row-tick")).toBeNull();
  });

  it("keeps a delivered answer ticked from the server's answered_pending", () => {
    renderInbox([{ ...VOTE, answered_pending: true }]);
    expect(within(row("card_vote")).getByTestId("ae-row-tick")).toHaveTextContent(
      "Reading your answer",
    );
  });
});

describe("clearing a row", () => {
  it("opens the reason chips as a labelled group; Keep and Escape hand the focus back to x", () => {
    renderInbox([STEP]);
    const x = () => screen.getByRole("button", { name: "Clear: Reid answers coverage cards" });
    expect(x()).not.toHaveAttribute("aria-expanded");
    fireEvent.click(x());
    const group = screen.getByRole("group", { name: /Why clear it\?/ });
    expect(
      within(group)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Already done", "Not needed", "Ask was wrong", "Keep"]);
    expect(document.activeElement).toHaveTextContent("Already done");
    fireEvent.click(within(group).getByText("Keep"));
    expect(screen.queryByRole("group")).toBeNull();
    expect(document.activeElement).toBe(x());
    fireEvent.click(x());
    fireEvent.keyDown(screen.getByRole("group"), { key: "Escape" });
    expect(screen.queryByRole("group")).toBeNull();
    expect(document.activeElement).toBe(x());
  });

  it("hides the row with an Undo toast, then posts the clear once, after 8 seconds", async () => {
    vi.useFakeTimers();
    renderInbox([STEP, VOTE]);
    fireEvent.click(within(row("step:conv_b:s4")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Already done"));
    expect(findRow("step:conv_b:s4")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Cleared as already done; the chat is told",
    );
    expect(document.activeElement).toBe(screen.getByText("Undo"));
    await act(async () => vi.advanceTimersByTimeAsync(7_900));
    expect(posts()).toEqual([]);
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(posts()).toEqual([
      {
        path: "/v1/ae/steps/dismiss",
        body: {
          session_id: "conv_b",
          step_id: "s4",
          reason: "already_done",
          as: "dropped",
          deliver: "queue",
        },
      },
    ]);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(posts()).toHaveLength(1);
    expect(queue()).toEqual([]);
    expect(screen.queryByRole("status")).toBeNull();
    // Undo went with the toast: the focus is on the row drawn next to the cleared one.
    expect(document.activeElement).toBe(within(row("card_vote")).getByTestId("ae-row-x"));
    // The server's list holds it as queued (the page draws rows from that list's open part).
    expect(cached().queued.map((one) => one.id)).toEqual(["step:conv_b:s4"]);
  });

  it("moves the focus to the heading when the toast ends and its neighbour row is gone", async () => {
    vi.useFakeTimers();
    renderInbox([STEP, VOTE, item({})]);
    fireEvent.click(within(row("step:conv_b:s4")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Not needed"));
    expect(document.activeElement).toBe(screen.getByText("Undo"));
    // The neighbour is cleared from its chat's queue while the toast is up.
    setQueue([
      {
        queueId: "q_n",
        conversationId: "conv_a",
        text: 'The user cleared your question "Add the top 6 missing venues?": not needed. [card card_x]',
      },
    ]);
    expect(findRow("card_x")).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(9_000));
    expect(document.activeElement).toBe(screen.getByRole("heading"));
  });

  it("leaves the focus alone when the toast ends with the focus elsewhere", async () => {
    vi.useFakeTimers();
    renderInbox([STEP, VOTE]);
    fireEvent.click(within(row("step:conv_b:s4")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Not needed"));
    const open = within(row("card_vote")).getByText("Open page");
    open.focus();
    await act(async () => vi.advanceTimersByTimeAsync(9_000));
    expect(document.activeElement).toBe(open);
  });

  it("posts an earlier clear once when a second clear replaces its toast", async () => {
    vi.useFakeTimers();
    renderInbox([STEP, VOTE]);
    fireEvent.click(within(row("card_vote")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Not needed"));
    fireEvent.click(within(row("step:conv_b:s4")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Ask was wrong"));
    await act(async () => {});
    expect(posts()).toEqual([
      { path: "/v1/ae/cards/card_vote/dismiss", body: { reason: "not_needed", deliver: "queue" } },
    ]);
    await act(async () => vi.advanceTimersByTimeAsync(9_000));
    expect(posts().map((p) => p.path)).toEqual([
      "/v1/ae/cards/card_vote/dismiss",
      "/v1/ae/steps/dismiss",
    ]);
    expect(queue()).toEqual([]);
  });

  it("Undo brings the row back with the focus on its x, and queues nothing", async () => {
    vi.useFakeTimers();
    renderInbox([VOTE]);
    fireEvent.click(within(row("card_vote")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Not needed"));
    fireEvent.click(screen.getByText("Undo"));
    expect(row("card_vote")).toBeTruthy();
    expect(document.activeElement).toBe(within(row("card_vote")).getByTestId("ae-row-x"));
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(queue()).toEqual([]);
  });

  // Review round 1, C2: a clear waiting on Undo was cancelled when the page hid or the box
  // closed, so it never reached the server and every other tab kept the row.
  it("C2: posts a clear waiting on Undo when the page hides", async () => {
    vi.useFakeTimers();
    renderInbox([RUN]);
    fireEvent.click(within(row("card_run")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Not needed"));
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    await act(async () => {});
    expect(posts()).toEqual([
      { path: "/v1/ae/cards/card_run/dismiss", body: { reason: "not_needed", deliver: "queue" } },
    ]);
    expect(screen.queryByRole("status")).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(posts()).toHaveLength(1);
  });

  it("C2: posts a clear waiting on Undo when the box closes", async () => {
    vi.useFakeTimers();
    const first = renderInbox([VOTE]);
    fireEvent.click(within(row("card_vote")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Ask was wrong"));
    first.unmount();
    await act(async () => {});
    expect(posts()).toEqual([
      {
        path: "/v1/ae/cards/card_vote/dismiss",
        body: { reason: "wrong_ask", deliver: "queue" },
      },
    ]);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(posts()).toHaveLength(1);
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

describe("a secret request in the inbox", () => {
  const secret = () =>
    item({
      id: "secret:r1",
      kind: "secret",
      text: "Paste some-key",
      choices: [],
      session_id: "s1",
    });

  it("only leads to its chat: no box, no answer, no x", () => {
    renderInbox([secret()], "elsewhere");
    const at = within(row("secret:r1"));
    expect(row("secret:r1")).toHaveTextContent("Paste some-key");
    expect(row("secret:r1").querySelector("input, textarea")).toBeNull();
    expect(at.getAllByRole("button").map((b) => b.textContent)).toEqual(["Open chat ›"]);
    expect(at.queryByRole("link")).toBeNull();
    fireEvent.click(at.getByRole("button"));
    expect(navigateMock).toHaveBeenCalledWith("/c/s1");
  });

  it("scrolls to the card in its own chat", () => {
    renderInbox([secret()], "s1");
    fireEvent.click(within(row("secret:r1")).getByRole("button", { name: "Show card ›" }));
    expect(navigateMock).not.toHaveBeenCalled();
  });
});

describe("an access request in the inbox", () => {
  it("only leads to its card: no answer, no x", () => {
    const access = item({
      id: "access:r1",
      kind: "access",
      text: "Restart example-app",
      choices: [],
      session_id: "s1",
    });
    renderInbox([access], "elsewhere");
    const at = within(row("access:r1"));
    expect(at.getAllByRole("button").map((b) => b.textContent)).toEqual(["Open chat ›"]);
    expect(at.queryByRole("link")).toBeNull();
    fireEvent.click(at.getByRole("button"));
    expect(navigateMock).toHaveBeenCalledWith("/c/s1");
  });
});

describe("a rabbit hole check in the inbox", () => {
  const check = () =>
    item({
      id: "rabbit:s1",
      kind: "rabbit",
      text: "4 h of work in this chat, 62 messages. Still one task?",
      choices: [],
      session_id: "s1",
    });

  it("takes Keep going and Open chat, with no box and no x", () => {
    renderInbox([check()], "elsewhere");
    const at = within(row("rabbit:s1"));
    expect(row("rabbit:s1")).toHaveTextContent("CHECK");
    expect(row("rabbit:s1").querySelector("input, textarea")).toBeNull();
    expect(at.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Keep going",
      "Open chat ›",
    ]);
    expect(at.queryByRole("link")).toBeNull();
    fireEvent.click(at.getByRole("button", { name: "Open chat ›" }));
    expect(navigateMock).toHaveBeenCalledWith("/c/s1");
  });

  it("needs no Open chat in its own chat", () => {
    renderInbox([check()], "s1");
    expect(within(row("rabbit:s1")).getAllByRole("button")).toHaveLength(1);
  });
});

describe("a conflict in the inbox", () => {
  const CONFLICT = item({
    id: "conflict:o/r#377",
    kind: "conflict",
    text: "PR #377 (o/r) conflicts with base: Widget",
    choices: [],
    url: "https://github.com/o/r/pull/377",
    can_fix: true,
  });

  it("shows a red CONFLICT tag, Fix conflicts filled and Open chat outlined", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, message: "Merge main in. [fix]", sent_at: 1 }),
    });
    renderInbox([CONFLICT]);
    const r = row("conflict:o/r#377");
    expect(within(r).getByText("CONFLICT")).toBeTruthy();
    const fix = within(r).getByTestId("ae-fix-conflicts");
    expect(fix.className).toContain("bg-primary");
    expect(within(r).getByTestId("ae-row-open-chat")).toHaveTextContent("Open chat ›");
    expect(within(r).queryByTestId("ae-row-x")).toBeNull();
    fireEvent.click(fix);
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledWith("/v1/ae/prs/fix-conflicts", expect.anything());
    expect(queue().map((m) => m.text)).toEqual(["Merge main in. [fix]"]);
    expect(within(r).getByTestId("ae-fix-conflicts")).toHaveAttribute("aria-disabled", "true");
    expect(within(r).getByTestId("ae-fix-conflicts")).toHaveTextContent(/^Sent/);
    // The shared list is marked at once: the conflict is the chat's now, not on the owner.
    expect(cached()).toMatchObject({ total: 0 });
    expect(cached().items[0]).toMatchObject({ fixing: true });
  });

  it("has no Open chat in the pane of the chat it belongs to", () => {
    renderInbox([CONFLICT], "conv_a");
    expect(within(row("conflict:o/r#377")).queryByTestId("ae-row-open-chat")).toBeNull();
  });

  it("has no Fix conflicts for a pull request its chat may not fix", () => {
    renderInbox([{ ...CONFLICT, can_fix: false }]);
    expect(within(row("conflict:o/r#377")).queryByTestId("ae-fix-conflicts")).toBeNull();
  });
});

describe("the grouped inbox across the 720 px switch", () => {
  it("keeps the same row elements across 720 px, so typed text and open states survive", () => {
    let width = 600;
    const watchers: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          watchers.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );
    const spy = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(() => width);
    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <AeWaitingInbox
            items={[
              item({ id: "card_a", session_id: "conv_b", choices: [] }),
              item({ id: "card_c", session_id: "conv_c", session_title: "Other", choices: [] }),
            ]}
            sessionId="conv_master"
            nowMs={0}
            byChat
          />
        </QueryClientProvider>,
      );
      const before = row("card_a");
      expect(screen.getByTestId("ae-inbox-by-chat").dataset.wide).toBeUndefined();
      width = 900;
      act(() => watchers.forEach((watch) => watch()));
      expect(screen.getByTestId("ae-inbox-by-chat").dataset.wide).toBe("");
      expect(row("card_a")).toBe(before);
    } finally {
      spy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

describe("a stopped chat's one row (vote A)", () => {
  const STOPPED = item({
    id: "stopped:conv_s",
    kind: "stopped",
    text: "Codex review: PR 443: model service error",
    code: "transient_upstream_error",
    reason: "model service error",
    choices: [],
    session_id: "conv_s",
    session_title: "Codex review: PR 443",
    session_stopped: true,
    asked_at: 1_700_000_000,
  });
  const stoppedRow = () => within(screen.getByTestId("ae-stopped-row"));

  it("draws the title, the cause and the buttons on one row, with no group heading", () => {
    renderInbox([STOPPED, item({ session_id: "conv_b", session_title: "Other chat" })]);
    expect(screen.queryByText("stopped on you")).toBeNull();
    const r = stoppedRow();
    expect(r.getByTestId("ae-stopped-title")).toHaveTextContent(/^Codex review: PR 443$/);
    expect(r.getByTestId("ae-stopped-cause")).toHaveTextContent(/^model service error$/);
    expect(r.getByTestId("ae-stopped-time")).toBeTruthy();
    expect(r.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Retry",
      "Fix it",
      "Open ›",
      "×",
    ]);
  });

  it("Retry continues a model service error in place and shows it sent", async () => {
    renderInbox([STOPPED]);
    fireEvent.click(stoppedRow().getByTestId("ae-stopped-retry"));
    expect(await stoppedRow().findByTestId("ae-stopped-sent")).toHaveTextContent(/^Retry sent /);
    expect(continueMock).toHaveBeenCalledWith("conv_s");
    expect(retryMock).not.toHaveBeenCalled();
    expect(stoppedRow().queryByTestId("ae-stopped-retry")).toBeNull();
    expect(stoppedRow().queryByTestId("ae-stopped-fix")).toBeNull();
    expect(stoppedRow().getByTestId("ae-row-open-chat")).toBeTruthy();
  });

  it("Retry posts nothing to a chat that is no longer stopped, and reads the list again", async () => {
    getSessionMock.mockResolvedValueOnce({
      status: "running",
      archived: false,
      pendingElicitations: [],
    });
    const invalidate = vi.fn();
    renderInbox([STOPPED]);
    clientOf.invalidateQueries = invalidate as never;
    fireEvent.click(stoppedRow().getByTestId("ae-stopped-retry"));
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalled());
    expect(getSessionMock).toHaveBeenCalledWith("conv_s");
    expect(continueMock).not.toHaveBeenCalled();
    expect(retryMock).not.toHaveBeenCalled();
    expect(stoppedRow().queryByTestId("ae-stopped-sent")).toBeNull();
    expect(stoppedRow().getByTestId("ae-stopped-retry")).toBeTruthy();
  });

  const redrawWith = (view: ReturnType<typeof renderInbox>, items: AeWaitingItem[]) =>
    view.rerender(
      <QueryClientProvider client={clientOf}>
        <AeWaitingInbox items={items} sessionId="lead_1" nowMs={0} />
      </QueryClientProvider>,
    );
  // A Retry moves the chat's updated_at, which is the item's asked_at.
  const NEWER = { ...STOPPED, asked_at: STOPPED.asked_at + 5 };

  it("keeps Retry sent through a poll that still shows the chat failed, with no second post", async () => {
    const view = renderInbox([STOPPED], "lead_1");
    fireEvent.click(stoppedRow().getByTestId("ae-stopped-retry"));
    await stoppedRow().findByTestId("ae-stopped-sent");
    redrawWith(view, [NEWER]);
    expect(stoppedRow().getByTestId("ae-stopped-sent")).toBeTruthy();
    expect(stoppedRow().queryByTestId("ae-stopped-retry")).toBeNull();
    expect(stoppedRow().queryByTestId("ae-stopped-fix")).toBeNull();
    expect(continueMock).toHaveBeenCalledTimes(1);
  });

  it("keeps Fix it queued through a newer time within the hold", () => {
    const view = renderInbox([STOPPED], "lead_1");
    fireEvent.click(stoppedRow().getByTestId("ae-stopped-fix"));
    redrawWith(view, [NEWER]);
    expect(stoppedRow().getByTestId("ae-stopped-fix")).toBeDisabled();
    expect(queue()).toHaveLength(1);
  });

  it("offers Retry again once the chat left the list and stopped again", async () => {
    const view = renderInbox([STOPPED], "lead_1");
    fireEvent.click(stoppedRow().getByTestId("ae-stopped-retry"));
    await stoppedRow().findByTestId("ae-stopped-sent");
    // The next poll has no stopped item for the chat: it recovered.
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ items: [], degraded: [] }), { status: 200 }),
    );
    await fetchAeWaiting();
    redrawWith(view, []);
    redrawWith(view, [{ ...STOPPED, asked_at: STOPPED.asked_at + 900 }]);
    expect(stoppedRow().queryByTestId("ae-stopped-sent")).toBeNull();
    expect(stoppedRow().getByTestId("ae-stopped-retry")).toBeTruthy();
    expect(stoppedRow().getByTestId("ae-stopped-fix")).not.toBeDisabled();
  });

  it("offers Retry and Fix it again 90 seconds after the tap", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderInbox([STOPPED], "lead_1");
    fireEvent.click(stoppedRow().getByTestId("ae-stopped-retry"));
    await stoppedRow().findByTestId("ae-stopped-sent");
    act(() => vi.advanceTimersByTime(60_000));
    expect(stoppedRow().getByTestId("ae-stopped-sent")).toBeTruthy();
    act(() => vi.advanceTimersByTime(31_000));
    expect(stoppedRow().queryByTestId("ae-stopped-sent")).toBeNull();
    expect(stoppedRow().getByTestId("ae-stopped-retry")).toBeTruthy();
  });

  it("Retry resumes a lost runner", async () => {
    renderInbox([{ ...STOPPED, code: "runner_unavailable", reason: "lost its runner" }]);
    fireEvent.click(stoppedRow().getByTestId("ae-stopped-retry"));
    await stoppedRow().findByTestId("ae-stopped-sent");
    expect(retryMock).toHaveBeenCalledWith("conv_s");
    expect(continueMock).not.toHaveBeenCalled();
  });

  it("offers no Retry when it ran out of context, and Fix it is the main button", () => {
    renderInbox([{ ...STOPPED, code: "context_length_exceeded", reason: "ran out of context" }]);
    expect(stoppedRow().queryByTestId("ae-stopped-retry")).toBeNull();
    expect(stoppedRow().getByTestId("ae-stopped-fix").className).toContain("bg-primary");
  });

  it("Fix it queues the root-cause line in this chat, naming and linking the stopped one", () => {
    renderInbox([STOPPED], "lead_1");
    fireEvent.click(stoppedRow().getByTestId("ae-stopped-fix"));
    const [line] = queue();
    expect(line.conversationId).toBe("lead_1");
    expect(line.text).toBe(
      "The chat /c/conv_s stopped: model service error. Open it, find the root cause and fix it.",
    );
    expect(stoppedRow().getByTestId("ae-stopped-fix")).toBeDisabled();
  });

  it("falls back to the text when an older server sends no code or reason", () => {
    renderInbox([
      {
        ...STOPPED,
        code: undefined,
        reason: undefined,
        text: "Codex review: PR 443: lost its runner",
      },
    ]);
    expect(stoppedRow().getByTestId("ae-stopped-cause")).toHaveTextContent(/^lost its runner$/);
    expect(stoppedRow().getByTestId("ae-stopped-retry")).toBeTruthy();
  });

  it("Open goes to the chat, and x clears it on the server", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    renderInbox([STOPPED]);
    fireEvent.click(stoppedRow().getByTestId("ae-row-open-chat"));
    expect(navigateMock).toHaveBeenCalledWith("/c/conv_s");
    fireEvent.click(stoppedRow().getByRole("button", { name: "Dismiss: Codex review: PR 443" }));
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.some(([path]) => path === "/v1/ae/stopped/dismiss")).toBe(true),
    );
    const call = fetchMock.mock.calls.find(([path]) => path === "/v1/ae/stopped/dismiss")!;
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ session_id: "conv_s" });
  });
});

// Review round 1, S1: the row draws only "Helper wants to call Bash", never the command, so an
// Allow there approved a tool call unseen. Allow lives only where the ApprovalCard shows it.
describe("S1: a helper's tool pop-up on the list", () => {
  const BASH = item({
    id: "prompt:el_1",
    kind: "prompt",
    text: "Helper wants to call **Bash**",
    choices: [],
    session_id: "child_1",
    session_title: "Picture helper",
    elicitation_id: "el_1",
    is_question: false,
  });

  it("offers Open chat, and no Allow or Deny, since the row cannot show the command", () => {
    renderInbox([BASH], "lead_1");
    const line = screen.getByTestId("ae-progress-move");
    expect(within(line).queryByTestId("ae-row-allow")).toBeNull();
    expect(within(line).queryByTestId("ae-row-deny")).toBeNull();
    expect(within(line).queryByRole("button", { name: /allow|approve/i })).toBeNull();
    fireEvent.click(within(line).getByTestId("ae-row-open-chat"));
    expect(navigateMock).toHaveBeenCalledWith("/c/child_1");
  });
});
