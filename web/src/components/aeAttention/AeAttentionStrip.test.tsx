import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));
const navigateMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/routing", () => ({ useNavigate: () => navigateMock }));

import { aeOpenWaitingItem } from "@/lib/aeWaitingCards";
import { AeAttentionStrip } from "./AeAttentionStrip";

const SID = "e3b3aaaa";
const item = (over: Record<string, unknown>) => ({
  id: "card_1",
  kind: "decide",
  text: "Ship the same beak fix on Happy, Penny and Riff, or redo some?",
  choices: ["Ship all"],
  pictures: [],
  session_id: SID,
  session_title: "Drizzle List",
  asked_at: 1_796_842_843.6,
  url: `/c/${SID}?message=resp_1`,
  ...over,
});

const SAMPLE = [
  item({ id: "card_late", text: "Pick on the design vote", asked_at: 1_796_843_000 }),
  item({}),
  item({
    id: `step:${SID}:tvote`,
    kind: "task",
    text: "Mark ideas 7 to 17 in the prototype",
    choices: [],
    session_title: "Finish Meet Page Widget Features",
    url: `/c/${SID}`,
  }),
  item({
    id: "merge:analyticendeavors/omnigent-ae#627",
    kind: "merge",
    text: "Rocky TTS socket moves to shared leaves",
    choices: [],
    session_id: null,
    session_title: null,
    url: "https://github.com/analyticendeavors/omnigent-ae/pull/627",
  }),
];

let list: { items: object[]; degraded: string[] };
let answerStatus = 200;
let answerMessage = "that question was already answered or closed";
// A gate the answer route waits on, for an answer still in flight.
let answerGate: Promise<void> | null = null;
const answers: { url: string; body: string }[] = [];

function respond(body: unknown, status = 200) {
  return { ok: status < 300, status, json: async () => body } as Response;
}

beforeEach(() => {
  list = { items: SAMPLE, degraded: [] };
  answerStatus = 200;
  answerMessage = "that question was already answered or closed";
  answerGate = null;
  answers.length = 0;
  navigateMock.mockReset();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/v1/ae/cards/waiting") {
      return respond({ ...list, counts: {}, total: list.items.length });
    }
    if (url.endsWith("/answer")) {
      answers.push({ url, body: String(init?.body) });
      if (answerGate) await answerGate;
      return respond(
        answerStatus === 200 ? { ok: true } : { error: { message: answerMessage } },
        answerStatus,
      );
    }
    return respond({}, 404);
  });
});
afterEach(cleanup);

let client: QueryClient;
function renderStrip() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AeAttentionStrip />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const waitingReads = () => fetchMock.mock.calls.filter(([url]) => url === "/v1/ae/cards/waiting");

async function openPanel() {
  fireEvent.click(await screen.findByTestId("ae-wait-toggle"));
  return screen.findByRole("region", { name: "Waiting on you" });
}

describe("AeAttentionStrip", () => {
  it("is hidden when nothing waits", async () => {
    list = { items: [], degraded: [] };
    renderStrip();
    await waitFor(() => expect(waitingReads()).toHaveLength(1));
    expect(screen.queryByTestId("ae-wait")).toBeNull();
  });

  it("says the count and the first names, then +K, closed", async () => {
    renderStrip();
    const strip = await screen.findByTestId("ae-wait-strip");
    expect(strip).toHaveTextContent("4 wait on you");
    // The oldest question first, then the newer one, then the step; one more is "+1". Each
    // name is cut by CSS alone, so a cut name never shows two ellipses.
    const names = screen.getByTestId("ae-wait-names");
    expect(names).toHaveTextContent(
      "Ship the same beak fix on Happy, Penny and Riff, or redo some? · Pick on the design vote · Mark ideas 7 to 17 in the prototype · +1",
    );
    expect(names.textContent).not.toContain("…");
    const parts = within(names).getAllByTestId("ae-wait-name");
    expect(parts).toHaveLength(3);
    for (const part of parts) expect(part).toHaveClass("truncate");
    const toggle = screen.getByTestId("ae-wait-toggle");
    expect(toggle).toHaveTextContent("Open");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("type", "button");
    expect(screen.queryByRole("region", { name: "Waiting on you" })).toBeNull();
  });

  it("opens the oldest question in full, the rest as rows, and closes again", async () => {
    renderStrip();
    const panel = await openPanel();
    const toggle = screen.getByTestId("ae-wait-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveTextContent("Close");
    expect(toggle.getAttribute("aria-controls")).toBe(panel.id);
    const card = within(panel).getByTestId("ae-wait-card");
    expect(card).toHaveAttribute("data-item", "card_1");
    expect(within(card).getByText("DECIDE")).toBeInTheDocument();
    expect(within(card).getByText("Drizzle List")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Ship all" })).toBeInTheDocument();
    expect(within(card).getByPlaceholderText("Or say what to redo…")).toBeInTheDocument();
    expect(within(panel).getByText("Also waiting")).toBeInTheDocument();
    const rows = within(panel).getAllByTestId("ae-wait-row");
    expect(rows.map((row) => row.dataset.item)).toEqual([
      "card_late",
      `step:${SID}:tvote`,
      "merge:analyticendeavors/omnigent-ae#627",
    ]);
    expect(rows[0]).toHaveTextContent("Answer");
    expect(rows[1]).toHaveTextContent("TASK");
    expect(rows[1]).toHaveTextContent("Open");
    expect(rows[2]).toHaveTextContent("PR 627: Rocky TTS socket moves to shared leaves");
    expect(rows[2]).toHaveTextContent("omnigent-ae · green");
    expect(within(rows[2]!).getByRole("button", { name: "Merge" })).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByRole("region", { name: "Waiting on you" })).toBeNull();
  });

  it("opens another question in full from its row's Answer", async () => {
    renderStrip();
    const panel = await openPanel();
    const [late] = within(panel).getAllByTestId("ae-wait-row");
    fireEvent.click(within(late!).getByRole("button", { name: "Answer" }));
    expect(within(panel).getByTestId("ae-wait-card")).toHaveAttribute("data-item", "card_late");
    // The question it replaced is a row now.
    expect(
      within(panel)
        .getAllByTestId("ae-wait-row")
        .map((row) => row.dataset.item),
    ).toContain("card_1");
  });

  it("posts a choice once and refetches the list", async () => {
    renderStrip();
    const panel = await openPanel();
    const before = waitingReads().length;
    const ship = within(panel).getByRole("button", { name: "Ship all" });
    fireEvent.click(ship);
    fireEvent.click(ship);
    await waitFor(() => expect(waitingReads().length).toBeGreaterThan(before));
    expect(answers).toEqual([
      { url: "/v1/ae/cards/card_1/answer", body: JSON.stringify({ answer: "Ship all" }) },
    ]);
  });

  it("posts the reply box on Enter without submitting the form around it", async () => {
    const submit = vi.fn((event: Event) => event.preventDefault());
    const formClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={formClient}>
        <MemoryRouter>
          <form onSubmit={(e) => submit(e.nativeEvent)}>
            <AeAttentionStrip />
          </form>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const panel = await openPanel();
    const reply = within(panel).getByTestId("ae-wait-reply");
    fireEvent.change(reply, { target: { value: "Redo Riff" } });
    fireEvent.keyDown(reply, { key: "Enter" });
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0]!.body).toBe(JSON.stringify({ answer: "Redo Riff" }));
    expect(submit).not.toHaveBeenCalled();
  });

  it('says "Already answered" on a 409 and refetches', async () => {
    answerStatus = 409;
    renderStrip();
    const panel = await openPanel();
    const before = waitingReads().length;
    fireEvent.click(within(panel).getByRole("button", { name: "Ship all" }));
    expect(await within(panel).findByText("Already answered")).toBeInTheDocument();
    await waitFor(() => expect(waitingReads().length).toBeGreaterThan(before));
  });

  it("jumps to the asking message through the item's url", async () => {
    renderStrip();
    const panel = await openPanel();
    fireEvent.click(within(within(panel).getByTestId("ae-wait-card")).getByText("Jump ›"));
    expect(navigateMock).toHaveBeenCalledWith(`/c/${SID}?message=resp_1`);
    expect(screen.queryByRole("region", { name: "Waiting on you" })).toBeNull();
  });

  it("opens a step's chat from its row", async () => {
    renderStrip();
    const panel = await openPanel();
    const step = within(panel)
      .getAllByTestId("ae-wait-row")
      .find((row) => row.dataset.item?.startsWith("step:"))!;
    fireEvent.click(within(step).getByRole("button", { name: "Open" }));
    expect(navigateMock).toHaveBeenCalledWith(`/c/${SID}`);
  });

  it("says once at the foot when a source could not be read", async () => {
    list = { items: SAMPLE, degraded: ["merges"] };
    renderStrip();
    const panel = await openPanel();
    expect(within(panel).getByTestId("ae-wait-degraded")).toHaveTextContent(
      "Some items could not be read",
    );
  });

  it("counts every hidden name in the +K for each width step of the closed strip", async () => {
    renderStrip();
    const names = await screen.findByTestId("ae-wait-names");
    const parts = within(names).getAllByTestId("ae-wait-name");
    expect(parts).toHaveLength(3);
    // The third name gives way first, then the second; the first always shows.
    expect(parts[0]!.className).not.toMatch(/@max-/);
    expect(parts[1]).toHaveClass("@max-[120px]:hidden");
    expect(parts[2]).toHaveClass("@max-[168px]:hidden");
    // At each step, the names it shows plus its "+K" make the total of 4.
    for (const shown of [3, 2, 1]) {
      const more = within(names).getByTestId(`ae-wait-more-${shown}`);
      expect(shown + Number(more.textContent?.split("+")[1])).toBe(4);
    }
    expect(within(names).getByTestId("ae-wait-more-3")).toHaveClass("@max-[168px]:hidden");
    expect(within(names).getByTestId("ae-wait-more-2")).toHaveClass("hidden", "@max-[168px]:inline");
    expect(within(names).getByTestId("ae-wait-more-1")).toHaveClass("hidden", "@max-[120px]:inline");
  });

  it("opens the card a timeline row names", async () => {
    renderStrip();
    await screen.findByTestId("ae-wait-strip");
    act(() => aeOpenWaitingItem("card_late"));
    const panel = await screen.findByRole("region", { name: "Waiting on you" });
    expect(within(panel).getByTestId("ae-wait-card")).toHaveAttribute("data-item", "card_late");
  });

  it("closes on Escape and hands focus back to the toggle", async () => {
    renderStrip();
    const panel = await openPanel();
    const reply = within(panel).getByTestId("ae-wait-reply");
    reply.focus();
    fireEvent.keyDown(reply, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Waiting on you" })).toBeNull();
    expect(screen.getByTestId("ae-wait-toggle")).toHaveFocus();
  });

  // Review round 1 (2026-12-09).
  async function refetchWith(items: object[]) {
    list = { items, degraded: [] };
    await act(() => client.invalidateQueries({ queryKey: ["ae", "cards-waiting"] }));
  }

  it("keeps the open card and its typed reply when a poll brings a higher-ranked card", async () => {
    renderStrip();
    const panel = await openPanel();
    fireEvent.change(within(panel).getByTestId("ae-wait-reply"), {
      target: { value: "Redo Riff" },
    });
    await refetchWith([
      item({ id: "card_older", text: "An older question", asked_at: 1 }),
      ...SAMPLE,
    ]);
    await waitFor(() => expect(within(panel).getAllByTestId("ae-wait-row")).toHaveLength(4));
    const card = within(panel).getByTestId("ae-wait-card");
    expect(card).toHaveAttribute("data-item", "card_1");
    expect(within(card).getByTestId("ae-wait-reply")).toHaveValue("Redo Riff");
  });

  it("keeps a card answered elsewhere read-only under a typed reply", async () => {
    renderStrip();
    const panel = await openPanel();
    fireEvent.change(within(panel).getByTestId("ae-wait-reply"), {
      target: { value: "Redo Riff" },
    });
    await refetchWith(SAMPLE.filter((i) => i.id !== "card_1"));
    await waitFor(() => expect(within(panel).getByText("Answered elsewhere")).toBeInTheDocument());
    const card = within(panel).getByTestId("ae-wait-card");
    expect(card).toHaveAttribute("data-item", "card_1");
    expect(within(card).getByTestId("ae-wait-reply")).toHaveValue("Redo Riff");
    expect(within(card).getByTestId("ae-wait-reply")).toHaveAttribute("readonly");
    expect(within(card).getByRole("button", { name: "Ship all" })).toBeDisabled();
  });

  it("moves to the next card when the open one is answered elsewhere with nothing typed", async () => {
    renderStrip();
    const panel = await openPanel();
    await refetchWith(SAMPLE.filter((i) => i.id !== "card_1"));
    await waitFor(() =>
      expect(within(panel).getByTestId("ae-wait-card")).toHaveAttribute("data-item", "card_late"),
    );
  });

  it("shows the server's words, keeps the reply, and refetches when a parked chat refuses", async () => {
    answerStatus = 409;
    answerMessage =
      "Drizzle List is parked, so it takes no new messages from you; nothing was posted. Tell the user, who can reopen it from its own page.";
    renderStrip();
    const panel = await openPanel();
    const reply = within(panel).getByTestId("ae-wait-reply");
    fireEvent.change(reply, { target: { value: "Redo Riff" } });
    // The server leaves a parked chat's cards out of the list, so the refetch drops it.
    list = { items: SAMPLE.filter((one) => one.id !== "card_1"), degraded: [] };
    const before = waitingReads().length;
    fireEvent.keyDown(reply, { key: "Enter" });
    await waitFor(() => expect(waitingReads().length).toBeGreaterThan(before));
    await act(async () => {});
    expect(
      within(panel).getByText(
        "Drizzle List is parked, so it takes no new messages from you; nothing was posted.",
      ),
    ).toBeInTheDocument();
    expect(within(panel).queryByText("Already answered")).toBeNull();
    expect(within(panel).queryByText("Answered elsewhere")).toBeNull();
    expect(within(panel).getByTestId("ae-wait-reply")).toHaveValue("Redo Riff");
  });

  it("keeps the card and the server's words after a tapped choice on a parked chat", async () => {
    answerStatus = 409;
    answerMessage = "Drizzle List is archived, so it takes no new messages from you; nothing was posted.";
    renderStrip();
    const panel = await openPanel();
    list = { items: SAMPLE.filter((one) => one.id !== "card_1"), degraded: [] };
    const before = waitingReads().length;
    fireEvent.click(within(panel).getByRole("button", { name: "Ship all" }));
    await waitFor(() => expect(waitingReads().length).toBeGreaterThan(before));
    await act(async () => {});
    expect(within(panel).getByTestId("ae-wait-card")).toHaveAttribute("data-item", "card_1");
    expect(
      within(panel).getByText(
        "Drizzle List is archived, so it takes no new messages from you; nothing was posted.",
      ),
    ).toBeInTheDocument();
  });

  it("does not keep a card after a server error once it is answered elsewhere", async () => {
    answerStatus = 500;
    answerMessage = "boom";
    renderStrip();
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "Ship all" }));
    expect(await within(panel).findByText("boom")).toBeInTheDocument();
    await refetchWith(SAMPLE.filter((one) => one.id !== "card_1"));
    await waitFor(() =>
      expect(within(panel).getByTestId("ae-wait-card")).toHaveAttribute("data-item", "card_late"),
    );
  });

  it("forgets a refused card once the panel closes, so a timeline row opens fresh", async () => {
    answerStatus = 409;
    answerMessage = "Drizzle List is parked, so it takes no new messages from you; nothing was posted.";
    renderStrip();
    const panel = await openPanel();
    list = { items: SAMPLE.filter((one) => one.id !== "card_1"), degraded: [] };
    const before = waitingReads().length;
    fireEvent.click(within(panel).getByRole("button", { name: "Ship all" }));
    await waitFor(() => expect(waitingReads().length).toBeGreaterThan(before));
    await act(async () => {});
    expect(within(panel).getByTestId("ae-wait-card")).toHaveAttribute("data-item", "card_1");
    fireEvent.keyDown(within(panel).getByTestId("ae-wait-reply"), { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Waiting on you" })).toBeNull();
    act(() => aeOpenWaitingItem(`step:${SID}:tvote`));
    const again = await screen.findByRole("region", { name: "Waiting on you" });
    expect(within(again).getByTestId("ae-wait-card")).toHaveAttribute("data-item", "card_late");
  });

  it("leaves the rescued reply selectable, not disabled, once its card is gone", async () => {
    renderStrip();
    const panel = await openPanel();
    fireEvent.change(within(panel).getByTestId("ae-wait-reply"), { target: { value: "Redo Riff" } });
    await refetchWith(SAMPLE.filter((one) => one.id !== "card_1"));
    expect(await within(panel).findByText("Answered elsewhere")).toBeInTheDocument();
    const reply = within(panel).getByTestId("ae-wait-reply");
    expect(reply).not.toBeDisabled();
    expect(reply).toHaveAttribute("readonly");
  });

  it("lets a long choice wrap inside the card on a phone", async () => {
    list = {
      items: [item({ choices: ["x".repeat(40), "y".repeat(40), "z".repeat(40), "w".repeat(40)] })],
      degraded: [],
    };
    renderStrip();
    const panel = await openPanel();
    for (const choice of within(panel).getAllByTestId("ae-wait-choice")) {
      expect(choice).toHaveClass("max-w-full", "whitespace-normal", "h-auto", "min-h-[26px]");
      expect(choice).not.toHaveClass("whitespace-nowrap");
    }
  });

  it("posts one answer per card while one is in flight, across close, reopen and row switches", async () => {
    let release!: () => void;
    answerGate = new Promise((resolve) => {
      release = resolve;
    });
    renderStrip();
    let panel = await openPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "Ship all" }));
    await waitFor(() => expect(answers).toHaveLength(1));
    // Close and reopen: a fresh card mount must not post again.
    fireEvent.click(screen.getByTestId("ae-wait-toggle"));
    panel = await openPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "Ship all" }));
    // Switch to another card and back.
    const late = within(panel)
      .getAllByTestId("ae-wait-row")
      .find((row) => row.dataset.item === "card_late")!;
    fireEvent.click(within(late).getByRole("button", { name: "Answer" }));
    const back = within(panel)
      .getAllByTestId("ae-wait-row")
      .find((row) => row.dataset.item === "card_1")!;
    fireEvent.click(within(back).getByRole("button", { name: "Answer" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Ship all" }));
    await act(async () => release());
    expect(answers).toHaveLength(1);
  });

  it("puts the panel after the toggle in tab order", async () => {
    renderStrip();
    const panel = await openPanel();
    const toggle = screen.getByTestId("ae-wait-toggle");
    expect(toggle.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("bounds the reply box at the server's answer limit", async () => {
    renderStrip();
    const panel = await openPanel();
    expect(within(panel).getByTestId("ae-wait-reply")).toHaveAttribute("maxLength", "2000");
  });
});
