import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));
const navigateMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/routing", () => ({ useNavigate: () => navigateMock }));
// A picture read that never settles: the card shows its caption while it loads.
const fileReads = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/useFileContent", () => ({
  fetchFileContent: fileReads,
  fileContentToBlob: vi.fn(),
}));

import type { AeWaitingItem } from "@/lib/aeWaitingCards";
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
const answers: { url: string; body: string }[] = [];

function respond(body: unknown, status = 200) {
  return { ok: status < 300, status, json: async () => body } as Response;
}

beforeEach(() => {
  answerStatus = 200;
  answerMessage = "that question was already answered or closed";
  answers.length = 0;
  navigateMock.mockReset();
  fileReads.mockReset();
  fileReads.mockReturnValue(new Promise(() => {}));
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/answer")) {
      answers.push({ url, body: String(init?.body) });
      return respond(
        answerStatus === 200 ? { ok: true } : { error: { message: answerMessage } },
        answerStatus,
      );
    }
    return respond({ items: [], counts: {}, total: 0, degraded: [] });
  });
});
afterEach(cleanup);

function renderCards(items: AeWaitingItem[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <AeQuestionCards items={items} />
    </QueryClientProvider>,
  );
  return {
    ...view,
    rerender: (next: AeWaitingItem[]) =>
      view.rerender(
        <QueryClientProvider client={client}>
          <AeQuestionCards items={next} />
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
    const [first] = screen.getAllByTestId("ae-q-choice");
    fireEvent.click(first);
    fireEvent.click(first);
    await waitFor(() => expect(screen.getByTestId("ae-q-note").textContent).toBe("Sent"));
    expect(answers).toEqual([
      { url: "/v1/ae/cards/card_budget/answer", body: JSON.stringify({ answer: "$10 a month" }) },
    ]);
    for (const choice of screen.getAllByTestId("ae-q-choice")) {
      expect((choice as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("posts the reply box's text on Enter", async () => {
    renderCards([item({})]);
    const reply = screen.getByTestId("ae-q-reply");
    fireEvent.change(reply, { target: { value: "  Keep $5 until January  " } });
    fireEvent.keyDown(reply, { key: "Enter" });
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0].body).toBe(JSON.stringify({ answer: "Keep $5 until January" }));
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
});
