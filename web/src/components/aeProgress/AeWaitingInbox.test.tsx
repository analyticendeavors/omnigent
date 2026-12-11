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
  }>()((set) => ({
    queuedMessages: [],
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
import { aeResetActionsInFlight } from "@/lib/aeQueuedActions";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";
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

function renderInbox(items: AeWaitingItem[], sessionId: string | null = "conv_x") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AeWaitingInbox items={items} sessionId={sessionId} nowMs={0} />
    </QueryClientProvider>,
  );
}
const findRow = (id: string) =>
  screen.queryAllByTestId("ae-progress-move").find((el) => el.dataset.item === id) ?? null;
const row = (id: string) => findRow(id)!;

beforeEach(() => {
  useChatStore.setState({ queuedMessages: [] });
  aeResetActionsInFlight();
  navigateMock.mockReset();
  copyMock.mockClear();
  fetchMock.mockReset();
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

  it("queues a run's results with the answer write beside the line, and posts nothing", () => {
    renderInbox([RUN]);
    fireEvent.click(within(row("card_run")).getByText("Paste results"));
    fireEvent.change(screen.getByLabelText("Results"), { target: { value: "31 missing" } });
    fireEvent.click(screen.getByText("Send results"));
    expect(queue()).toEqual([
      expect.objectContaining({
        conversationId: "conv_b",
        text: 'Answer to your question "Run the desktop prompt and paste the EverOut list": 31 missing [card card_run]',
        aeAction: { kind: "answer", itemId: "card_run", sessionId: "conv_b", answer: "31 missing" },
      }),
    ]);
    expect(within(row("card_run")).getByTestId("ae-row-tick")).toHaveTextContent(
      "✓ Answered, in your queue (1st)",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("makes the row answerable again when its queued line is deleted", () => {
    renderInbox([item({})]);
    fireEvent.click(within(row("card_x")).getAllByTestId("ae-row-choice")[0]!);
    expect(within(row("card_x")).getByTestId("ae-row-tick")).toBeTruthy();
    setQueue([]);
    expect(within(row("card_x")).queryByTestId("ae-row-tick")).toBeNull();
    expect(within(row("card_x")).getAllByTestId("ae-row-choice")).toHaveLength(2);
  });

  it("marks the recommended choice on a mini card", () => {
    renderInbox([item({ recommended: 1 })]);
    const choices = within(row("card_x")).getAllByTestId("ae-row-choice");
    expect(choices[1]!.className).toContain("bg-primary");
    expect(choices[1]).toHaveTextContent("HoldRecommended");
    expect(choices[0]!.className).not.toContain("bg-primary");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("marks a plain step done with no write: its line goes to the queue alone", () => {
    renderInbox([STEP]);
    fireEvent.click(within(row("step:conv_b:s4")).getByText("Paste results"));
    fireEvent.click(screen.getByText("Done, nothing to paste"));
    expect(queue()).toEqual([
      expect.objectContaining({
        conversationId: "conv_b",
        text: "Done: Reid answers coverage cards. [step s4]",
      }),
    ]);
    expect(queue()[0]).not.toHaveProperty("aeAction");
    expect(fetchMock).not.toHaveBeenCalled();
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
      "Answered, the chat reads it next",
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

  it("hides the row with an Undo toast, then queues the clear once, after 8 seconds", async () => {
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
    expect(queue()).toEqual([]);
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(queue()).toEqual([
      expect.objectContaining({
        conversationId: "conv_b",
        text:
          'The user cleared the step "Reid answers coverage cards": already done. ' +
          "Mark it done or dropped in set_progress. [step s4]",
        aeAction: {
          kind: "step-dismiss",
          itemId: "step:conv_b:s4",
          sessionId: "conv_b",
          stepId: "s4",
          stepName: "Reid answers coverage cards",
          reason: "already_done",
        },
      }),
    ]);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(queue()).toHaveLength(1);
    expect(screen.queryByRole("status")).toBeNull();
    // Undo went with the toast: the focus is on the row drawn next to the cleared one.
    expect(document.activeElement).toBe(within(row("card_vote")).getByTestId("ae-row-x"));
    // Hidden while its clear waits in the queue; deleting that line brings the row back.
    expect(findRow("step:conv_b:s4")).toBeNull();
    setQueue([]);
    expect(findRow("step:conv_b:s4")).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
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

  it("queues an earlier clear once when a second clear replaces its toast", async () => {
    vi.useFakeTimers();
    renderInbox([STEP, VOTE]);
    fireEvent.click(within(row("card_vote")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Not needed"));
    fireEvent.click(within(row("step:conv_b:s4")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Ask was wrong"));
    expect(queue().map((m) => m.text)).toEqual([
      'The user cleared your question "Reid votes on holiday navigation": not needed. [card card_vote]',
    ]);
    await act(async () => vi.advanceTimersByTimeAsync(9_000));
    expect(queue()).toHaveLength(2);
    expect(queue()[0]!.aeAction).toEqual({
      kind: "dismiss",
      itemId: "card_vote",
      sessionId: "conv_a",
      reason: "not_needed",
    });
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

  it("drops a clear waiting on Undo when the page hides, so a restored page shows the row", async () => {
    vi.useFakeTimers();
    renderInbox([RUN]);
    fireEvent.click(within(row("card_run")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Not needed"));
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    // A back-forward cache restore wakes the same page: the row is back, with no stale Undo.
    act(() => {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    expect(row("card_run")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(queue()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drops a clear waiting on Undo when the box closes", async () => {
    vi.useFakeTimers();
    const first = renderInbox([VOTE]);
    fireEvent.click(within(row("card_vote")).getByTestId("ae-row-x"));
    fireEvent.click(screen.getByText("Ask was wrong"));
    first.unmount();
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(queue()).toEqual([]);
    renderInbox([VOTE]);
    expect(row("card_vote")).toBeTruthy();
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
    expect(within(r).getByTestId("ae-fix-conflicts")).toBeDisabled();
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
