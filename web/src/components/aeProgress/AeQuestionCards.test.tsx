import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
    files?: File[];
  }
  let seq = 0;
  const useChatStore = create<{
    queuedMessages: Queued[];
    blocks: unknown[];
    submitApproval: (...args: unknown[]) => Promise<void>;
    enqueueFor: (conversationId: string, text: string, aeAction?: unknown, files?: File[]) => void;
  }>()((set) => ({
    queuedMessages: [],
    blocks: [],
    submitApproval: async () => {},
    enqueueFor: (conversationId, text, aeAction, files) =>
      set((st) => ({
        queuedMessages: [
          ...st.queuedMessages,
          {
            queueId: `q_${++seq}`,
            conversationId,
            text,
            ...(aeAction ? { aeAction } : {}),
            ...(files && files.length > 0 ? { files } : {}),
          },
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

import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { FileViewerContext } from "@/shell/FileViewerContext";
import { aeResetActionsInFlight } from "@/lib/aeQueuedActions";
import { ElicitationCard } from "@/components/blocks/ApprovalCard";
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

// An older decision, whose row's Answer opens it as the full card.
const OWNERS = item({
  id: "card_owners",
  text: "Who owns the picture pin tests?",
  choices: ["Me", "The team"],
  asked_at: 1_796_840_000,
  url: `/c/${SID}?message=resp_2`,
});

const queue = () => useChatStore.getState().queuedMessages;
/** The server posts the card made: path and parsed body, list reads left out. */
const posts = () =>
  fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
    .map(([path, init]) => ({
      path: path as string,
      body: JSON.parse((init as RequestInit).body as string) as Record<string, unknown>,
    }));
const answerPost = (answer: string, id = "card_budget") => ({
  path: `/v1/ae/cards/${id}/answer`,
  body: { answer, deliver: "queue" },
});
const texts = () => queue().map((m) => m.text);
const LINE = (answer: string, id = "card_budget", q = item({}).text) =>
  `Answer to your question "${q}": ${answer} [card ${id}]`;

const png = (name = "shot.png") => new File([new Uint8Array(10)], name, { type: "image/png" });
/** A Ctrl+V into *field*: file items for *files*, a text item for *text*; true when not claimed. */
function paste(field: HTMLElement, { files = [], text }: { files?: File[]; text?: string }) {
  const items = [
    ...(text === undefined ? [] : [{ kind: "string", type: "text/plain", getAsFile: () => null }]),
    ...files.map((file) => ({ kind: "file", type: file.type, getAsFile: () => file })),
  ];
  const getData = (type: string) => (type === "text/plain" ? (text ?? "") : "");
  return fireEvent.paste(field, { clipboardData: { items, getData } });
}
const chips = () => screen.queryAllByRole("button", { name: /^Remove / });

beforeEach(() => {
  useChatStore.setState({ queuedMessages: [] });
  aeResetActionsInFlight();
  navigateMock.mockReset();
  fileReads.mockReset();
  fileReads.mockReturnValue(new Promise(() => {}));
  copyMock.mockClear();
  fetchMock.mockReset();
  // Posts are taken by the server; the list read has no server here, so the cache stays as seeded.
  fetchMock.mockImplementation(async (_path: string, init?: RequestInit) => {
    if (init?.method !== "POST") throw new Error("no list server in this test");
    return { ok: true, status: 200, json: async () => ({ queue_id: "qa_1" }) };
  });
});
afterEach(cleanup);

/** A client holding the server's list with these items open, as the list read leaves it. */
function seeded(items: AeWaitingItem[]) {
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
  return client;
}

function renderCards(
  items: AeWaitingItem[],
  sessionId = SID,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  steps: AeWaitingItem[] = [],
) {
  const view = render(
    <QueryClientProvider client={client}>
      <AeQuestionCards items={items} steps={steps} sessionId={sessionId} />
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
  it("draws a web link in a card's words, its extra words and a row as a named link", () => {
    const release = "https://github.com/o/widgets/actions/workflows/release.yml";
    const text = `Start the practice run: open ${release} signed in, press Run workflow.`;
    renderCards([
      item({ text, kind: "task", choices: [], more: `See ${release}.` }),
      item({ ...OWNERS, text: `Who owns ${release}?` }),
    ]);
    const card = screen.getByTestId("ae-q-card");
    const link = within(card).getByRole("link", { name: "widgets - release.yml" });
    expect(link).toHaveAttribute("href", release);
    expect(link).toHaveAttribute("target", "_blank");
    fireEvent.click(within(card).getByTestId("ae-q-explain"));
    expect(within(screen.getByTestId("ae-q-more")).getByRole("link")).toHaveAttribute(
      "href",
      release,
    );
    expect(within(screen.getByTestId("ae-q-row")).getByRole("link")).toHaveAttribute(
      "href",
      release,
    );
  });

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

  it("keeps a link whole when its words hold a question mark, and links the detail line", () => {
    const notes = "https://github.com/acme/widgets/pull/1";
    renderCards([item({ text: `Read [Ready? Notes](${notes}) now? Then see ${notes}.` })]);
    const card = screen.getByTestId("ae-q-card");
    expect(within(card).getByTestId("ae-q-text").textContent).toBe(
      "Read Ready? Notes (github.com) now?",
    );
    expect(within(card).getByRole("link", { name: "widgets - PR 1" })).toHaveAttribute(
      "href",
      notes,
    );
  });

  it("posts a choice once to the server's queue, and moves the card to queued", async () => {
    const client = seeded([item({})]);
    renderCards([item({})], SID, client);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    await act(async () => {});
    expect(posts()).toEqual([answerPost("$10 a month")]);
    expect(queue()).toEqual([]);
    const list = client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;
    expect(list.items).toEqual([]);
    expect(list.total).toBe(0);
    expect(list.queued[0]).toMatchObject({
      id: "card_budget",
      state: "queued",
      queued_act: "answer",
      queue_id: "qa_1",
      queued_line: LINE("$10 a month"),
    });
  });

  it("posts once for two Enters in the same tick", async () => {
    renderCards([item({})]);
    const reply = screen.getByTestId("ae-q-reply");
    fireEvent.change(reply, { target: { value: "Keep $5" } });
    act(() => {
      fireEvent.keyDown(reply, { key: "Enter" });
      fireEvent.keyDown(reply, { key: "Enter" });
    });
    await act(async () => {});
    expect(posts()).toEqual([answerPost("Keep $5")]);
  });

  it("posts the reply box's text on Enter and empties the box", async () => {
    renderCards([item({})]);
    const reply = screen.getByTestId("ae-q-reply");
    fireEvent.change(reply, { target: { value: "  Keep $5 until January  " } });
    fireEvent.keyDown(reply, { key: "Enter" });
    await act(async () => {});
    expect(posts()).toEqual([answerPost("Keep $5 until January")]);
    expect(queue()).toEqual([]);
    expect((reply as HTMLInputElement).value).toBe("");
  });

  it("puts the card back when the server refuses the answer, and shows the not-sent line", async () => {
    fetchMock.mockImplementation(async (_path: string, init?: RequestInit) => {
      if (init?.method !== "POST") throw new Error("no list server in this test");
      return { ok: false, status: 409, json: async () => ({ detail: "the card is gone" }) };
    });
    const client = seeded([item({})]);
    renderCards([item({})], SID, client);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    await act(async () => {});
    // The refused post reads the list again; the server's list has the card open with its error.
    const list = client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;
    client.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, {
      ...list,
      items: [item({ queue_error: "the chat refused it" })],
      queued: [],
      total: 1,
    });
    cleanup();
    renderCards([item({ queue_error: "the chat refused it" })], SID, client);
    expect(screen.getByText("Your answer did not send; answer again.")).toBeTruthy();
    expect(screen.queryByTestId("ae-q-note")).toBeNull();
    expect(screen.getAllByTestId("ae-q-choice")[1]).not.toBeDisabled();
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[1]);
    await act(async () => {});
    expect(posts().map((p) => p.body.answer)).toEqual(["$10 a month", "$20 a month"]);
  });

  it("shows a delivered answer from the server's answered_pending", () => {
    renderCards([item({ answered_pending: true })]);
    expect(screen.getByTestId("ae-q-note").textContent).toBe("Reading your answer");
    // One line in place of the card, and nothing said to be waiting.
    expect(screen.queryByTestId("ae-q-card")).toBeNull();
    expect(screen.queryByTestId("ae-q-choice")).toBeNull();
    expect(screen.queryByText(/Waiting on you/)).toBeNull();
    fireEvent.click(screen.getByTestId("ae-q-reading-jump"));
    expect(navigateMock).toHaveBeenLastCalledWith(`/c/${SID}?message=resp_1`);
  });

  it("moves on to the next question while the chat reads an answer", () => {
    const view = renderCards([item({}), OWNERS]);
    expect(screen.getByText("Waiting on you · 2")).toBeTruthy();
    view.rerender([item({ answered_pending: true }), OWNERS]);
    expect(screen.getByTestId("ae-q-reading").dataset.item).toBe("card_budget");
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_owners");
    expect(screen.getByText("Waiting on you · 1")).toBeTruthy();
    expect(screen.queryByTestId("ae-q-row")).toBeNull();
  });

  it("jumps to the card's message, and a row's Jump to its own", () => {
    renderCards([item({}), TASK]);
    fireEvent.click(screen.getByTestId("ae-q-jump"));
    expect(navigateMock).toHaveBeenLastCalledWith(`/c/${SID}?message=resp_1`);
    fireEvent.click(screen.getByTestId("ae-q-row-jump"));
    expect(navigateMock).toHaveBeenLastCalledWith(`/c/${SID}?message=resp_2`);
  });

  it("turns a row into the full card on Answer, and keeps it across a poll", () => {
    const view = renderCards([item({}), OWNERS]);
    fireEvent.click(screen.getByTestId("ae-q-answer"));
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_owners");
    expect(screen.getAllByTestId("ae-q-row").map((row) => row.dataset.item)).toEqual([
      "card_budget",
    ]);
    view.rerender([item({}), { ...OWNERS }]);
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_owners");
  });

  it("offers Done on a task card, and takes Done straight from a task's row", async () => {
    renderCards([TASK]);
    expect(screen.getAllByTestId("ae-q-choice").map((b) => b.textContent)).toEqual(["Done"]);
    cleanup();
    renderCards([item({}), TASK]);
    expect(screen.getByTestId("ae-q-answer")).toHaveTextContent("Done");
    fireEvent.click(screen.getByTestId("ae-q-answer"));
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_budget");
    await act(async () => {});
    expect(posts()).toEqual([answerPost("Done", "card_owners")]);
    expect(queue()).toEqual([]);
  });

  it("lists this chat's steps under its questions, counted in Waiting on you", () => {
    const step = item({
      id: "step:conv_q:3",
      kind: "task",
      text: "Sign in to the vendor portal",
      choices: [],
      url: `/c/${SID}?message=resp_3`,
    });
    renderCards([item({})], SID, undefined, [step]);
    expect(screen.getByText("Waiting on you · 2")).toBeTruthy();
    expect(screen.getByText("Also waiting · 1")).toBeTruthy();
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_budget");
    const steps = screen.getByTestId("ae-q-steps");
    expect(
      within(steps)
        .getAllByTestId("ae-progress-move")
        .map((row) => row.dataset.item),
    ).toEqual([step.id]);
    expect(screen.queryByTestId("ae-progress-your-move")).toBeNull();
  });

  it("keeps the inbox's actions on a step in the list: Paste results, clear with a reason, Undo", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const step = item({
        id: "step:conv_q:4",
        kind: "run",
        text: "Run the export on your desktop",
        choices: [],
        more: "export --all",
        url: `/c/${SID}?message=resp_4`,
      });
      renderCards([item({})], SID, undefined, [step]);
      const row = within(screen.getByTestId("ae-q-steps")).getByTestId("ae-progress-move");
      await user.click(within(row).getByTestId("ae-row-paste-results"));
      expect(within(row).getByRole("textbox")).toBeTruthy();
      await user.click(within(row).getByTestId("ae-row-x"));
      const reasons = within(row).getAllByTestId("ae-row-reason");
      expect(reasons.map((r) => r.textContent)).toContain("Already done");
      await user.click(reasons.find((r) => r.textContent === "Already done")!);
      expect(screen.queryByTestId("ae-progress-move")).toBeNull();
      await user.click(screen.getByTestId("ae-inbox-undo"));
      expect(within(screen.getByTestId("ae-q-steps")).getByTestId("ae-progress-move")).toBeTruthy();
      expect(texts()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives an older vote row Answer beside Open page, and Answer opens its reply box", async () => {
    const user = userEvent.setup();
    const vote = item({
      id: "card_vote_old",
      kind: "vote",
      choices: [],
      page: "/srv/pages/nav.html",
      tag: "nav",
      text: "Vote on the nav options",
    });
    renderCards([item({}), vote]);
    const row = screen.getByTestId("ae-q-row");
    expect(within(row).getByTestId("ae-q-open-page")).toHaveTextContent("Open page");
    await user.click(within(row).getByTestId("ae-q-answer"));
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_vote_old");
    expect(document.activeElement).toBe(screen.getByTestId("ae-q-reply"));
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
    const view = renderCards([item({}), OWNERS]);
    fireEvent.click(screen.getByTestId("ae-q-answer"));
    fireEvent.change(screen.getByTestId("ae-q-reply"), { target: { value: "draft" } });
    const other = (over: Partial<AeWaitingItem>) => ({ ...over, session_id: "conv_other" });
    view.rerender([item(other({})), { ...OWNERS, ...other({}) }], "conv_other");
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_budget");
    view.rerender([item({}), OWNERS], SID);
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_budget");
    expect((screen.getByTestId("ae-q-reply") as HTMLInputElement).value).toBe("");
  });

  it("focuses the reply field of a card opened from a row, and names the row's buttons", () => {
    renderCards([item({}), OWNERS]);
    expect(screen.getByLabelText(`Jump: ${OWNERS.text}`)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(`Answer: ${OWNERS.text}`));
    expect(document.activeElement).toBe(screen.getByTestId("ae-q-reply"));
  });

  it("wraps a long picture name inside the card", () => {
    const path = `/out/${"a".repeat(80)}.png`;
    renderCards([item({ pictures: [{ path, session_id: SID }] })]);
    const figure = screen.getByTitle(path);
    expect(figure.className).toContain("max-w-full");
    expect(within(figure).getByText(`A${"a".repeat(79)}`).className).toContain("wrap-anywhere");
  });

  it("ticks several choices on a multi_select card and posts them once as one comma list", async () => {
    const multi = item({ multi_select: true });
    const client = seeded([multi]);
    renderCards([multi], SID, client);
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes.map((b) => b.textContent)).toEqual(item({}).choices);
    fireEvent.click(boxes[2]!);
    fireEvent.click(boxes[0]!);
    expect(posts()).toEqual([]);
    fireEvent.click(screen.getByTestId("ae-q-multi-send"));
    fireEvent.click(screen.getByTestId("ae-q-multi-send"));
    await act(async () => {});
    const answer = `${item({}).choices[0]}, ${item({}).choices[2]}`;
    expect(posts()).toEqual([answerPost(answer)]);
    expect(client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!.queued[0]).toMatchObject({
      queued_line: LINE(answer),
    });
  });

  it("keeps one-click choices when multi_select is off or there is one choice", () => {
    renderCards([item({ multi_select: true, choices: ["Only"] })]);
    expect(screen.queryByTestId("ae-q-multi")).toBeNull();
    expect(screen.getAllByTestId("ae-q-choice")).toHaveLength(1);
  });

  it("fills only the recommended choice, with a badge; the rest are outlined", () => {
    renderCards([item({ recommended: 1 })]);
    const choices = screen.getAllByTestId("ae-q-choice");
    expect(choices[1]!.className).toContain("bg-primary");
    expect(within(choices[1]!).getByTestId("ae-q-recommended")).toHaveTextContent("Recommended");
    expect(choices[0]!.className).not.toContain("bg-primary");
    expect(choices[0]!.className).toContain("border-foreground/60");
    expect(screen.getAllByTestId("ae-q-recommended")).toHaveLength(1);
  });

  it("marks no choice pink when none is recommended, or the index is out of range", () => {
    renderCards([item({ recommended: 7 })]);
    for (const choice of screen.getAllByTestId("ae-q-choice")) {
      expect(choice.className).not.toContain("bg-primary");
    }
    expect(screen.queryByTestId("ae-q-recommended")).toBeNull();
  });

  it("draws a picture on each choice tile, opens it full size, and picks from there", async () => {
    const pictures = ["a", "b", "c"].map((n) => ({ path: `/out/${n}.png`, session_id: SID }));
    renderCards([item({ choice_pictures: pictures })]);
    const tiles = screen.getAllByTestId("ae-q-tile");
    expect(tiles).toHaveLength(3);
    expect(screen.queryByTestId("ae-q-strip")).toBeNull();
    fireEvent.click(within(tiles[1]!).getByTestId("ae-q-picture"));
    const viewer = screen.getByRole("dialog");
    expect(viewer).toHaveAccessibleName("Picture 2 of 3: $20 a month");
    expect(document.activeElement).toBe(screen.getByTestId("ae-q-viewer-pick"));
    fireEvent.keyDown(viewer, { key: "ArrowRight" });
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Picture 3 of 3: Keep $5");
    fireEvent.click(screen.getByTestId("ae-q-viewer-pick"));
    await act(async () => {});
    expect(posts()).toEqual([answerPost("Keep $5")]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the viewer modal: Tab cycles inside, the page is inert, a click on the picture keeps its keys", async () => {
    const user = userEvent.setup();
    const pictures = ["a", "b", "c"].map((n) => ({ path: `/out/${n}.png`, session_id: SID }));
    const outside = document.createElement("button");
    outside.textContent = "Page button";
    document.body.appendChild(outside);
    // A document Escape handler, as the dock has: it must not hear the viewer's Escape.
    const dockEscape = vi.fn();
    document.addEventListener("keydown", (event) => event.key === "Escape" && dockEscape());
    try {
      renderCards([item({ choice_pictures: pictures })]);
      const opener = screen.getAllByTestId("ae-q-picture")[1]!;
      await user.click(opener);
      const viewer = screen.getByRole("dialog");
      expect(outside.inert).toBe(true);
      const pick = screen.getByTestId("ae-q-viewer-pick");
      expect(document.activeElement).toBe(pick);
      // Tab and Shift+Tab stay inside: close, previous, next, Pick.
      const stops = within(viewer).getAllByRole("button");
      const visited: Element[] = [];
      for (const _stop of [...stops, null]) {
        // Each Tab moves on from where the one before left the focus.
        // oxlint-disable-next-line no-await-in-loop
        await user.tab();
        visited.push(document.activeElement!);
      }
      expect(visited.every((el) => viewer.contains(el))).toBe(true);
      // One more Tab than there are buttons: every button once, then round to the start.
      expect(new Set(visited).size).toBe(stops.length);
      await user.tab({ shift: true });
      expect(viewer.contains(document.activeElement)).toBe(true);
      // A click on the picture area leaves focus in the dialog; the arrows still turn pages.
      await user.click(within(viewer).getByText("$20 a month"));
      expect(viewer.contains(document.activeElement)).toBe(true);
      await user.keyboard("{ArrowRight}");
      expect(screen.getByRole("dialog")).toHaveAccessibleName("Picture 3 of 3: Keep $5");
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(dockEscape).not.toHaveBeenCalled();
      expect(outside.inert).toBe(false);
      expect(document.activeElement).toBe(opener);
      expect(texts()).toEqual([]);
    } finally {
      outside.remove();
    }
  });

  it("numbers choice pictures in a strip when they do not line up with the choices", () => {
    // Two pictures for three choices: the server sends only choice_pictures, never both.
    const pictures = ["a", "b"].map((n) => ({ path: `/out/${n}.png`, session_id: SID }));
    renderCards([item({ choice_pictures: pictures })]);
    expect(screen.queryAllByTestId("ae-q-tile")).toHaveLength(0);
    const strip = screen.getByTestId("ae-q-strip");
    expect(within(strip).getAllByTestId("ae-q-picture")).toHaveLength(2);
    fireEvent.click(within(strip).getAllByTestId("ae-q-picture")[1]!);
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Picture 2 of 2: B");
    expect(screen.queryByTestId("ae-q-viewer-pick")).toBeNull();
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

  it("gives a look card its Approve, and no live Approve once the card is answered", () => {
    const bound = {
      repo: "acme/widgets",
      number: 42,
      sha: "0123456789abcdef0123456789abcdef01234567",
      title: "Fix the widget menu",
    };
    const look = (extra: Partial<AeWaitingItem>) =>
      item({ id: "card_look", kind: "look", text: "Look at the menu", merge_pr: bound, ...extra });
    const view = renderCards([look({})]);
    const live = screen.getByTestId("ae-q-look-approve");
    expect(live.textContent).toBe("Approve");
    expect((live as HTMLButtonElement).disabled).toBe(false);
    view.unmount();
    renderCards([look({ answered_pending: true })]);
    const answered = screen.getByTestId("ae-q-look-approve");
    expect(answered.textContent).toBe("Answered");
    expect((answered as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(answered);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/approve-look"))).toBe(false);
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

  it("keeps the answered state when the pane closes or the chat changes, from the server's list", async () => {
    const client = seeded([item({}), TASK]);
    const first = renderCards([item({}), TASK], SID, client);
    fireEvent.click(screen.getAllByTestId("ae-q-choice")[0]);
    await act(async () => {});
    first.unmount();
    // The list the next render reads: the answered card sits in queued, no longer open.
    const list = client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;
    expect(list.items.map((one) => one.id)).toEqual(["card_owners"]);
    expect(list.queued.map((one) => one.id)).toEqual(["card_budget"]);
    const again = renderCards(list.items, SID, client);
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_owners");
    again.rerender([item({ id: "card_elsewhere", session_id: "conv_other" })], "conv_other");
    again.rerender(list.items, SID);
    expect(client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!.queued).toHaveLength(1);
    expect(posts()).toHaveLength(1);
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
    await act(async () => {});
    expect(posts()).toEqual([answerPost("$10 a month")]);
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
    expect(screen.getByTestId("ae-q-explain-status")).toHaveTextContent(
      "Asked the chat to explain",
    );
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
    // One reply box takes the vote line: no second paste box.
    const reply = screen.getByTestId("ae-q-reply");
    expect(reply).toHaveAttribute("placeholder", "Paste the vote line, or type an answer…");
    fireEvent.change(reply, { target: { value: "1B 2A" } });
    fireEvent.keyDown(reply, { key: "Enter" });
    await act(async () => {});
    expect(posts()).toEqual([answerPost("1B 2A", "card_vote")]);
  });

  const viewerFor = (openFile: unknown, conversationId: string) =>
    ({ openFile, conversationId }) as never;
  /** The cards inside a chat's file viewer, focused on `here`. */
  function renderInViewer(items: AeWaitingItem[], openFile: (path: string) => void, here = SID) {
    render(
      <QueryClientProvider client={new QueryClient()}>
        {/* oxlint-disable-next-line react/jsx-no-constructed-context-values -- a test renders it once */}
        <FileViewerContext.Provider value={viewerFor(openFile, here)}>
          <AeQuestionCards items={items} sessionId={SID} />
        </FileViewerContext.Provider>
      </QueryClientProvider>,
    );
  }
  const PAGE = "/srv/pages/nav.html";
  const vote = (id: string) => item({ id, kind: "vote", choices: [], page: PAGE, tag: "nav" });

  it("opens a vote card's page in the viewer of the chat you are on", () => {
    const openFile = vi.fn();
    renderInViewer([vote("card_vote")], openFile);
    fireEvent.click(screen.getByTestId("ae-q-open-page"));
    expect(openFile).toHaveBeenCalledWith(PAGE);
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("opens an Also waiting row's page in the viewer of the chat you are on", () => {
    const openFile = vi.fn();
    renderInViewer([item({}), vote("card_vote_old")], openFile);
    fireEvent.click(within(screen.getByTestId("ae-q-row")).getByTestId("ae-q-open-page"));
    expect(openFile).toHaveBeenCalledWith(PAGE);
    expect(navigateMock).not.toHaveBeenCalled();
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
    // The one reply box is the results box; Done goes without results.
    expect(screen.getByTestId("ae-q-reply").tagName).toBe("TEXTAREA");
    fireEvent.click(screen.getByTestId("ae-q-nothing"));
    await act(async () => {});
    expect(posts()).toEqual([answerPost("Done", "card_run")]);
  });
});

// Needs-levels vote 3A (2026-12-10): a pop-up holds the chat, so it heads the list in a pink
// band, above the cards that let the chat keep working.
describe("AeQuestionCards paused band", () => {
  const POPUP = {
    kind: "question" as const,
    key: "question:elic_1",
    anchor: "elic_1",
    order: 0,
    text: "Which merge method should the new Git setting use by default?",
  };
  const renderPaused = (popups: (typeof POPUP)[]) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AeQuestionCards items={[item({}), TASK]} sessionId={SID} popups={popups} />
      </QueryClientProvider>,
    );

  it("heads the list with a pink band for the chat's pop-up, above the cards", () => {
    renderPaused([POPUP]);
    const band = screen.getByTestId("ae-paused-band");
    expect(within(band).getByText("Paused until you answer")).toBeTruthy();
    expect(within(band).getByText("· the chat waits for this")).toBeTruthy();
    expect(within(band).getByTestId("ae-awaiting-marker").dataset.level).toBe("paused");
    expect(within(band).getByText(POPUP.text)).toBeTruthy();
    expect(within(band).getByRole("button", { name: /Jump to it/ })).toBeTruthy();
    expect(band.className).toContain("border-t-2");
    expect(band.className).toContain("border-brand-accent");
    expect(band.className).toContain("bg-[#fdf2f7]");
    expect(band.className).toContain("dark:bg-[#3d2733]");
    const caption = screen.getByText("Waiting on you, chat keeps working · 2");
    expect(caption.closest("h3")!.querySelector("[data-level]")!.getAttribute("data-level")).toBe(
      "waiting",
    );
    // The band comes first.
    const card = screen.getByTestId("ae-q-card");
    expect(band.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // 2026-12-16: the open tray covers the card in the chat, so the band answers it in place.
  describe("with the pop-up's own card in the store", () => {
    const SLOTS = {
      type: "elicitation",
      ctx: { agent: null, depth: 0, turn: 0, timestamp: 0, responseId: "r", itemId: null },
      elicitationId: "elic_1",
      message:
        "ae_slot_cap: Slots full: 2 of 2 taken. Run this as the 3rd? 1. Sample chat one (elapsed 2h) 2. Sample chat two (elapsed 11m) To park one instead, the longest running: Sample chat one. Accept to run it as overflow, or decline, then park one in the Parking Lot or flip one to review.",
      phase: "request",
      policyName: "ae_slot_cap",
      contentPreview: "",
      requestedSchema: {},
      status: "pending",
      response: null,
    };
    const submit = vi.fn(async () => {});
    const seed = (blocks: unknown[]) =>
      useChatStore.setState({ blocks, submitApproval: submit } as never);
    beforeEach(() => {
      submit.mockClear();
      seed([SLOTS]);
    });
    afterEach(() => seed([]));

    it("shows the slots prompt with its buttons, the slot list folded and no Jump", () => {
      renderPaused([{ ...POPUP, text: SLOTS.message }]);
      const band = within(screen.getByTestId("ae-paused-band"));
      expect(band.getByText(/Run this as the 3rd\?$/)).toBeTruthy();
      expect(band.getByRole("button", { name: /Run as overflow/ })).toBeTruthy();
      expect(band.getByRole("button", { name: /Decline/ })).toBeTruthy();
      expect(band.getByTestId("ae-slots-full-toggle").getAttribute("aria-expanded")).toBe("false");
      expect(band.queryByRole("button", { name: /Jump to it/ })).toBeNull();
    });

    it.each([
      ["Run as overflow", "accept"],
      ["Decline", "decline"],
    ])("%s answers the pop-up once, from the band", async (name, action) => {
      renderPaused([POPUP]);
      const band = within(screen.getByTestId("ae-paused-band"));
      await userEvent.click(band.getByRole("button", { name: new RegExp(name) }));
      expect(submit).toHaveBeenCalledTimes(1);
      expect((submit.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["elic_1", action]);
    });

    it("ticks its own copy of a question, never the chat's copy behind it", async () => {
      const ASK = {
        ...SLOTS,
        phase: "pre_tool_use",
        policyName: "claude_native_permission",
        message: "Claude wants to call **AskUserQuestion**",
        askUserQuestion: {
          questions: [
            {
              question: "Which checks?",
              header: "Checks",
              multiSelect: true,
              options: [{ label: "Lint" }, { label: "Types" }],
            },
          ],
        },
      };
      seed([ASK]);
      render(
        <QueryClientProvider client={new QueryClient()}>
          <div data-testid="chat-copy">
            <ElicitationCard item={{ ...ASK, kind: "elicitation" } as never} />
          </div>
          <AeQuestionCards items={[]} sessionId={SID} popups={[POPUP]} />
        </QueryClientProvider>,
      );
      const ids = [...document.querySelectorAll("input[id]")].map((el) => el.id);
      expect(ids).toHaveLength(6);
      expect(new Set(ids).size).toBe(6);
      const band = within(screen.getByTestId("ae-paused-band"));
      await userEvent.click(band.getByText("Lint"));
      const lint = (scope: { getByRole: typeof screen.getByRole }) =>
        (scope.getByRole("checkbox", { name: /Lint/ }) as HTMLInputElement).checked;
      expect(lint(band)).toBe(true);
      expect(lint(within(screen.getByTestId("chat-copy")))).toBe(false);
    });

    it("keeps the line and Jump for a prompt the store has no card for", () => {
      seed([{ ...SLOTS, elicitationId: "elic_other" }]);
      renderPaused([POPUP]);
      const band = within(screen.getByTestId("ae-paused-band"));
      expect(band.getByText(POPUP.text)).toBeTruthy();
      expect(band.getByRole("button", { name: /Jump to it/ })).toBeTruthy();
    });
  });

  it("shows the band alone for a pop-up with no cards, and keeps it when the last card goes", () => {
    const qc = new QueryClient();
    const view = render(
      <QueryClientProvider client={qc}>
        <AeQuestionCards items={[item({})]} sessionId={SID} popups={[POPUP]} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("ae-q-card")).toBeTruthy();
    view.rerender(
      <QueryClientProvider client={qc}>
        <AeQuestionCards items={[]} sessionId={SID} popups={[POPUP]} />
      </QueryClientProvider>,
    );
    expect(screen.queryByTestId("ae-q-card")).toBeNull();
    const band = screen.getByTestId("ae-paused-band");
    expect(within(band).getByText(POPUP.text)).toBeTruthy();
    expect(within(band).getByRole("button", { name: /Jump to it/ })).toBeTruthy();
  });

  it("shows nothing with no pop-up and no cards", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AeQuestionCards items={[]} sessionId={SID} popups={[]} />
      </QueryClientProvider>,
    );
    expect(screen.queryByTestId("ae-questions")).toBeNull();
  });

  it("shows no band and the plain caption while nothing pauses the chat", () => {
    renderPaused([]);
    expect(screen.queryByTestId("ae-paused-band")).toBeNull();
    expect(screen.getByText("Waiting on you · 2")).toBeTruthy();
  });
});

describe("AeQuestionCards round 3", () => {
  it("puts Explain more as a small ? beside the kind on a phone and as words on a desktop", () => {
    renderCards([item({})]);
    const q = screen.getByTestId("ae-q-explain-q");
    expect(q).toHaveAccessibleName("Explain more");
    expect(q.className).toContain("md:hidden");
    expect(screen.getByTestId("ae-q-explain").className).toContain("max-md:hidden");
    // The words end the choice row; Jump sits beside the reply box.
    expect(screen.getByTestId("ae-q-explain").parentElement).toBe(
      screen.getAllByTestId("ae-q-choice")[0]!.parentElement,
    );
  });

  it("offers Undo on a card that replaced an older one, and Undo asks the server to restore it", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const now = Date.now() / 1000;
    client.setQueryData(AE_WAITING_QUERY_KEY, {
      items: [item({})],
      counts: {},
      total: 1,
      degraded: [],
      replaced: [
        {
          id: "card_old",
          kind: "decide",
          text: "Old budget question",
          session_id: SID,
          session_title: null,
          replaced_by: "card_budget",
          replaced_by_text: null,
          replaced_at: now - 60,
          undo_until: now + 540,
        },
      ],
    });
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        message: "The user restored your question Old [card card_old]",
      }),
    }));
    renderCards([item({})], SID, client);
    expect(screen.getByTestId("ae-q-replaced")).toHaveTextContent(
      "Replaced an older question · Undo",
    );
    fireEvent.click(screen.getByTestId("ae-q-replaced-undo"));
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledWith("/v1/ae/cards/card_old/restore", expect.anything());
    expect(texts()).toEqual(["The user restored your question Old [card card_old]"]);
    // Done once: a second press cannot send the restore line again, and the list is read again.
    expect(screen.getByTestId("ae-q-replaced-undo")).toBeDisabled();
    fireEvent.click(screen.getByTestId("ae-q-replaced-undo"));
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(client.getQueryState(AE_WAITING_QUERY_KEY)?.isInvalidated).toBe(true);
  });

  it("draws the recommended text tile with the tile's base classes", () => {
    renderCards(
      [
        item({
          choices: ["Ten a month", "Twenty a month"],
          choice_details: ["Covers half", "Covers all"],
          recommended: 0,
        }),
      ],
      SID,
    );
    const tile = screen.getAllByTestId("ae-q-choice")[0];
    expect(tile.className).toContain("rounded-lg");
    expect(tile.className).toContain("bg-primary");
  });

  describe("files pasted into the reply", () => {
    it("shows a pasted picture as a chip and sends it with the typed line, never to the answer route", async () => {
      renderCards([item({})]);
      const reply = screen.getByTestId("ae-q-reply");
      const shot = png();
      expect(paste(reply, { files: [shot] })).toBe(false);
      expect(chips().map((chip) => chip.getAttribute("aria-label"))).toEqual(["Remove shot.png"]);
      fireEvent.change(reply, { target: { value: "Keep $5, see the chart" } });
      fireEvent.keyDown(reply, { key: "Enter" });
      await act(async () => {});
      expect(posts()).toEqual([]);
      expect(queue()).toHaveLength(1);
      expect(queue()[0]).toMatchObject({
        conversationId: SID,
        text: LINE("Keep $5, see the chart"),
        files: [shot],
        // Posted once the line and its files send, which settles a card of any kind.
        aeAction: {
          kind: "answer",
          itemId: "card_budget",
          sessionId: SID,
          answer: "Keep $5, see the chart",
        },
      });
      expect(chips()).toEqual([]);
      expect(screen.getByTestId("ae-q-note").textContent).toBe("Answered, in your queue (1st)");
    });

    it("sends files with no words as the attached-files answer", async () => {
      renderCards([item({})]);
      const reply = screen.getByTestId("ae-q-reply");
      const shot = png();
      paste(reply, { files: [shot] });
      fireEvent.keyDown(reply, { key: "Enter" });
      await act(async () => {});
      expect(posts()).toEqual([]);
      expect(texts()).toEqual([LINE("see the attached file(s)")]);
      expect(queue()[0].files).toEqual([shot]);
    });

    it("queues a task card's files answer with the answer to post, not a bare line", async () => {
      renderCards([TASK]);
      const notes = new File(["a,b"], "notes.csv", { type: "text/csv" });
      paste(screen.getByTestId("ae-q-reply"), { files: [notes] });
      fireEvent.click(screen.getByTestId("ae-q-choice"));
      await act(async () => {});
      expect(posts()).toEqual([]);
      expect(queue()).toHaveLength(1);
      expect(queue()[0].aeAction).toEqual({
        kind: "answer",
        itemId: "card_owners",
        sessionId: SID,
        answer: "Done",
      });
      expect(queue()[0].files).toEqual([notes]);
    });

    it("shows a files answer whose last line is quoted as queued", async () => {
      renderCards([item({ id: "card_run", kind: "run", choices: [], more: "Run the export" })]);
      const box = screen.getByTestId("ae-q-reply");
      paste(box, { files: [png("log.png")] });
      fireEvent.change(box, { target: { value: "Results:\n> export failed" } });
      fireEvent.click(screen.getByTestId("ae-q-send"));
      await act(async () => {});
      expect(texts()).toEqual([
        LINE("Results:\n> export failed", "card_run").replace(" [card", "\n[card"),
      ]);
      expect(screen.getByTestId("ae-q-note").textContent).toBe("Answered, in your queue (1st)");
    });

    it("attaches the files of a mixed paste and leaves its text to the box", () => {
      renderCards([item({})]);
      expect(paste(screen.getByTestId("ae-q-reply"), { files: [png()], text: "the chart" })).toBe(
        true,
      );
      expect(chips()).toHaveLength(1);
    });

    it("keeps the files when the answer cannot be queued", async () => {
      const real = useChatStore.getState().enqueueFor;
      useChatStore.setState({
        enqueueFor: () => {
          throw new Error("The queue is full.");
        },
      });
      try {
        renderCards([item({})]);
        const reply = screen.getByTestId("ae-q-reply");
        paste(reply, { files: [png()] });
        fireEvent.keyDown(reply, { key: "Enter" });
        await act(async () => {});
        expect(queue()).toEqual([]);
        expect(chips()).toHaveLength(1);
      } finally {
        useChatStore.setState({ enqueueFor: real });
      }
    });

    it("shows a failed send as not sent, keeps its files, and reopens when the line is deleted", async () => {
      renderCards([item({})]);
      const reply = screen.getByTestId("ae-q-reply");
      const shot = png();
      paste(reply, { files: [shot] });
      fireEvent.keyDown(reply, { key: "Enter" });
      await act(async () => {});
      // The upload failed: the store puts the line back for Retry, files and marker kept.
      act(() =>
        useChatStore.setState((st) => ({
          queuedMessages: st.queuedMessages.map((m) => ({ ...m, requiresRetry: true })),
        })),
      );
      const note = screen.getByTestId("ae-q-note");
      expect(note.textContent).toBe("Not sent, in your queue (Retry)");
      expect(note.className).toContain("text-amber-700");
      expect(queue()[0].files).toEqual([shot]);
      expect((screen.getAllByTestId("ae-q-choice")[0] as HTMLButtonElement).disabled).toBe(true);

      act(() => useChatStore.setState({ queuedMessages: [] }));
      expect(screen.queryByTestId("ae-q-note")).toBeNull();
      const again = screen.getByTestId("ae-q-reply");
      fireEvent.change(again, { target: { value: "Keep $5" } });
      fireEvent.keyDown(again, { key: "Enter" });
      await act(async () => {});
      expect(posts()).toEqual([answerPost("Keep $5")]);
    });

    it("leaves a text paste to the box", () => {
      renderCards([item({})]);
      expect(paste(screen.getByTestId("ae-q-reply"), { text: "plain words" })).toBe(true);
      expect(chips()).toEqual([]);
    });

    it("names a file too large to attach and keeps it off the card", () => {
      renderCards([item({})]);
      const big = new File(["x"], "huge.txt", { type: "text/plain" });
      Object.defineProperty(big, "size", { value: 10 * 1024 * 1024 * 1024 });
      paste(screen.getByTestId("ae-q-reply"), { files: [big] });
      expect(screen.getByTestId("ae-q-attach-error").textContent).toContain(
        '"huge.txt" is too large',
      );
      expect(chips()).toEqual([]);
    });

    it("keeps a card's files while another card is open", () => {
      renderCards([item({}), OWNERS]);
      paste(screen.getByTestId("ae-q-reply"), { files: [png()] });
      fireEvent.click(screen.getByTestId("ae-q-answer"));
      expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_owners");
      expect(chips()).toEqual([]);
      fireEvent.click(screen.getByTestId("ae-q-answer"));
      expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_budget");
      expect(chips()).toHaveLength(1);
    });

    it("holds a card answered elsewhere under pasted files alone until Dismiss", () => {
      const view = renderCards([item({}), TASK]);
      paste(screen.getByTestId("ae-q-reply"), { files: [png()] });
      view.rerender([TASK]);
      expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_budget");
      expect(screen.getByTestId("ae-q-note").textContent).toBe("Answered elsewhere");
      fireEvent.click(screen.getByTestId("ae-q-dismiss"));
      expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card_owners");
      expect(chips()).toEqual([]);
    });

    it("sends a choice tile and the pasted files together", async () => {
      renderCards([item({})]);
      const shot = png();
      paste(screen.getByTestId("ae-q-reply"), { files: [shot] });
      fireEvent.click(screen.getAllByTestId("ae-q-choice")[1]);
      await act(async () => {});
      expect(posts()).toEqual([]);
      expect(texts()).toEqual([LINE("$20 a month")]);
      expect(queue()[0].files).toEqual([shot]);
    });

    it("takes a paste in a run card's box, and Send goes with files alone", async () => {
      renderCards([item({ id: "card_run", kind: "run", choices: [], more: "Open the report" })]);
      const send = screen.getByTestId("ae-q-send");
      expect((send as HTMLButtonElement).disabled).toBe(true);
      const results = png("results.png");
      paste(screen.getByTestId("ae-q-reply"), { files: [results] });
      expect((send as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(send);
      await act(async () => {});
      expect(posts()).toEqual([]);
      expect(queue()[0]).toMatchObject({
        text: LINE("see the attached file(s)", "card_run"),
        files: [results],
      });
    });
  });
});
