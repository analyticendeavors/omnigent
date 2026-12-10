import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));
const navigateMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/routing", () => ({ useNavigate: () => navigateMock }));
// A picture read that never settles: the card shows its caption while it loads.
const fileReads = vi.hoisted(() => vi.fn());
// The chat's queue, live: every line the card hands the chat lands here and re-renders it.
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
      set((st) => ({
        queuedMessages: [
          ...st.queuedMessages,
          { queueId: `q_${++seq}`, conversationId, text, ...(aeAction ? { aeAction } : {}) },
        ],
      })),
  }));
  return { useChatStore };
});
const copyMock = vi.hoisted(() => vi.fn(async (_text: string) => {}));
vi.mock("@/lib/clipboard", () => ({ copyText: copyMock }));
vi.mock("@/hooks/useFileContent", () => ({
  fetchFileContent: fileReads,
  fileContentToBlob: vi.fn(),
}));

import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { aeResetActionsInFlight } from "@/lib/aeQueuedActions";
import { useChatStore } from "@/store/chatStore";
import { AeQuestionCards } from "./AeQuestionCards";

const SID = "conv_q";
const item = (over: Partial<AeWaitingItem>): AeWaitingItem => ({
  id: "card_budget",
  kind: "decide",
  text: "What monthly picture budget? 247 calendar events wait for a picture.",
  choices: ["$10 a month", "$20 a month", "Keep $5"],
  pictures: [],
  session_id: SID,
  session_title: "Drizzle List",
  asked_at: 1_796_842_843,
  url: `/c/${SID}?message=resp_1`,
  ...over,
});
const TASK = item({
  id: "card_owners",
  kind: "task",
  text: "Add two CODEOWNERS lines for the picture pin tests",
  choices: [],
  asked_at: 1_796_840_000,
  url: `/c/${SID}?message=resp_2`,
});

const queue = () => useChatStore.getState().queuedMessages;
const texts = () => queue().map((m) => m.text);
const LINE = (answer: string, id = "card_budget", q = item({}).text) =>
  `Answer to your question "${q}": ${answer} [card ${id}]`;

beforeEach(() => {
  useChatStore.setState({ queuedMessages: [] });
  aeResetActionsInFlight();
  navigateMock.mockReset();
  fileReads.mockReset();
  fileReads.mockReturnValue(new Promise(() => {}));
  copyMock.mockClear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => {
    throw new Error("the card posts nothing itself");
  });
});
afterEach(cleanup);

function renderCards(
  items: AeWaitingItem[],
  sessionId = SID,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const view = render(
    <QueryClientProvider client={client}>
      <AeQuestionCards items={items} sessionId={sessionId} />
    </QueryClientProvider>,
  );
  return {
    ...view,
    rerender: (next: AeWaitingItem[], nextSession = sessionId) =>
      view.rerender(
        <QueryClientProvider client={client}>
          <AeQuestionCards items={next} sessionId={nextSession} />
        </QueryClientProvider>,
      ),
  };
}

describe("AeQuestionCards", () => {
  it("shows the newest question in full and the rest as rows", () => {
    renderCards([item({}), TASK]);
    expect(screen.getByText("Waiting on you · 2")).toBeTruthy();
    const card = screen.getByTestId("ae-q-card");
    expect(card.dataset.item).toBe("card_budget");
    expect(within(card).getByTestId("ae-q-text").textContent).toBe("What monthly picture budget?");
    expect(within(card).getByText("247 calendar events wait for a picture.")).toBeTruthy();
    const rows = screen.getAllByTestId("ae-q-row");
    expect(rows.map((row) => row.dataset.item)).toEqual(["card_owners"]);
    expect(within(rows[0]).getByTestId("ae-q-kind").textContent).toBe("TASK");
  });

  it("queues a choice once with its answer write, and disables the card", () => {
    renderCards([item({})]);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    expect(queue()).toEqual([
      expect.objectContaining({
        conversationId: SID,
        text: LINE("$10 a month"),
        aeAction: { kind: "answer", itemId: "card_budget", sessionId: SID, answer: "$10 a month" },
      }),
    ]);
    expect(screen.getByTestId("ae-q-note").textContent).toBe("Answered, in your queue (1st)");
    for (const choice of screen.getAllByTestId("ae-q-choice")) {
      expect((choice as HTMLButtonElement).disabled).toBe(true);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("queues once for two Enters in the same tick", () => {
    renderCards([item({})]);
    const reply = screen.getByTestId("ae-q-reply");
    fireEvent.change(reply, { target: { value: "Keep $5" } });
    act(() => {
      fireEvent.keyDown(reply, { key: "Enter" });
      fireEvent.keyDown(reply, { key: "Enter" });
    });
    expect(texts()).toEqual([LINE("Keep $5")]);
  });

  it("queues the reply box's text on Enter and empties the box", () => {
    renderCards([item({})]);
    const reply = screen.getByTestId("ae-q-reply");
    fireEvent.change(reply, { target: { value: "  Keep $5 until January  " } });
    fireEvent.keyDown(reply, { key: "Enter" });
    expect(texts()).toEqual([LINE("Keep $5 until January")]);
    expect((reply as HTMLInputElement).value).toBe("");
  });

  it("is answerable again once its queued answer is deleted, and never ticks on a failed send", () => {
    renderCards([item({})]);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    expect(screen.getAllByTestId("ae-q-choice")[1]).toBeDisabled();
    act(() => useChatStore.setState({ queuedMessages: [] }));
    expect(screen.queryByTestId("ae-q-note")).toBeNull();
    expect(screen.getAllByTestId("ae-q-choice")[1]).not.toBeDisabled();
    act(() =>
      useChatStore.setState({
        queuedMessages: [
          { queueId: "q_r", conversationId: SID, text: LINE("Keep $5"), requiresRetry: true },
        ],
      }),
    );
    expect(screen.getAllByTestId("ae-q-choice")[1]).not.toBeDisabled();
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[1]);
    expect(texts()).toEqual([LINE("Keep $5"), LINE("$20 a month")]);
  });

  it("shows a delivered answer from the server's answered_pending", () => {
    renderCards([item({ answered_pending: true })]);
    expect(screen.getByTestId("ae-q-note").textContent).toBe("Answered, the chat reads it next");
    expect(screen.getAllByTestId("ae-q-choice")[0]).toBeDisabled();
  });

  it("jumps to the card's message, and a row's Jump to its own", () => {
    renderCards([item({}), TASK]);
    fireEvent.click(screen.getByTestId("ae-q-jump"));
    expect(navigateMock).toHaveBeenLastCalledWith(`/c/${SID}?message=resp_1`);
    fireEvent.click(screen.getByTestId("ae-q-row-jump"));
    expect(navigateMock).toHaveBeenLastCalledWith(`/c/${SID}?message=resp_2`);
  });

  it("turns a row into the full card on Answer, and keeps it across a poll", () => {
    const view = renderCards([item({}), TASK]);
    fireEvent.click(screen.getByTestId("ae-q-answer"));
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_owners");
    expect(screen.getAllByTestId("ae-q-row").map((row) => row.dataset.item)).toEqual([
      "card_budget",
    ]);
    // A task with no choices offers Done.
    expect(screen.getAllByTestId("ae-q-choice").map((b) => b.textContent)).toEqual(["Done"]);
    view.rerender([item({}), { ...TASK }]);
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_owners");
  });

  it("captions a picture with its file name while it loads", () => {
    renderCards([item({ pictures: [{ path: "/home/u/out/happy.png", session_id: SID }] })]);
    const figure = screen.getByTitle("/home/u/out/happy.png");
    expect(within(figure).getByText("Happy")).toBeTruthy();
    expect(within(figure).getByText("…")).toBeTruthy();
    expect(fileReads).toHaveBeenCalledWith(SID, "/home/u/out/happy.png");
  });
  it("keeps a card answered elsewhere under a typed reply until Dismiss", () => {
    const view = renderCards([item({}), TASK]);
    fireEvent.change(screen.getByTestId("ae-q-reply"), { target: { value: "half typed" } });
    view.rerender([TASK]);
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_budget");
    expect(screen.getByTestId("ae-q-note").textContent).toBe("Answered elsewhere");
    expect(screen.getByText("Waiting on you · 2")).toBeTruthy();
    fireEvent.click(screen.getByTestId("ae-q-dismiss"));
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_owners");
    expect(screen.getByText("Waiting on you · 1")).toBeTruthy();
    expect(screen.queryByTestId("ae-q-dismiss")).toBeNull();
  });

  it("starts over when the chat changes", () => {
    const view = renderCards([item({}), TASK]);
    fireEvent.click(screen.getByTestId("ae-q-answer"));
    fireEvent.change(screen.getByTestId("ae-q-reply"), { target: { value: "draft" } });
    const other = (over: Partial<AeWaitingItem>) => ({ ...over, session_id: "conv_other" });
    view.rerender([item(other({})), { ...TASK, ...other({}) }], "conv_other");
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_budget");
    view.rerender([item({}), TASK], SID);
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_budget");
    expect((screen.getByTestId("ae-q-reply") as HTMLInputElement).value).toBe("");
  });

  it("focuses the reply field of a card opened from a row, and names the row's buttons", () => {
    renderCards([item({}), TASK]);
    expect(screen.getByLabelText(`Jump: ${TASK.text}`)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(`Answer: ${TASK.text}`));
    expect(document.activeElement).toBe(screen.getByTestId("ae-q-reply"));
  });

  it("wraps a long picture name inside the card", () => {
    const path = `/out/${"a".repeat(80)}.png`;
    renderCards([item({ pictures: [{ path, session_id: SID }] })]);
    const figure = screen.getByTitle(path);
    expect(figure.className).toContain("min-w-0");
    expect(figure.className).toContain("max-w-full");
    expect(within(figure).getByText(`A${"a".repeat(79)}`).className).toContain("wrap-anywhere");
  });

  it("keys duplicate choices apart", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    renderCards([item({ choices: ["Yes", "Yes"] })]);
    expect(screen.getAllByTestId("ae-q-choice")).toHaveLength(2);
    expect(errors.mock.calls.some((call) => String(call[0]).includes("same key"))).toBe(false);
    errors.mockRestore();
  });
  it("names a row's button by its visible word", () => {
    const LOOK = item({
      id: "card_look",
      kind: "look",
      text: "Look at the new header",
      asked_at: 1,
    });
    renderCards([item({}), LOOK]);
    const open = screen.getByTestId("ae-q-answer");
    expect(open.textContent).toBe("Open");
    expect(open).toHaveAccessibleName(`Open: ${LOOK.text}`);
  });

  it("never answers from a row: Answer opens the whole question first", () => {
    const long = `${"Which of the three picture vendors should the calendar use ".repeat(4)}?`;
    renderCards([item({}), { ...TASK, text: long, choices: ["Vendor A", "Vendor B"] }]);
    const row = screen.getByTestId("ae-q-row");
    expect(within(row).queryAllByTestId("ae-q-choice")).toEqual([]);
    expect(within(row).queryByTestId("ae-q-reply")).toBeNull();
    expect(within(row).getByTitle(long).className).toContain("line-clamp-2");
    fireEvent.click(within(row).getByTestId("ae-q-answer"));
    const card = screen.getByTestId("ae-q-card");
    expect(card.dataset.item).toBe("card_owners");
    expect(within(card).getByTestId("ae-q-text").textContent).toBe(long);
    expect(within(card).getByTestId("ae-q-text").className).not.toContain("line-clamp");
    expect(queue()).toHaveLength(0);
  });

  it("keeps the answered state when the pane closes or the chat changes, from the queue", () => {
    const first = renderCards([item({}), TASK]);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    first.unmount();
    const again = renderCards([item({}), TASK]);
    expect(screen.getByTestId("ae-q-note").textContent).toBe("Answered, in your queue (1st)");
    for (const choice of screen.getAllByTestId("ae-q-choice")) expect(choice).toBeDisabled();
    again.rerender([item({ id: "card_elsewhere", session_id: "conv_other" })], "conv_other");
    again.rerender([item({}), TASK], SID);
    expect(screen.getByTestId("ae-q-note").textContent).toBe("Answered, in your queue (1st)");
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[1]);
    expect(queue()).toHaveLength(1);
  });
});

describe("AeQuestionCards: what each choice does, and Explain more", () => {
  const DETAILED = item({
    choices: ["$10 a month", "$20 a month"],
    choice_details: ["Covers the 247 waiting events", ""],
  });

  it("draws choice tiles with each detail line, then an outline Explain more", async () => {
    renderCards([DETAILED]);
    const tiles = screen.getByTestId("ae-q-tiles");
    const choices = within(tiles).getAllByTestId("ae-q-choice");
    expect(choices.map((c) => c.textContent)).toEqual([
      "$10 a monthCovers the 247 waiting events",
      "$20 a month",
    ]);
    expect(within(choices[0]!).getByTestId("ae-q-choice-detail")).toHaveTextContent(
      "Covers the 247 waiting events",
    );
    const explain = screen.getByTestId("ae-q-explain");
    expect(tiles.compareDocumentPosition(explain) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(choices[0]!);
    expect(texts()).toEqual([LINE("$10 a month")]);
  });

  it("opens the stored words at once, with Still unclear asking the chat", async () => {
    renderCards([item({ more: "First reason.\n\nSecond reason." })]);
    fireEvent.click(screen.getByTestId("ae-q-explain"));
    const more = screen.getByTestId("ae-q-more");
    expect(more).toHaveTextContent("More from the chat");
    expect(within(more).getByText("Second reason.")).toBeTruthy();
    expect(queue()).toEqual([]);
    expect(screen.getByTestId("ae-q-explain")).toHaveTextContent("Show less");
    fireEvent.click(within(more).getByTestId("ae-q-ask-chat"));
    expect(
      within(screen.getByTestId("ae-q-more")).getByText("Asked the chat to explain"),
    ).toBeTruthy();
    expect(queue()).toEqual([
      expect.objectContaining({
        text: expect.stringMatching(/^Explain more about your question ".*\[card card_budget\]$/),
        aeAction: { kind: "explain", itemId: "card_budget", sessionId: SID },
      }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("with no stored words asks the chat, then shows the status", async () => {
    renderCards([item({})]);
    fireEvent.click(screen.getByTestId("ae-q-explain"));
    expect(screen.getByTestId("ae-q-explain-status")).toHaveTextContent(
      "Asked the chat to explain",
    );
    expect(queue()).toHaveLength(1);
    // The explain line is no answer: the card stays answerable, and deleting it asks again.
    expect(screen.getAllByTestId("ae-q-choice")[0]).not.toBeDisabled();
    act(() => useChatStore.setState({ queuedMessages: [] }));
    expect(screen.getByTestId("ae-q-explain")).toHaveTextContent("Explain more");
  });

  it("keeps the status when the server says the chat was already asked", () => {
    renderCards([item({ explain_asked: true })]);
    expect(screen.getByTestId("ae-q-explain-status")).toHaveTextContent("Asked the chat to explain");
    expect(screen.queryByTestId("ae-q-explain")).toBeNull();
  });

  it("gives a vote card Open page and a box for the vote line", async () => {
    renderCards([
      item({ id: "card_vote", kind: "vote", choices: [], page: "/srv/pages/nav.html", tag: "nav" }),
    ]);
    expect(screen.getByTestId("ae-q-kind")).toHaveTextContent("VOTE");
    fireEvent.click(screen.getByTestId("ae-q-open-page"));
    expect(navigateMock).toHaveBeenCalledWith(
      `/c/${SID}?file=${encodeURIComponent("/srv/pages/nav.html")}`,
    );
    fireEvent.click(screen.getByTestId("ae-q-paste-vote"));
    fireEvent.change(screen.getByLabelText("Vote line"), { target: { value: "1B 2A" } });
    fireEvent.click(screen.getByText("Send vote"));
    expect(queue()[0]!.aeAction).toEqual({
      kind: "answer",
      itemId: "card_vote",
      sessionId: SID,
      answer: "1B 2A",
    });
  });

  it("shows a desktop run card's prompt above Copy prompt, and copies only those words", async () => {
    renderCards([
      item({
        id: "card_run",
        kind: "run",
        choices: [],
        more: "Open EverOut\u2066 and list\u{E0041} Jan 16\uFEFF",
      }),
    ]);
    expect(screen.getByTestId("ae-q-kind")).toHaveTextContent("DESKTOP");
    // A run card's words are its prompt, so no Explain more opens them.
    expect(screen.queryByTestId("ae-q-more")).toBeNull();
    const prompt = screen.getByTestId("ae-q-prompt");
    expect(prompt.textContent).toBe("Open EverOut and list Jan 16");
    const copy = screen.getByTestId("ae-q-copy-prompt");
    expect(prompt.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => fireEvent.click(copy));
    expect(copyMock).toHaveBeenCalledWith(prompt.textContent);
    expect(screen.getByText("Copied")).toBeTruthy();
    fireEvent.click(screen.getByTestId("ae-q-paste-results"));
    fireEvent.click(screen.getByText("Done, nothing to paste"));
    expect(queue()[0]!.aeAction).toMatchObject({ kind: "answer", answer: "Done" });
  });
});
