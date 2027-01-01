// A note another chat sent without asking, in the real bubble (omnigent-ae, 2027-01-01).

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedFetch } from "@/lib/identity";
import { AE_PAIR_NOTES_TTL_MS, resetAePairNotes } from "@/lib/aePairNote";
import type { Bubble } from "@/lib/renderItems";
import { BubbleView } from "./chatBubbleParts";
import { ConversationScopeContext } from "./conversationScope";

vi.mock("@/lib/identity", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  authenticatedFetch: vi.fn(),
  getCurrentAuthorId: () => "owner@example.com",
}));
const fetchMock = vi.mocked(authenticatedFetch);

const OTHER = "0123456789abcdef0123456789abcdef";
const text = (words: string, id = OTHER) =>
  `Note from the chat "Release" (/c/${id}), not from the user:\n\n${words}`;
const note = (itemId: string, over: Partial<Extract<Bubble, { kind: "user" }>> = {}): Bubble => ({
  kind: "user",
  itemId,
  content: [{ type: "input_text", text: text("The move is merged.") }],
  ...over,
});
const view = (bubbles: Bubble[]) => (
  <MemoryRouter initialEntries={["/c/here?debug=1"]}>
    <ConversationScopeContext.Provider value="here">
      {bubbles.map((b) => (
        <BubbleView key={b.kind === "user" ? b.itemId : ""} bubble={b} />
      ))}
    </ConversationScopeContext.Provider>
  </MemoryRouter>
);

let others: string[];
let stopAnswer: () => Response;
const reads = () => fetchMock.mock.calls.filter(([url]) => String(url).includes("?session_id="));
const stops = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/stop"));
/** A promise and its resolver, for an answer that comes when the test says so. */
function held<T>() {
  let give!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    give = done;
  });
  return { promise, give };
}
const settle = () =>
  act(async () => {
    const tick = held<void>();
    setTimeout(tick.give, 0);
    await tick.promise;
  });
const stopButtons = () => screen.queryAllByRole("button", { name: /^stop notes/i });

beforeEach(() => {
  others = [OTHER];
  stopAnswer = () => {
    others = [];
    return Response.json({ stopped: true });
  };
  resetAePairNotes();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url) =>
    String(url).endsWith("/stop") ? stopAnswer() : Response.json({ others }),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the note's first line", () => {
  it("names and links the sending chat and hides the raw address", async () => {
    render(view([note("n1")]));
    const line = screen.getByTestId("ae-pair-note-header");
    expect(line).toHaveTextContent('Note from the chat "Release", not from the user:');
    expect(screen.getByRole("link", { name: "Release" })).toHaveAttribute(
      "href",
      `/c/${OTHER}?debug=1`,
    );
    expect(screen.getByTestId("message-bubble")).not.toHaveTextContent("(/c/");
    expect(screen.getByTestId("message-bubble")).toHaveTextContent("The move is merged.");
    await settle();
  });

  it("stays on a long note that is collapsed", async () => {
    const long = `${"a".repeat(12_000)}TAIL`;
    render(view([note("n1", { content: [{ type: "input_text", text: text(long) }] })]));
    expect(screen.getByTestId("ae-pair-note-header")).toBeVisible();
    expect(screen.getByTestId("message-bubble")).not.toHaveTextContent("TAIL");
    fireEvent.click(screen.getByRole("button", { name: "Show full prompt (12,004 chars)" }));
    expect(screen.getByTestId("message-bubble")).toHaveTextContent("TAIL");
    await settle();
  });

  it("is not drawn for the owner's own words or another person's message", async () => {
    render(
      view([
        note("n1", { content: [{ type: "input_text", text: "Please merge." }] }),
        note("n2", { createdBy: "someone@example.com" }),
      ]),
    );
    await settle();
    expect(screen.queryByTestId("ae-pair-note-header")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Sent without asking", () => {
  it("shows with Stop while the pair is on, whichever way the id is written", async () => {
    others = [`conv_${OTHER}`];
    render(view([note("n1")]));
    expect(await screen.findByText("Sent without asking")).toBeInTheDocument();
    expect(stopButtons()).toHaveLength(1);
    expect(stopButtons()[0]!.className).toContain("pointer-coarse:min-h-11");
  });

  it("does not show without an active pair, or when the server cannot say", async () => {
    others = ["ffff"];
    render(view([note("n1")]));
    await settle();
    expect(screen.queryByTestId("ae-pair-note-footer")).toBeNull();
    expect(screen.getByTestId("ae-pair-note-header")).toBeInTheDocument();
    cleanup();
    resetAePairNotes();
    fetchMock.mockResolvedValue(new Response("{}", { status: 404 }));
    render(view([note("n1")]));
    await settle();
    expect(screen.queryByTestId("ae-pair-note-footer")).toBeNull();
  });

  it("reads once for many notes, again for a new one, and not for an older one", async () => {
    const many = Array.from({ length: 20 }, (_, i) => note(`n${i}`, { createdAtS: 100 + i }));
    const page = render(view(many));
    await waitFor(() => expect(stopButtons()).toHaveLength(20));
    expect(reads()).toHaveLength(1);
    expect(reads()[0]![0]).toBe("/v1/ae/pair-notes?session_id=here");
    page.rerender(view([note("old", { createdAtS: 50 }), ...many]));
    await settle();
    expect(reads()).toHaveLength(1);
    page.rerender(view([...many, note("new", { createdAtS: 200 })]));
    await settle();
    expect(reads()).toHaveLength(2);
  });

  it("reads again when the chat is opened later", async () => {
    render(view([note("n1", { createdAtS: 100 })]));
    await settle();
    cleanup();
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + AE_PAIR_NOTES_TTL_MS + 1);
    others = [];
    render(view([note("n1", { createdAtS: 100 })]));
    await settle();
    expect(reads()).toHaveLength(2);
    expect(screen.queryByTestId("ae-pair-note-footer")).toBeNull();
  });
});

describe("coming back to the window", () => {
  const back = [
    ["focus", () => window.dispatchEvent(new Event("focus"))],
    ["visibility", () => document.dispatchEvent(new Event("visibilitychange"))],
  ] as const;

  it.each(back)("reads again on %s, at most once per gap", async (_, come) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    render(view([note("n1", { createdAtS: 1 }), note("n2", { createdAtS: 2 })]));
    await waitFor(() => expect(stopButtons()).toHaveLength(2));
    others = [];
    act(() => void come());
    await settle();
    expect(reads()).toHaveLength(1);
    clock.mockReturnValue(1_000_000 + AE_PAIR_NOTES_TTL_MS);
    act(() => void come());
    act(() => void come());
    await settle();
    expect(reads()).toHaveLength(2);
    expect(stopButtons()).toHaveLength(0);
  });

  it("keeps the last answer when the read fails", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    render(view([note("n1")]));
    await waitFor(() => expect(stopButtons()).toHaveLength(1));
    fetchMock.mockRejectedValue(new Error("offline"));
    clock.mockReturnValue(1_000_000 + AE_PAIR_NOTES_TTL_MS);
    act(() => void window.dispatchEvent(new Event("focus")));
    await settle();
    expect(reads()).toHaveLength(2);
    expect(stopButtons()).toHaveLength(1);
  });
});

describe("Stop", () => {
  it("is busy, then says so, takes the other footers away and keeps the keyboard's place", async () => {
    const waiting = held<Response>();
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith("/stop") ? waiting.promise : Response.json({ others }),
    );
    render(view([note("n1", { createdAtS: 1 }), note("n2", { createdAtS: 2 })]));
    await waitFor(() => expect(stopButtons()).toHaveLength(2));
    const button = stopButtons()[1]!;
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveTextContent("Stopping…");
    expect(button).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button);
    expect(stops()).toHaveLength(1);
    expect(JSON.parse(String(stops()[0]![1]!.body))).toEqual({ session_id: "here", other: OTHER });
    others = [];
    await act(async () => waiting.give(Response.json({ stopped: true })));
    await settle();
    expect(screen.getAllByTestId("ae-pair-note-footer")).toHaveLength(1);
    const said = screen.getByText("Stopped. Notes between these two ask again.");
    expect(said).toHaveFocus();
    expect(stopButtons()).toHaveLength(0);
    expect(reads()).toHaveLength(2);
  });

  it.each([
    ["a refusal", () => Response.json({ detail: "no" }, { status: 403 })],
    ["an answer that does not say stopped", () => Response.json({})],
  ])("says so and stays after %s", async (_, answer) => {
    stopAnswer = answer;
    render(view([note("n1")]));
    await waitFor(() => expect(stopButtons()).toHaveLength(1));
    fireEvent.click(stopButtons()[0]!);
    expect(
      await screen.findByText("Could not stop it. Notes still go without asking."),
    ).toHaveAttribute("role", "status");
    expect(stopButtons()[0]).toHaveTextContent("Stop");
    expect(stopButtons()[0]).not.toHaveAttribute("aria-disabled");
  });

  it("is not undone by a read from before the press", async () => {
    const late = held<Response>();
    const page = render(view([note("n1", { createdAtS: 1 })]));
    await waitFor(() => expect(stopButtons()).toHaveLength(1));
    fetchMock.mockImplementationOnce(() => late.promise);
    page.rerender(view([note("n1", { createdAtS: 1 }), note("n2", { createdAtS: 2 })]));
    await settle();
    fireEvent.click(stopButtons()[0]!);
    await screen.findByText("Stopped. Notes between these two ask again.");
    await act(async () => late.give(Response.json({ others: [OTHER] })));
    await settle();
    expect(stopButtons()).toHaveLength(0);
  });
});
