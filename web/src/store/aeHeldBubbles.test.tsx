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
import type { AnyBlock, BlockContext, MessageContentBlock } from "@/lib/blocks";
import { aeActionInFlight, aeResetActionsInFlight } from "@/lib/aeQueuedActions";
import { buildBubbles } from "@/lib/renderItems";
import { ForkDialogContextProvider } from "@/shell/ForkDialogContext";
import { aeAfterRead, aeAroundCommand, aeNoteReceipt, type AeReceipt } from "./aeHeldBubbles";
import {
  bindConversationForTest,
  handleSessionEvent,
  initChatStore,
  type PendingUserMessage,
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
  native = false;
  /** The transcript, oldest first, and what waits for the terminal to write it down. */
  items: Record<string, unknown>[] = [];
  typing: Line[] = [];
  streams: ReadableStreamDefaultController<Uint8Array>[] = [];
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
    if (url.pathname === `/v1/sessions/${SID}`) {
      return json({
        id: SID,
        agent_id: "agent",
        status: "idle",
        created_at: 0,
        items: [],
        labels: this.native ? { "omnigent.wrapper": "claude-code-native-ui" } : {},
        pending_inputs: this.typing.map((line) => ({
          pending_id: `pending_${line.id}`,
          stable_id: line.stable_id,
          content: line.event.data.content,
        })),
      });
    }
    if (url.pathname === `/v1/sessions/${SID}/items`) {
      const at = this.items.findIndex((item) => item.id === url.searchParams.get("after"));
      const older = at < 0 ? this.items : this.items.slice(0, at);
      const limit = Number(url.searchParams.get("limit") ?? 100);
      const data = older.slice(-limit).reverse();
      return json({ object: "list", data, has_more: older.length > limit });
    }
    if (url.pathname === `/v1/sessions/${SID}/stream`) {
      const body = new ReadableStream<Uint8Array>({ start: (c) => void this.streams.push(c) });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }
    return json({});
  };

  /** An item in the transcript; on a native chat the terminal's, under an id of its own. */
  write(text: string, created_at: number, more: Record<string, unknown> = {}): string {
    const id = (more.id as string | undefined) ?? `item_${this.items.length + 1}`;
    const content = [{ type: "input_text", text }];
    this.items.push({
      id,
      response_id: `r_${id}`,
      type: "message",
      role: "user",
      status: "completed",
      content,
      created_at,
      ...more,
    });
    return id;
  }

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
const look = () => void window.dispatchEvent(new Event("online"));
const status = (is: "idle" | "running") =>
  emit({ type: "session_status", conversationId: SID, status: is });

/** The receipt a chat gets: under the message's own id, or on a native chat naming the entry. */
const receipt = (line: Line, native: boolean, item = "item_of_the_terminal") =>
  emit({
    type: "session_input_consumed",
    itemId: native ? item : line.stable_id,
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
    expect([rows().length, notes()]).toEqual([3, []]);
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

/** The page reads the transcript as a reload does, through the real bind. */
const load = async (native = false) => {
  server.native = native;
  cleanup();
  conversationRegistry.clear();
  aeResetHeldMemory();
  useChatStore.setState({ conversationId: null });
  let read = () => {};
  server.reading = new Promise((resolve) => {
    read = resolve;
  });
  open();
  await act(() => useChatStore.getState().switchTo(SID));
  read(); // the transcript is there before the first look at the saved messages ends
  await wait();
};
/** The stream drops and opens again, which reads what was committed meanwhile. */
const reconnect = async () => {
  act(() => server.streams.at(-1)!.error(new Error("gone")));
  await wait(1_000);
};
/** The messages on the page, saved ones with a star. */
const words = () =>
  screen
    .queryAllByTestId("message-bubble")
    .map(
      (el) =>
        /yes|one|two|first/.exec(el.textContent ?? "")?.[0] +
        (el.textContent?.includes("Saved.") ? "*" : ""),
    );

describe.each([false, true])("only an id says a message went in (native chat: %s)", (native) => {
  const inside = (line: Line, at: number) =>
    server.write(
      (line.event.data.content as { text: string }[]).at(-1)!.text,
      at,
      native ? {} : { id: line.stable_id },
    );

  it("a listed line is never hidden for its words", async () => {
    server.write("yes", 1_001);
    server.write("well, yes", 1_001);
    server.save(message("yes"));
    await load(native);
    expect(words()).toEqual(["yes", "yes", "yes*"]);
    await wait(60_000);
    expect(words()).toEqual(["yes", "yes", "yes*"]);
    server.state = "releasing";
    await wait(15_000);
    expect(notes()).toEqual([AE_HELD_NOTE.releasing]);
    const line = server.goesIn();
    receipt(line, native, inside(line, 1_020));
    expect(words()).toEqual(["yes", "yes", "yes"]);
    await wait(60_000);
    expect(words()).toEqual(["yes", "yes", "yes"]);
  });

  it("two alike, both saved: one goes in, then the other, across a reload", async () => {
    server.save(message("yes"));
    server.save(message("yes")).saved_at = 1_003;
    await load(native);
    expect(words()).toEqual(["yes*", "yes*"]);
    const line = server.goesIn();
    inside(line, 1_010);
    await wait(15_000); // its receipt is missed: the look hears of it first
    expect(words()).toEqual(["yes", "yes*"]);
    status("idle");
    expect(words()).toEqual(["yes", "yes*"]);
    await reconnect();
    expect(words()).toEqual(["yes", "yes*"]);
    await load(native);
    expect(words()).toEqual(["yes", "yes*"]);
    const other = server.goesIn();
    await wait(15_000);
    receipt(other, native, inside(other, 1_012));
    status("idle");
    expect(words()).toEqual(["yes", "yes"]);
  });

  it("two alike, one sent and one saved two seconds later, across a reload", async () => {
    server.write("yes", 1_000);
    const line = server.save(message("yes"));
    line.saved_at = 1_002;
    await load(native);
    expect(words()).toEqual(["yes", "yes*"]);
    server.goesIn();
    await wait(15_000); // the older one is not it
    status("idle");
    expect([words(), notes()]).toEqual([["yes", "yes"], []]);
    receipt(line, native, inside(line, 1_010));
    expect(words()).toEqual(["yes", "yes"]);
    expect(useChatStore.getState().pendingUserMessages).toEqual([]);
    await load(native);
    expect(words()).toEqual(["yes", "yes"]);
  });

  it("the answer comes after the receipt", async () => {
    for (const late of ["held", "duplicate"]) {
      fresh(native);
      open();
      let answer = () => {};
      let saved: Line | undefined;
      server.answer = (body) => {
        saved = server.save(body);
        return new Promise((resolve) => {
          answer = () =>
            resolve(
              json(
                late === "held"
                  ? { queued: false, held: true, hold_id: "h1", line_id: saved!.id }
                  : { queued: true, duplicate: true },
                202,
              ),
            );
        });
      };
      let sent: unknown;
      act(() => {
        sent = useChatStore.getState().send("yes", "agent");
      });
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await wait();
      receipt(server.goesIn(), native);
      expect(words()).toEqual(["yes"]);
      const bubbles: number[] = [];
      const stop = useChatStore.subscribe((s) => bubbles.push(s.pendingUserMessages.length));
      answer();
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await act(() => sent as Promise<void>);
      stop();
      expect(Math.max(0, ...bubbles)).toBe(0);
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await wait(15_000);
      expect(words()).toEqual(["yes"]);
    }
  });

  it("a missed receipt: one bubble through idle, until a read of the transcript", async () => {
    server.write("first", 900);
    await load(native);
    await send("yes");
    await wait(2_000);
    const line = server.goesIn();
    await wait(2_000);
    for (const _ of [1, 2]) {
      expect(words()).toEqual(["first", "yes"]);
      status("running");
      status("idle");
    }
    expect(words()).toEqual(["first", "yes"]);
    inside(line, Math.floor(Date.now() / 1000) + 5);
    await reconnect();
    expect(words()).toEqual(["first", "yes"]);
    expect(useChatStore.getState().pendingUserMessages).toEqual([]);
    receipt(line, native, server.items.at(-1)!.id as string); // and then it comes after all
    expect(words()).toEqual(["first", "yes"]);
  });

  it("one that no read of the transcript has does not stay for ever", async () => {
    server.write("first", 900);
    await load(native);
    await send("yes");
    await wait(2_000);
    const line = server.goesIn();
    server.typing = [line]; // the terminal has not written it down yet
    await wait(2_000);
    await reconnect();
    expect(words()).toEqual(["first", "yes"]);
    server.typing = [];
    await reconnect();
    expect(words()).toEqual(["first"]);
  });

  it("a reconnect matches the saved one first, so an ordinary bubble keeps its place", async () => {
    server.write("first", 900);
    await load(native);
    const line = server.save(message("one"));
    act(() => look());
    await wait(15_000);
    act(() =>
      conversationRegistry.peek(SID)!.setState((s) => ({
        pendingUserMessages: [
          ...s.pendingUserMessages,
          { tempId: "pend_b", content: [{ type: "input_text", text: "two" }], posted: true },
        ],
      })),
    );
    expect(words()).toEqual(["first", "one*", "two"]);
    server.goesIn();
    inside(line, 1_020);
    await reconnect();
    expect(words()).toEqual(["first", "one", "two"]);
    receipt(line, native, server.items.at(-1)!.id as string);
    expect(words()).toEqual(["first", "one", "two"]);
    server.write("two", 1_021);
    await reconnect();
    expect(words()).toEqual(["first", "one", "two"]);
    expect(useChatStore.getState().pendingUserMessages).toEqual([]);
  });
});

describe("an item under an id of its own", () => {
  const item = (more: Partial<BlockContext>, content: MessageContentBlock[]): AnyBlock => ({
    type: "user_message",
    ctx: { ...blank, itemId: "item_1", createdAtS: 1_002, ...more },
    content,
  });
  const blank = { agent: null, depth: 0, turn: 0, timestamp: 0, responseId: "", itemId: null };
  const text = (said: string) => ({ type: "input_text", text: said }) as const;
  const file = (id: string) =>
    ({ type: "input_image", file_id: id, filename: "plan.png" }) as MessageContentBlock;
  const line = (n: number, content: MessageContentBlock[]): PendingUserMessage => ({
    tempId: `pend_${n}`,
    stableId: String(n).repeat(32),
    content,
    author: "ann",
    aeHeld: { state: "delivered", lineId: `l${n}`, savedAt: 1_002.6 },
  });
  const left = (
    blocks: AnyBlock[],
    lines: PendingUserMessage[],
    more: Partial<Parameters<typeof aeAfterRead>[0]> = {},
  ) =>
    aeAfterRead(
      {
        blocks,
        pendingUserMessages: lines,
        aeReceipts: [],
        isNativeTerminalSession: true,
        ...more,
      },
      { due: new Set(), typing: new Set() },
    ).pendingUserMessages!.map((p) => p.tempId);
  const one = line(1, [file("f1"), text("look  at this")]);

  it("is the message with the same words, files and sender, and no older one", () => {
    const same = [file("f1"), text("look at\nthis")];
    const marked = [file("f1"), text("[Attached: /tmp/plan.png]\n\nlook at this")];
    const lost = [file("f1"), text("[Attachment plan.png could not be loaded] look at this")];
    for (const content of [same, marked, lost])
      expect(left([item({}, content)], [one])).toEqual([]);
    for (const other of [
      item({}, [file("f1"), text("so look at this")]),
      item({}, [file("f2"), text("look at this")]),
      item({}, [text("look at this")]),
      item({ createdBy: "bob" }, same),
      item({ createdAtS: 1_001 }, same),
    ]) {
      expect(left([other], [one])).toEqual(["pend_1"]);
    }
    expect(left([item({}, same)], [one], { isNativeTerminalSession: false })).toEqual(["pend_1"]);
  });

  it("stands for one message only", () => {
    const yes = [text("yes")];
    const two = [line(1, yes), line(2, yes)];
    expect(left([item({}, yes)], two)).toEqual(["pend_2"]);
    expect(left([item({}, yes), item({ itemId: "item_2" }, yes)], two)).toEqual([]);
    // Its receipt named another message, or none.
    for (const stableId of ["2".repeat(32), undefined]) {
      const aeReceipts = [{ itemId: "item_1", ...(stableId && { stableId }) }];
      expect(left([item({}, yes)], [two[0]!], { aeReceipts })).toEqual(["pend_1"]);
    }
  });

  it("can be a command's, on every chat", () => {
    const ctx = { ...blank, itemId: "item_1", createdAtS: 1_003 };
    const slash: AnyBlock = {
      type: "slash_command",
      ctx,
      kind: "skill",
      name: "kit:tidy",
      arguments: "the list",
      output: null,
    };
    const shell: AnyBlock = {
      type: "terminal_command",
      ctx,
      kind: "input",
      input: "ls -l",
      stdout: null,
      stderr: null,
    };
    const ordinary = { isNativeTerminalSession: false };
    expect(left([slash], [line(1, [text("/tidy the list")])], ordinary)).toEqual([]);
    expect(left([slash], [line(1, [text("/tidy")])], ordinary)).toEqual(["pend_1"]);
    expect(left([shell], [line(1, [text("!ls -l")])])).toEqual([]);
  });
});

describe("a chat with no saved message", () => {
  // The lists are those that upstream's own code gives for this run, but for a native receipt that
  // names a later message: it takes that one's bubble, not the oldest.
  it.each([
    [false, [["a", "b", "c"], ["b", "c"], ["c"], [], ["d", "e"], ["e"], []]],
    [true, [["a", "b", "c"], ["a", "c"], ["c"], ["c"], ["c", "d", "e"], ["d", "e"], ["d", "e"]]],
  ])("keeps upstream's list (native chat: %s)", async (native, lists) => {
    server.full = false;
    server.write("first", 900);
    await load(native);
    const seen: string[][] = [];
    const list = () =>
      seen.push(
        useChatStore
          .getState()
          .pendingUserMessages.map((p) => (p.content.at(-1) as { text: string }).text),
      );
    const line = (i: number) => ({
      stable_id: server.posts[i]!.data.stable_id!,
      event: server.posts[i]!,
    });
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    for (const name of ["a", "b", "c"]) await send(name);
    list();
    receipt(line(1) as Line, native, "item_b"); // not the oldest one
    list();
    receipt(line(0) as Line, native, "item_a");
    list();
    status("idle");
    list();
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    for (const name of ["d", "e"]) await send(name);
    list();
    server.write("d", 1_000, { id: "item_d" });
    await reconnect();
    list();
    status("idle");
    list();
    expect(seen).toEqual(lists);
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

describe("the findings left from the review of the first build", () => {
  const blank = { agent: null, depth: 0, turn: 0, timestamp: 0, responseId: "", itemId: null };
  const said = (text: string) => [{ type: "input_text", text }] as MessageContentBlock[];
  const bubble = (n: number, more: Partial<PendingUserMessage> = {}): PendingUserMessage => ({
    tempId: `pend_${n}`,
    stableId: String(n).repeat(32),
    content: said("/tidy the list"),
    author: "ann",
    createdAtS: 1_000,
    aeHeld: { state: "held", lineId: `l${n}`, savedAt: 1_000 },
    ...more,
  });
  const shown = (pending: PendingUserMessage[], blocks: AnyBlock[] = []) => ({
    blocks,
    pendingUserMessages: pending,
    aeReceipts: [] as AeReceipt[],
    isNativeTerminalSession: true,
  });
  const popHead = (s: ReturnType<typeof shown>) => ({
    pendingUserMessages: s.pendingUserMessages.slice(1),
  });
  const card = (state: "pending" | "responded"): AnyBlock =>
    ({
      type: "elicitation",
      ctx: { ...blank, itemId: "card" },
      elicitationId: "elicit_hold_h1",
      message: "",
      phase: "input",
      policyName: "ae_slot_cap",
      contentPreview: "",
      requestedSchema: {},
      status: state,
    }) as AnyBlock;
  const event = { itemId: "item_9", name: "tidy", arguments: "the list" };

  it("a command alike takes no saved line while the limit's card is open", () => {
    const patch = aeAroundCommand(shown([bubble(1)], [card("pending")]), event, popHead);
    expect(patch.pendingUserMessages?.map((p) => p.tempId) ?? ["pend_1"]).toEqual(["pend_1"]);
    expect(patch.aeReceipts).toBeUndefined();
    // Once the card is answered, the saved line can be the command.
    const after = aeAroundCommand(shown([bubble(1)], [card("responded")]), event, popHead);
    expect(after.pendingUserMessages).toEqual([]);
  });

  it("a duplicate's bubble on a native chat takes no item older than itself", () => {
    const went = bubble(2, {
      content: said("yes"),
      aeHeld: { state: "delivered", lineId: "", savedAt: 0 },
      createdAtS: 1_005,
    });
    const item = (at: number): AnyBlock => ({
      type: "user_message",
      ctx: { ...blank, itemId: `item_${at}`, createdAtS: at },
      content: said("yes"),
    });
    const read = { due: new Set<string>(), typing: new Set<string>() };
    expect(aeAfterRead(shown([went], [item(900)]), read).pendingUserMessages).toHaveLength(1);
    expect(aeAfterRead(shown([went], [item(1_006)]), read).pendingUserMessages).toEqual([]);
  });

  it("a receipt about a saved message outlives 256 ordinary ones", () => {
    let s = shown([bubble(3)]);
    s = { ...s, aeReceipts: aeNoteReceipt(s, "item_saved", bubble(3).stableId) };
    s = { ...s, pendingUserMessages: [] };
    for (let n = 0; n < 300; n += 1) {
      s = { ...s, aeReceipts: aeNoteReceipt(s, `item_${n}`, `${n}`.padStart(32, "x")) };
    }
    expect(s.aeReceipts).toHaveLength(256);
    expect(s.aeReceipts.find((r) => r.itemId === "item_saved")).toMatchObject({ saved: true });
  });
});
