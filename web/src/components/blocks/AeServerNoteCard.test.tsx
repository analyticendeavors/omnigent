// Which assistant message is drawn as a server note card. The messages go the live way: a raw
// `response.output_item.done` event through the parser, the block stream and the bubble builder
// into the real `BlockRenderer`, so the persisted item id must survive all of it.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AE_MASTER_CHAT_QUERY_KEY } from "@/lib/aeMasterChat";
import { deployCard, noteCard, NOTE_LEAD, helperOnlyRow } from "@/lib/aeServerNoteFixture";
import { BlockStream } from "@/lib/blockStream";
import type * as Identity from "@/lib/identity";
import { buildBubbles } from "@/lib/renderItems";
import { parseEvent } from "@/lib/sse";
import { FileViewerContext } from "@/shell/FileViewerContext";
import { aeServerNoteOf } from "@/lib/aeServerNote";
import { AeServerNoteCard } from "./AeServerNoteCard";
import { BlockRenderer } from "./BlockRenderer";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof Identity>()),
  authenticatedFetch: fetchMock,
}));

const MASTER = "c".repeat(32);
const OTHER_CHAT = "d".repeat(32);
const TEXT = "**Server note · 09:00**\n\n`Build` lost its runner at 08:41 and is still stopped.";

const FILE_VIEWER_NOOP = {
  openFile: () => {},
  openGithubTab: () => {},
  isChangedPath: () => false,
  conversationId: undefined,
  workspaceRoot: null,
  workspaceHome: null,
};
// With a conversation id, inline code in the markdown asks whether its path exists.
const FILE_VIEWER_MASTER = { ...FILE_VIEWER_NOOP, conversationId: MASTER };

let listed: { session_id: string; notes: unknown[] };
let status: number;
let asked: number;

beforeEach(() => {
  vi.useFakeTimers();
  listed = { session_id: MASTER, notes: [{ item: "msg_note", card: noteCard() }] };
  status = 200;
  asked = 0;
  fetchMock.mockImplementation(async (url: string) => {
    if (url !== "/v1/ae/master-chat/notes")
      return { ok: false, status: 404, json: async () => ({}) };
    asked += 1;
    const body = listed;
    return { ok: status < 300, status, json: async () => body };
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  fetchMock.mockReset();
});

/** The render items a live assistant message with this id and text becomes. */
function liveItems(itemId: string, text: string) {
  const event = parseEvent("response.output_item.done", {
    item: {
      type: "message",
      id: itemId,
      response_id: `resp_${itemId}`,
      role: "assistant",
      model: "orchestrator",
      content: [{ type: "output_text", text }],
    },
  })!;
  const bubble = buildBubbles(new BlockStream().reduceSync([event]), null)[0]!;
  if (bubble.kind !== "assistant") throw new Error(`not an assistant bubble: ${bubble.kind}`);
  return bubble.items;
}

async function draw({
  itemId = "msg_note",
  text = TEXT,
  chat = MASTER,
  master = MASTER as string | null,
} = {}) {
  const client = new QueryClient();
  client.setQueryData(AE_MASTER_CHAT_QUERY_KEY, { sessionId: master, waiting: 0, unseen: false });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/c/${chat}`]}>
        <FileViewerContext.Provider value={FILE_VIEWER_NOOP}>
          <BlockRenderer items={liveItems(itemId, text)} sessionStatus="idle" />
        </FileViewerContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await wait(0);
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const card = () => screen.queryByTestId("ae-server-note");
const asText = () => screen.getByTestId("assistant-text-section").textContent ?? "";

describe("a server note in the master chat", () => {
  it("draws a listed live message as a card with a link to the lead and no button", async () => {
    await draw();
    expect(card()).not.toBeNull();
    const link = screen.getByRole("link", { name: "Build" });
    expect(link.getAttribute("href")).toBe(`/c/${NOTE_LEAD}`);
    expect(card()!.querySelector("button")).toBeNull();
    expect(card()!.textContent).toContain("Stopped at 08:41.");
    expect(card()!.textContent).toContain("Helper Tests hit a rate limit at Nov 29 23:55.");
    expect(card()!.textContent).toContain("More of its helpers stopped: 1.");
    expect(asked).toBe(1);
  });

  it("draws a helper-only family and a deploy note", async () => {
    listed.notes = [{ item: "msg_note", card: noteCard({ rows: [helperOnlyRow()], night: true }) }];
    await draw();
    expect(card()!.textContent).toContain("Stopped since midnight.");
    expect(card()!.textContent).toContain("The lead is idle.");
    cleanup();
    listed = { session_id: MASTER, notes: [{ item: "msg_note", card: deployCard() }] };
    await draw();
    expect(card()!.textContent).toContain("restarts the box at about 09:10");
    expect(card()!.textContent).toContain("Lead and 2 helpers.");
  });

  it("draws an agent message with the identical text and header as text", async () => {
    await draw({ itemId: "msg_copied_by_a_session" });
    await wait(30_000);
    expect(card()).toBeNull();
    expect(asText()).toContain("Server note · 09:00");
  });

  it("stays text in another chat, and asks nothing", async () => {
    await draw({ chat: OTHER_CHAT });
    expect(card()).toBeNull();
    expect(asText()).toContain("Server note");
    expect(asked).toBe(0);
  });

  it("stays text when the answer is for another chat", async () => {
    listed.session_id = OTHER_CHAT;
    await draw();
    await wait(30_000);
    expect(card()).toBeNull();
  });

  it("stays text with no master chat, and for a message without the hint", async () => {
    await draw({ master: null });
    expect(card()).toBeNull();
    cleanup();
    await draw({ text: "Plain words about a Server note · here." });
    expect(card()).toBeNull();
    expect(asked).toBe(0);
  });

  it.each([
    ["the card fails the parser", 200, noteCard({ v: 2 })],
    ["the fetch fails", 500, noteCard()],
  ])("stays text when %s", async (_name, code, value) => {
    status = code;
    listed.notes = [{ item: "msg_note", card: value }];
    await draw();
    await wait(30_000);
    expect(card()).toBeNull();
    expect(asText()).toContain("still stopped");
  });

  it("asks again after 3 s and 10 s for a note not yet recorded, then stops", async () => {
    listed.notes = [];
    await draw();
    expect(asked).toBe(1);
    await wait(3_000);
    expect(asked).toBe(2);
    await wait(7_000);
    expect(asked).toBe(3);
    await wait(60_000);
    expect(asked).toBe(3);
    expect(card()).toBeNull();
  });

  it("turns into the card once a later answer lists it", async () => {
    listed = { session_id: MASTER, notes: [] };
    await draw();
    expect(card()).toBeNull();
    listed = { session_id: MASTER, notes: [{ item: "msg_note", card: noteCard() }] };
    await wait(3_100); // the query tells its readers on a timer of its own
    expect(card()).not.toBeNull();
    await wait(60_000);
    expect(asked).toBe(2);
  });

  // The app's order: the message is on screen before the sidebar's answer names the master
  // chat, so one render learns the id and creates the queries below it.
  it("warns about no update during a render when the master chat id arrives late", async () => {
    const errors = vi.spyOn(console, "error");
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/c/${MASTER}`]}>
          <FileViewerContext.Provider value={FILE_VIEWER_MASTER}>
            <BlockRenderer items={liveItems("msg_note", TEXT)} sessionStatus="idle" />
          </FileViewerContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await wait(0);
    await act(async () => {
      client.setQueryData(AE_MASTER_CHAT_QUERY_KEY, { sessionId: MASTER, waiting: 0 });
      await vi.advanceTimersByTimeAsync(100);
    });
    await wait(100); // React renders as the first step closes; the note's answer lands here
    expect(card()).not.toBeNull();
    const warned = errors.mock.calls
      .map((call) => call.map(String).join(" "))
      .filter((line) => line.includes("while rendering a different component"));
    errors.mockRestore();
    expect(warned).toEqual([]);
  });
});

describe("a watcher note card", () => {
  it("draws each need with the Admin Center link and no markup from the data", () => {
    const note = aeServerNoteOf(
      noteCard({ topic: "unit", night: true, rows: [{ topic: "unit", detail: "<b>x</b>" }] }),
    )!;
    render(
      <MemoryRouter>
        <AeServerNoteCard note={note} />
      </MemoryRouter>,
    );
    expect(screen.getByText("A unit failed")).toBeDefined();
    expect(screen.getByText("<b>x</b>")).toBeDefined();
    expect(screen.getByText("Found since midnight.")).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Open the Admin Center" }).getAttribute("href"),
    ).toContain("/fabric");
  });
});
