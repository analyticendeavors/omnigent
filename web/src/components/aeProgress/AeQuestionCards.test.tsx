import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));
const navigateMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/routing", () => ({ useNavigate: () => navigateMock }));
// A picture read that never settles: the card shows its caption while it loads.
const fileReads = vi.hoisted(() => vi.fn());
// Counts the card's own calls; the module's guard would hide a second one from the route.
vi.mock("@/lib/aeWaitingCards", async (importOriginal) => {
  const real = await importOriginal<typeof waitingCards>();
  return { ...real, answerAeCardOnce: vi.fn(real.answerAeCardOnce) };
});
// The chat's queue: every line the card hands the chat lands here.
const enqueued = vi.hoisted(() => [] as { sessionId: string; text: string }[]);
vi.mock("@/store/chatStore", () => {
  const state = {
    queuedMessages: [],
    enqueueFor: (sessionId: string, text: string) => enqueued.push({ sessionId, text }),
  };
  const useChatStore = Object.assign((select: (s: typeof state) => unknown) => select(state), {
    getState: () => state,
  });
  return { useChatStore };
});
const copyMock = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/clipboard", () => ({ copyText: copyMock }));
vi.mock("@/hooks/useFileContent", () => ({
  fetchFileContent: fileReads,
  fileContentToBlob: vi.fn(),
}));

import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import * as waitingCards from "@/lib/aeWaitingCards";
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

let answerStatus = 200;
let answerMessage = "that question was already answered or closed";
// A gate the answer route waits on, for an answer still in flight.
let answerGate: Promise<void> | null = null;
const answers: { url: string; body: string }[] = [];

function respond(body: unknown, status = 200) {
  return { ok: status < 300, status, json: async () => body } as Response;
}

beforeEach(() => {
  answerStatus = 200;
  answerMessage = "that question was already answered or closed";
  answerGate = null;
  answers.length = 0;
  enqueued.length = 0;
  vi.mocked(waitingCards.answerAeCardOnce).mockClear();
  navigateMock.mockReset();
  fileReads.mockReset();
  fileReads.mockReturnValue(new Promise(() => {}));
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/answer")) {
      answers.push({ url, body: String(init?.body) });
      if (answerGate) await answerGate;
      return respond(
        answerStatus === 200
          ? { ok: true, message: `Answer to your question: ${JSON.parse(String(init?.body)).answer} [card x]` }
          : { error: { message: answerMessage } },
        answerStatus,
      );
    }
    if (url.endsWith("/explain")) {
      answers.push({ url, body: String(init?.body) });
      return respond({ ok: true, message: "Explain your question more. [card x]" });
    }
    return respond({ items: [], counts: {}, total: 0, degraded: [] });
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

  it("posts a choice once and disables the card", async () => {
    renderCards([item({})]);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    await waitFor(() => expect(screen.getByTestId("ae-q-note").textContent).toBe("Sent"));
    expect(answers).toEqual([
      { url: "/v1/ae/cards/card_budget/answer", body: JSON.stringify({ answer: "$10 a month", deliver: "client" }) },
    ]);
    for (const choice of screen.getAllByTestId("ae-q-choice")) {
      expect((choice as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("posts once for two Enters in the same tick", async () => {
    renderCards([item({})]);
    const reply = screen.getByTestId("ae-q-reply");
    fireEvent.change(reply, { target: { value: "Keep $5" } });
    act(() => {
      fireEvent.keyDown(reply, { key: "Enter" });
      fireEvent.keyDown(reply, { key: "Enter" });
    });
    await waitFor(() => expect(screen.getByTestId("ae-q-note").textContent).toBe("Sent"));
    expect(waitingCards.answerAeCardOnce).toHaveBeenCalledTimes(1);
    expect(answers).toHaveLength(1);
  });

  it("posts the reply box's text on Enter", async () => {
    renderCards([item({})]);
    const reply = screen.getByTestId("ae-q-reply");
    fireEvent.change(reply, { target: { value: "  Keep $5 until January  " } });
    fireEvent.keyDown(reply, { key: "Enter" });
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0].body).toBe(JSON.stringify({ answer: "Keep $5 until January", deliver: "client" }));
    await waitFor(() => expect((reply as HTMLInputElement).value).toBe(""));
  });

  it("shows the refusal on a 409 and keeps the card", async () => {
    answerStatus = 409;
    answerMessage =
      "Wall deploy is archived, so it takes no new messages from you; nothing was posted. Tell the user, who can reopen it.";
    const view = renderCards([item({})]);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    await waitFor(() =>
      expect(screen.getByTestId("ae-q-note").textContent).toBe(
        "Wall deploy is archived, so it takes no new messages from you; nothing was posted.",
      ),
    );
    // The refetch drops the card; the refusal stays readable on it.
    view.rerender([]);
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_budget");
    expect(screen.getByTestId("ae-q-note").textContent).toContain("archived");
  });

  it("says Already answered on a settled card's 409", async () => {
    answerStatus = 409;
    renderCards([item({})]);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    await waitFor(() =>
      expect(screen.getByTestId("ae-q-note").textContent).toBe("Already answered"),
    );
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

  it("drops a kept refusal on Dismiss once the list no longer has it", async () => {
    answerStatus = 404;
    const view = renderCards([item({})]);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    await waitFor(() =>
      expect(screen.getByTestId("ae-q-note").textContent).toBe("This question is gone"),
    );
    view.rerender([]);
    fireEvent.click(screen.getByTestId("ae-q-dismiss"));
    expect(screen.queryByTestId("ae-questions")).toBeNull();
  });

  it("keeps a settled card's controls off after Already answered", async () => {
    answerStatus = 409;
    renderCards([item({})]);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    await waitFor(() =>
      expect(screen.getByTestId("ae-q-note").textContent).toBe("Already answered"),
    );
    for (const choice of screen.getAllByTestId("ae-q-choice")) {
      expect((choice as HTMLButtonElement).disabled).toBe(true);
    }
    expect((screen.getByTestId("ae-q-reply") as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[1]);
    expect(answers).toHaveLength(1);
  });

  it("keeps an answer's result when the reader leaves the card while it is out", async () => {
    let open!: () => void;
    answerGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    renderCards([item({}), TASK]);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    await waitFor(() => expect(answers).toHaveLength(1));
    fireEvent.click(screen.getByTestId("ae-q-answer"));
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_owners");
    await act(async () => open());
    fireEvent.click(screen.getByTestId("ae-q-answer"));
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_budget");
    await waitFor(() => expect(screen.getByTestId("ae-q-note").textContent).toBe("Sent"));
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[1]);
    expect(answers).toHaveLength(1);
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
    expect(answers).toHaveLength(0);
  });

  it("keeps Sent and the choices off when the pane closes or the chat changes while posting", async () => {
    let open!: () => void;
    answerGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const first = renderCards([item({}), TASK], SID, client);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    await waitFor(() => expect(answers).toHaveLength(1));
    // The pane closes while the answer is out, and the answer lands with no card on screen.
    first.unmount();
    await act(async () => open());
    const again = renderCards([item({}), TASK], SID, client);
    expect(screen.getByTestId("ae-q-note").textContent).toBe("Sent");
    for (const choice of screen.getAllByTestId("ae-q-choice")) expect(choice).toBeDisabled();
    // Off to another chat and back: the outcome is kept by card id, not by chat.
    again.rerender([item({ id: "card_elsewhere", session_id: "conv_other" })], "conv_other");
    again.rerender([item({}), TASK], SID);
    expect(screen.getByTestId("ae-q-note").textContent).toBe("Sent");
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[1]);
    expect(answers).toHaveLength(1);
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
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(enqueued).toEqual([{ sessionId: SID, text: "Answer to your question: $10 a month [card x]" }]);
  });

  it("opens the stored words at once, with Still unclear asking the chat", async () => {
    renderCards([item({ more: "First reason.\n\nSecond reason." })]);
    fireEvent.click(screen.getByTestId("ae-q-explain"));
    const more = screen.getByTestId("ae-q-more");
    expect(more).toHaveTextContent("More from the chat");
    expect(within(more).getByText("Second reason.")).toBeTruthy();
    expect(answers).toEqual([]);
    expect(screen.getByTestId("ae-q-explain")).toHaveTextContent("Show less");
    fireEvent.click(within(more).getByTestId("ae-q-ask-chat"));
    await waitFor(() =>
      expect(within(screen.getByTestId("ae-q-more")).getByText("Asked the chat to explain")).toBeTruthy(),
    );
    expect(answers).toEqual([{ url: "/v1/ae/cards/card_budget/explain", body: "{}" }]);
    expect(enqueued).toEqual([{ sessionId: SID, text: "Explain your question more. [card x]" }]);
  });

  it("with no stored words asks the chat, then shows the status", async () => {
    renderCards([item({})]);
    fireEvent.click(screen.getByTestId("ae-q-explain"));
    expect(await screen.findByTestId("ae-q-explain-status")).toHaveTextContent(
      "Asked the chat to explain",
    );
    expect(enqueued).toHaveLength(1);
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
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(JSON.parse(answers[0]!.body)).toEqual({ answer: "1B 2A", deliver: "client" });
  });

  it("gives a desktop run card Copy prompt and Paste results, with Done for nothing to paste", async () => {
    renderCards([
      item({ id: "card_run", kind: "run", choices: [], more: "Open EverOut and list Jan 16" }),
    ]);
    expect(screen.getByTestId("ae-q-kind")).toHaveTextContent("DESKTOP");
    // A run card's words are its prompt, so no Explain more opens them.
    expect(screen.queryByTestId("ae-q-more")).toBeNull();
    fireEvent.click(screen.getByTestId("ae-q-copy-prompt"));
    expect(copyMock).toHaveBeenCalledWith("Open EverOut and list Jan 16");
    expect(await screen.findByText("Copied")).toBeTruthy();
    fireEvent.click(screen.getByTestId("ae-q-paste-results"));
    fireEvent.click(screen.getByText("Done, nothing to paste"));
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(JSON.parse(answers[0]!.body).answer).toMatch(/^Done/);
  });
});
