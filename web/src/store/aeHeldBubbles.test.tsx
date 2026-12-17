// A message the server saved for the session limit, shown as the person's own bubble, through the
// real store, the real poll and the real bubble (omnigent-ae, 2026-12-17).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AeHeldMessages } from "@/components/AeHeldMessages";
import {
  BubbleView,
  bubbleKey,
  buildPendingBubbles,
  mergePendingBubbles,
} from "@/components/chat/chatBubbleParts";
import { AE_HELD_NOTE } from "@/lib/aeHeldNote";
import { aeResetHeldMemory } from "@/lib/aeHeldMessages";
import { aeActionInFlight, aeResetActionsInFlight } from "@/lib/aeQueuedActions";
import { buildBubbles } from "@/lib/renderItems";
import { ForkDialogContextProvider } from "@/shell/ForkDialogContext";
import {
  bindConversationForTest,
  handleSessionEvent,
  initChatStore,
  useChatStore,
} from "./chatStore";
import { conversationRegistry } from "./conversationRegistry";

const toasts = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toast", () => ({ showToast: toasts, toast: { error: toasts } }));

const SID = "conv_held";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

interface Body {
  type: string;
  data: Record<string, unknown> & { stable_id?: string };
}
interface Line {
  id: string;
  stable_id: string;
  saved_at: number;
  unsure: boolean;
  event: Body;
}

/** The server: it saves every message while the limit asks, and hands out what it keeps. */
class Server {
  full = true;
  state: "held" | "releasing" | "returned" = "held";
  lines: Line[] = [];
  delivered: string[] = [];
  posts: Body[] = [];
  answer: ((body: Body) => Response | Promise<Response>) | null = null;
  /** What a read of the saved messages waits for. */
  reading: Promise<void> = Promise.resolve();

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), "http://box");
    if (url.pathname === `/v1/sessions/${SID}/events`) {
      const body = JSON.parse(String(init?.body)) as Body;
      this.posts.push(body);
      if (this.answer) return this.answer(body);
      if (!this.full) return json({ queued: true, item_id: body.data.stable_id }, 202);
      const line = this.save(body);
      return json({ queued: false, held: true, hold_id: "h1", line_id: line.id }, 202);
    }
    if (url.pathname === "/v1/ae/held") {
      const asked = url.searchParams.getAll("sent");
      const answer = {
        held: this.lines.length > 0 ? [this.hold()] : [],
        delivered: asked.filter((id) => this.delivered.includes(id)),
      };
      await this.reading;
      return json(answer);
    }
    if (url.pathname.endsWith("/take")) {
      return json({ hold: this.hold(), take_id: "t1", taken_before: false });
    }
    if (url.pathname.endsWith("/ack")) this.lines = [];
    return json({});
  };

  hold = () => ({ id: "h1", session_id: SID, state: this.state, note: null, lines: this.lines });

  save(event: Body): Line {
    const n = this.lines.length + 1;
    const stable_id = event.data.stable_id ?? String(n).repeat(32);
    const line = { id: `l${n}`, stable_id, saved_at: 1_000 + n, unsure: false, event };
    this.lines = [...this.lines, line];
    return line;
  }

  /** The first line reaches the chat; its receipt comes on the stream. */
  goesIn(): Line {
    const [line, ...rest] = this.lines;
    this.lines = rest;
    this.delivered.push(line!.stable_id);
    return line!;
  }
}

const message = (text: string, stable_id?: string, file?: string): Body => ({
  type: "message",
  data: {
    role: "user",
    content: [
      ...(file ? [{ type: "input_image", file_id: file, filename: "plan.png" }] : []),
      { type: "input_text", text },
    ],
    ...(stable_id ? { stable_id } : {}),
  },
});

let server: Server;
let box: string[];
let inserting: () => void;

function Page() {
  const blocks = useChatStore((s) => s.blocks);
  const pending = useChatStore((s) => s.pendingUserMessages);
  const status = useChatStore((s) => s.status);
  const flush = useChatStore((s) => s.maybeFlushQueuedHead);
  useEffect(() => flush(), [status, flush]);
  const bubbles = mergePendingBubbles(
    buildBubbles(blocks, null),
    buildPendingBubbles(pending, null),
  );
  return (
    <>
      <ol>
        {bubbles.map((bubble) => (
          <li key={bubbleKey(bubble)} data-key={bubbleKey(bubble)}>
            <BubbleView bubble={bubble} />
          </li>
        ))}
      </ol>
      <AeHeldMessages
        sessionId={SID}
        onInsert={(text) => {
          inserting();
          box.push(text);
        }}
      />
    </>
  );
}

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ForkDialogContextProvider value={{ open: () => {} } as never}>
        <Page />
      </ForkDialogContextProvider>
    </QueryClientProvider>,
  );
const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const rows = () => screen.queryAllByRole("listitem");
const notes = () => screen.queryAllByTestId("ae-held-note").map((n) => n.textContent);
const send = (text: string) => act(() => useChatStore.getState().send(text, "agent"));
const emit = (event: Parameters<typeof handleSessionEvent>[0]) =>
  act(() => handleSessionEvent(event, SID));
const status = (is: "idle" | "running") =>
  emit({ type: "session_status", conversationId: SID, status: is });

/** The receipt a chat gets: under the message's own id, or on a native chat naming the entry. */
const receipt = (line: Line, native: boolean) =>
  emit({
    type: "session_input_consumed",
    itemId: native ? "item_of_the_terminal" : line.stable_id,
    itemType: "message",
    isMeta: false,
    data: line.event.data,
    clearedPendingId: native ? "pending_unknown_here" : null,
    ...(native ? { clearedStableId: line.stable_id } : {}),
  });

/** A page that knows nothing yet: a reload, or another device. */
const fresh = (native = false) => {
  cleanup();
  conversationRegistry.clear();
  aeResetHeldMemory();
  bindConversationForTest(SID, {
    isNativeTerminalSession: native,
    boundAgentId: "agent",
    abortController: new AbortController(), // its stream is open
  });
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  initChatStore(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  useChatStore.setState({ queuedMessages: [] });
  server = new Server();
  box = [];
  inserting = () => {};
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  fresh();
});

afterEach(() => {
  cleanup();
  conversationRegistry.clear();
  aeResetActionsInFlight();
  toasts.mockReset();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a message the session limit asks about", () => {
  it("stays as one bubble with the line under it, and the page is ready for the next", async () => {
    open();
    let idleFirst = 0;
    // The server tells the chat it is idle before it answers the send.
    server.answer = (body) => {
      handleSessionEvent({ type: "session_status", conversationId: SID, status: "idle" }, SID);
      idleFirst = useChatStore.getState().pendingUserMessages.length;
      return json({ queued: false, held: true, hold_id: "h1", line_id: server.save(body).id }, 202);
    };
    await send("fix the header");
    expect(idleFirst).toBe(1); // no gap between the sent bubble and the saved one
    await wait();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.textContent).toContain("fix the header");
    expect(notes()).toEqual(["Saved. Goes in when you press Run as overflow."]);
    const state = useChatStore.getState();
    expect(state.status).toBe("idle");
    expect(state.failedSendDraft).toBeNull();
    expect(state.blocks).toEqual([]);
    expect(toasts).not.toHaveBeenCalled();
    expect(server.posts).toHaveLength(1);
  });

  it.each([false, true])("goes in as the same bubble (native chat: %s)", async (native) => {
    fresh(native);
    open();
    await send("fix the header");
    await wait();
    const key = rows()[0]!.dataset.key;
    server.state = "releasing";
    await wait(2_000);
    expect(notes()).toEqual([AE_HELD_NOTE.releasing]);
    receipt(server.goesIn(), native);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.dataset.key).toBe(key);
    expect(notes()).toEqual([]);
    await wait(60_000);
    expect(rows()).toHaveLength(1);
    expect(useChatStore.getState().pendingUserMessages).toEqual([]);
  });

  it("keeps one bubble when its receipt is late, early or never came", async () => {
    open();
    await send("late");
    await wait();
    const line = server.goesIn();
    await wait(2_000); // the poll hears of it first
    expect([rows().length, notes()]).toEqual([1, []]);
    receipt(line, false);
    expect(rows()).toHaveLength(1);

    await send("early");
    await wait();
    let read = () => {};
    server.reading = new Promise((resolve) => {
      read = resolve;
    });
    await wait(2_000); // this look still lists the line
    receipt(server.goesIn(), false);
    read();
    await wait(100);
    expect([rows().length, notes()]).toEqual([2, []]);

    await send("never");
    await wait();
    server.goesIn();
    await wait(2_000);
    expect([rows().length, notes()]).toEqual([3, []]);
    status("idle");
    expect(rows()).toHaveLength(2); // the transcript has it at the next read
  });

  it("gives the words back once, and the bubble leaves in that moment", async () => {
    open();
    await send("fix the header");
    await wait();
    const seen: number[] = [];
    inserting = () => seen.push(useChatStore.getState().pendingUserMessages.length);
    server.state = "returned";
    await wait(2_000);
    expect(box).toEqual(["fix the header"]);
    expect(seen).toEqual([1]);
    expect(rows()).toHaveLength(0);
    await wait(60_000);
    expect([box.length, rows().length]).toEqual([1, 0]);
  });

  it("shows on a reload and on another device, pictures too, and not twice", async () => {
    server.save(message("fix the header", "a".repeat(32), "file_1"));
    server.save(message("and the footer", "b".repeat(32)));
    open();
    await wait();
    expect(rows().map((row) => row.textContent)).toEqual([
      expect.stringContaining("fix the header"),
      expect.stringContaining("and the footer"),
    ]);
    expect(notes()).toEqual([AE_HELD_NOTE.held, AE_HELD_NOTE.held]);
    expect(useChatStore.getState().pendingUserMessages[0]!.content[0]).toMatchObject({
      type: "input_image",
      file_id: "file_1",
    });
    fresh();
    open();
    await wait(60_000);
    expect(rows()).toHaveLength(2);
  });

  it("keeps the order of a second message that joins", async () => {
    open();
    await send("one");
    await send("two");
    await wait(2_000);
    expect(rows().map((r) => /one|two/.exec(r.textContent ?? "")?.[0])).toEqual(["one", "two"]);
    expect(notes()).toHaveLength(2);
    receipt(server.goesIn(), false);
    status("idle"); // a turn that ends clears sent bubbles, never a saved one
    await wait();
    expect(notes()).toHaveLength(1);
    expect(rows()[1]!.textContent).toContain("two");
  });

  it("shows nothing of another person's: the server lists only one's own", async () => {
    open();
    await wait();
    expect(rows()).toHaveLength(0);
    // Their message goes in; it takes no bubble of this page's with it.
    await send("mine");
    await wait();
    emit({
      type: "session_input_consumed",
      itemId: "c".repeat(32),
      itemType: "message",
      isMeta: false,
      data: message("theirs").data,
      clearedPendingId: null,
    });
    expect(rows()).toHaveLength(2);
    expect(notes()).toEqual([AE_HELD_NOTE.held]);
  });

  it("finds the message whose answer was lost, and takes its words out of the box", async () => {
    open();
    server.answer = (body) => {
      server.save(body);
      throw new TypeError("offline");
    };
    await send("fix the header");
    expect(useChatStore.getState().failedSendDraft?.text).toBe("fix the header");
    act(() => void window.dispatchEvent(new Event("online")));
    await wait();
    expect(useChatStore.getState().failedSendDraft).toBeNull();
    expect(notes()).toEqual([AE_HELD_NOTE.held]);
  });

  it("a second send of one the server has already leaves no stray bubble", async () => {
    open();
    server.answer = () => json({ queued: true, duplicate: true }, 202);
    await send("again");
    expect(useChatStore.getState().status).toBe("idle");
    expect(useChatStore.getState().pendingUserMessages[0]).toMatchObject({ posted: true });
    status("idle");
    expect(rows()).toHaveLength(0);
  });
});

describe("the other ways a message is sent", () => {
  it("a saved command line", async () => {
    open();
    await act(() => useChatStore.getState().sendSlashCommand("tidy", "the list", "agent"));
    await wait();
    expect(notes()).toEqual([AE_HELD_NOTE.held]);
    expect(rows()[0]!.textContent).toContain("/tidy the list");
    expect(useChatStore.getState().status).toBe("idle");
    server.goesIn();
    emit({
      type: "slash_command",
      kind: "skill",
      name: "kit:tidy",
      arguments: "the list",
      output: null,
    } as Parameters<typeof handleSessionEvent>[0]);
    expect(useChatStore.getState().pendingUserMessages).toEqual([]);
  });

  it("a command line the server could not save goes back to the box", async () => {
    open();
    server.answer = () => json({ error: { code: "conflict", message: "Full." } }, 409);
    await act(() => useChatStore.getState().sendSlashCommand("tidy", "the list", "agent"));
    expect(useChatStore.getState().failedSendDraft?.text).toBe("/tidy the list");
    expect(useChatStore.getState().pendingUserMessages).toEqual([]);
  });

  it("two queued messages: both are saved in order, each posted once", async () => {
    status("running");
    open();
    act(() => {
      useChatStore.getState().enqueueMessage("one");
      useChatStore.getState().enqueueMessage("two");
    });
    status("idle");
    act(() => useChatStore.getState().maybeFlushQueuedHead());
    await wait(100);
    expect(server.posts.map((p) => (p.data.content as { text: string }[])[0]!.text)).toEqual([
      "one",
      "two",
    ]);
    expect(notes()).toHaveLength(2);
    expect(useChatStore.getState().queuedMessages).toEqual([]);
  });

  it("the same for a chat in the background", async () => {
    const client = new QueryClient();
    client.setQueryData(["conversations"], {
      pages: [{ data: [{ id: SID, status: "idle" }] }],
      pageParams: [],
    });
    initChatStore(client);
    const line = (n: number) => ({
      queueId: `q${n}`,
      text: `line ${n}`,
      conversationId: SID,
      stableId: String(n).repeat(32),
    });
    bindConversationForTest("conv_other");
    useChatStore.setState({ queuedMessages: [line(1), line(2)] });
    act(() => useChatStore.getState().flushBackgroundQueues());
    await wait(100);
    expect(server.lines.map((l) => l.stable_id)).toEqual(["1".repeat(32), "2".repeat(32)]);
    expect(server.posts).toHaveLength(2);
    expect(useChatStore.getState().queuedMessages).toEqual([]);
  });

  it("a line with an action beside it does not count as sent", async () => {
    const action = { kind: "explain" as const, itemId: "card1", sessionId: SID };
    status("running");
    open();
    act(() => useChatStore.getState().enqueueFor(SID, "Explain more.", action));
    status("idle");
    act(() => useChatStore.getState().maybeFlushQueuedHead());
    await wait(100);
    expect(notes()).toHaveLength(1);
    expect(aeActionInFlight("card1")).toBeNull();
    const urls = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    expect(urls.filter((url) => url.includes("explain"))).toEqual([]);
  });
});
