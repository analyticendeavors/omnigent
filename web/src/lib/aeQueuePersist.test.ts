import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Identity from "@/lib/identity";
import { AE_SPLIT_PANE_NAME_PREFIX } from "@/lib/aeSplitLayout";
import { serializeReplyDraft } from "@/lib/replyDraft";
import { aeQueueSendStarts } from "@/lib/aeQueueSending";
import { useChatStore, type QueuedMessage } from "@/store/chatStore";
import {
  AE_QUEUE_AUTO_SEND_MAX_AGE_MS,
  AE_QUEUE_LOCK_PREFIX,
  AE_QUEUE_MAX_STORED,
  AE_QUEUE_STORAGE_KEY,
  AE_QUEUE_TAB_ID_KEY,
  aeQueuePersistTestHooks as persist,
  installAeQueuePersist,
} from "./aeQueuePersist";

/** `current` is what getCurrentUserId says now; `resolve` is the /v1/me probe. */
const identity = vi.hoisted(() => ({
  current: null as string | null,
  resolve: null as null | (() => Promise<string | null>),
}));
vi.mock("@/lib/identity", async (importOriginal) => {
  const actual = await importOriginal<typeof Identity>();
  return {
    ...actual,
    getCurrentUserId: () => identity.current,
    resolveIdentity: () => identity.resolve?.() ?? Promise.resolve(identity.current),
  };
});

const CONV = "conv_queue";

/** Web Locks with exclusive named locks, abort signals and an "another tab" hold. */
class FakeLocks {
  held = new Set<string>();
  waiters = new Map<string, (() => void)[]>();

  private grant<T>(name: string, cb: (lock: { name: string }) => T | Promise<T>): Promise<T> {
    this.held.add(name);
    const done = Promise.resolve(cb({ name }));
    void done.finally(() => this.free(name));
    return done;
  }

  private free(name: string): void {
    this.held.delete(name);
    const next = this.waiters.get(name)?.shift();
    next?.();
  }

  request<T>(
    name: string,
    opts: { signal?: AbortSignal },
    cb: (lock: { name: string }) => T | Promise<T>,
  ): Promise<T> {
    if (!this.held.has(name)) return this.grant(name, cb);
    return new Promise<T>((resolve, reject) => {
      const waiter = () => {
        this.grant(name, cb).then(resolve, reject);
      };
      const queue = this.waiters.get(name) ?? [];
      queue.push(waiter);
      this.waiters.set(name, queue);
      opts.signal?.addEventListener("abort", () => {
        const at = queue.indexOf(waiter);
        if (at !== -1) queue.splice(at, 1);
        reject(new DOMException("aborted", "AbortError"));
      });
    });
  }

  /** Another tab holds `name` until the returned release runs. */
  holdElsewhere(name: string): () => void {
    this.held.add(name);
    return () => this.free(name);
  }
}

let locks: FakeLocks;
let send: ReturnType<typeof vi.fn>;
const toasts: string[] = [];
const listen = (event: Event) => toasts.push(String((event as CustomEvent).detail.content));

function setLocks(value: FakeLocks | undefined) {
  Object.defineProperty(navigator, "locks", { value, configurable: true });
}

function setChat(patch: Record<string, unknown> = {}) {
  useChatStore.setState({
    conversationId: CONV,
    boundAgentId: "agent_1",
    status: "idle",
    // Running, so an enqueue does not flush on the spot.
    sessionStatus: "running",
    queuedMessages: [],
    ...patch,
  } as never);
}

function stored(): Record<string, unknown>[] {
  const raw = sessionStorage.getItem(AE_QUEUE_STORAGE_KEY);
  if (raw === null) return [];
  return (JSON.parse(raw) as { entries: Record<string, unknown>[] }).entries;
}

function entry(text: string, extra: Record<string, unknown> = {}) {
  return {
    text,
    conversationId: CONV,
    agentId: "agent_1",
    stableId: `sid_${text}`,
    firstSeenAt: Date.now(),
    ...extra,
  };
}

function seed(entries: unknown[], extra: Record<string, unknown> = {}) {
  sessionStorage.setItem(AE_QUEUE_STORAGE_KEY, JSON.stringify({ v: 1, entries, ...extra }));
}

const tick = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

const queue = (): QueuedMessage[] => useChatStore.getState().queuedMessages;

async function install() {
  const stop = installAeQueuePersist();
  await persist.restored();
  return stop;
}

beforeEach(() => {
  sessionStorage.clear();
  persist.reset({ lockWaitMs: 20 });
  identity.current = null;
  identity.resolve = null;
  locks = new FakeLocks();
  setLocks(locks);
  toasts.length = 0;
  window.addEventListener("omnigent:toast", listen);
  send = vi.fn(() => Promise.resolve());
  useChatStore.setState({ send } as never);
  setChat();
});

afterEach(() => {
  persist.reset();
  window.removeEventListener("omnigent:toast", listen);
  vi.restoreAllMocks();
  setLocks(undefined);
});

describe("writes", () => {
  it("enqueue, dequeue, reorder and clear each update storage", async () => {
    await install();
    const s = useChatStore.getState();
    s.enqueueMessage("one");
    s.enqueueMessage("two");
    s.enqueueMessage("three");
    expect(stored().map((e) => e.text)).toEqual(["one", "two", "three"]);
    const [one, two, three] = queue();
    useChatStore.getState().reorderQueuedMessage(three!.queueId, one!.queueId);
    expect(stored().map((e) => e.text)).toEqual(["three", "one", "two"]);
    useChatStore.getState().dequeueMessage(two!.queueId);
    expect(stored().map((e) => e.text)).toEqual(["three", "one"]);
    useChatStore.getState().clearQueuedMessages(CONV);
    expect(sessionStorage.getItem(AE_QUEUE_STORAGE_KEY)).toBeNull();
  });

  it("stores every field but the files, whose names are kept", async () => {
    await install();
    const file = new File(["x"], "notes.txt", { type: "text/plain" });
    useChatStore.getState().enqueueMessage("with file", [file]);
    const [saved] = stored();
    const [live] = queue();
    expect(saved).toMatchObject({
      text: "with file",
      conversationId: CONV,
      agentId: "agent_1",
      stableId: live!.stableId,
      fileNames: ["notes.txt"],
    });
    expect(saved).not.toHaveProperty("files");
    expect(typeof saved!.firstSeenAt).toBe("number");
  });

  it("swallows a quota error", async () => {
    await install();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(() => useChatStore.getState().enqueueMessage("one")).not.toThrow();
    expect(queue()).toHaveLength(1);
  });

  it("does not store notes for a temp conversation", async () => {
    await install();
    setChat({ conversationId: "temp:abc" });
    useChatStore.getState().enqueueMessage("temp note");
    expect(queue()).toHaveLength(1);
    expect(stored()).toEqual([]);
  });

  it("past the cap keeps every stored note and stops storing new ones", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    seed(Array.from({ length: AE_QUEUE_MAX_STORED }, (_, i) => entry(`n${i}`)));
    await install();
    expect(stored()).toHaveLength(AE_QUEUE_MAX_STORED);
    useChatStore.getState().enqueueMessage("extra");
    useChatStore.getState().enqueueMessage("extra2");
    expect(queue()).toHaveLength(AE_QUEUE_MAX_STORED + 2);
    expect(stored()).toHaveLength(AE_QUEUE_MAX_STORED);
    expect(stored().map((e) => e.text)).toEqual(
      Array.from({ length: AE_QUEUE_MAX_STORED }, (_, i) => `n${i}`),
    );
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("restore", () => {
  it("restores nothing and throws nothing for malformed or wrong-version storage", async () => {
    sessionStorage.setItem(AE_QUEUE_STORAGE_KEY, "{not json");
    await expect(install()).resolves.toBeTypeOf("function");
    expect(queue()).toEqual([]);

    persist.reset({ lockWaitMs: 20 });
    seed([entry("a")], { v: 2 });
    await install();
    expect(queue()).toEqual([]);

    persist.reset({ lockWaitMs: 20 });
    sessionStorage.setItem(AE_QUEUE_STORAGE_KEY, JSON.stringify({ v: 1, entries: [42, null] }));
    await install();
    expect(queue()).toEqual([]);
  });

  it("restores in stored order ahead of current notes, keyed by stable id", async () => {
    seed([entry("a"), entry("b")]);
    setChat({
      queuedMessages: [
        { queueId: "q_9", text: "live", conversationId: CONV, stableId: "sid_live" },
      ],
    });
    await install();
    expect(queue().map((m) => [m.queueId, m.text, m.stableId, m.requiresRetry])).toEqual([
      ["q_ae_sid_a", "a", "sid_a", undefined],
      ["q_ae_sid_b", "b", "sid_b", undefined],
      ["q_9", "live", "sid_live", undefined],
    ]);
    expect(toasts).toEqual([]);
  });

  it("mints a stable id for a stored note without one", async () => {
    seed([{ text: "old", conversationId: CONV, firstSeenAt: Date.now() }]);
    await install();
    const [m] = queue();
    expect(m!.stableId).toMatch(/^[0-9a-f]{32}$/);
    expect(m!.queueId).toBe(`q_ae_${m!.stableId}`);
  });

  it("keeps a reply draft through a reload", async () => {
    const draft = { quotes: [{ before: "", text: "quoted" }], text: "answer" };
    const text = serializeReplyDraft(draft);
    await install();
    useChatStore.getState().enqueueMessage(text, undefined, { version: 1, ...draft });
    persist.reset({ lockWaitMs: 20 });
    setChat();
    await install();
    expect(queue()[0]?.replyDraft).toEqual({ version: 1, ...draft });
  });

  it("keeps an inbox line's server write through a reload, and drops a malformed one", async () => {
    const action = { kind: "dismiss", itemId: "c1", sessionId: CONV, reason: "not_needed" };
    await install();
    useChatStore.setState({
      queuedMessages: [
        {
          queueId: "q_line",
          text: 'The user cleared your question "Ship it?": not needed. [card c1]',
          conversationId: CONV,
          stableId: "a".repeat(32),
          aeAction: action as never,
        },
      ],
    });
    expect(stored()[0]).toMatchObject({ aeAction: action });
    persist.reset({ lockWaitMs: 20 });
    setChat();
    await install();
    expect(queue()[0]?.aeAction).toEqual(action);

    persist.reset({ lockWaitMs: 20 });
    setChat();
    seed([
      {
        text: "x [card c2]",
        conversationId: CONV,
        firstSeenAt: Date.now(),
        aeAction: { kind: "dismiss", itemId: "c2", sessionId: CONV },
      },
    ]);
    await install();
    expect(queue()[0]?.text).toBe("x [card c2]");
    expect(queue()[0]).not.toHaveProperty("aeAction");
  });

  it("restores once when installed twice", async () => {
    seed([entry("a")]);
    const stop = await install();
    stop();
    await install();
    expect(queue().map((m) => m.text)).toEqual(["a"]);
  });

  it("keeps the stored notes in every write during the lock wait", async () => {
    seed([entry("a")]);
    sessionStorage.setItem(AE_QUEUE_TAB_ID_KEY, "tab1");
    const release = locks.holdElsewhere(`${AE_QUEUE_LOCK_PREFIX}:tab1`);
    persist.reset({ lockWaitMs: 1000 });
    installAeQueuePersist();
    expect(persist.isRestoring()).toBe(true);
    useChatStore.getState().enqueueMessage("new");
    expect(stored().map((e) => e.text)).toEqual(["a", "new"]);
    useChatStore.getState().clearQueuedMessages(CONV);
    expect(stored().map((e) => e.text)).toEqual(["a"]);
    // The dying page lets go: this tab owns the notes.
    release();
    await persist.restored();
    expect(queue().map((m) => m.text)).toEqual(["a"]);
    expect(stored().map((e) => e.text)).toEqual(["a"]);
  });

  it("auto-sends a fresh text note and holds back old, attached and lockless ones", async () => {
    const now = Date.now();
    seed([
      entry("fresh"),
      entry("old", { firstSeenAt: now - AE_QUEUE_AUTO_SEND_MAX_AGE_MS - 1 }),
      entry("file", { fileNames: ["a.png"] }),
    ]);
    await install();
    expect(queue().map((m) => [m.text, m.requiresRetry])).toEqual([
      ["fresh", undefined],
      ["old", true],
      ["file", true],
    ]);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toContain("3 queued notes came back");
    expect(toasts[0]).toContain("2 wait for Retry");
    expect(toasts[0]).toContain("attachments");
    expect(toasts[0]).toContain("over an hour ago");
  });

  it("holds every note back when the browser has no Web Locks", async () => {
    setLocks(undefined);
    seed([entry("a")]);
    await install();
    expect(queue().map((m) => [m.text, m.requiresRetry])).toEqual([["a", true]]);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toContain("another tab");
  });

  it("brings back notes whose lock another tab holds as Retry only, and takes a new tab id", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    seed([entry("a"), entry("b")]);
    sessionStorage.setItem(AE_QUEUE_TAB_ID_KEY, "tab1");
    locks.holdElsewhere(`${AE_QUEUE_LOCK_PREFIX}:tab1`);
    await install();
    expect(queue().map((m) => [m.text, m.requiresRetry])).toEqual([
      ["a", true],
      ["b", true],
    ]);
    expect(stored().map((e) => e.text)).toEqual(["a", "b"]);
    const tabId = sessionStorage.getItem(AE_QUEUE_TAB_ID_KEY);
    expect(tabId).not.toBe("tab1");
    expect(locks.held.has(`${AE_QUEUE_LOCK_PREFIX}:${tabId}`)).toBe(true);
    expect(toasts).toEqual([
      "2 queued notes came back from before the reload. They may also be waiting in a tab this " +
        "one was copied from; use Retry only for ones that never arrived.",
    ]);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("ownership=other-tab"));
  });

  it("treats a lock error as no Web Locks, not as another tab", async () => {
    vi.spyOn(locks, "request").mockImplementation(() =>
      Promise.reject(new DOMException("denied", "SecurityError")),
    );
    seed([entry("a")]);
    sessionStorage.setItem(AE_QUEUE_TAB_ID_KEY, "tab1");
    await install();
    expect(queue().map((m) => [m.text, m.requiresRetry])).toEqual([["a", true]]);
    expect(stored().map((e) => e.text)).toEqual(["a"]);
    expect(sessionStorage.getItem(AE_QUEUE_TAB_ID_KEY)).toBe("tab1");
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toContain("cannot tell whether another tab");
  });

  it("keeps attachment names and the attachment reason through two reloads", async () => {
    seed([entry("file", { fileNames: ["a.png", "b.pdf"] })]);
    await install();
    expect(stored()[0]!.fileNames).toEqual(["a.png", "b.pdf"]);
    persist.reset({ lockWaitMs: 20 });
    setChat();
    toasts.length = 0;
    await install();
    expect(queue().map((m) => [m.text, m.requiresRetry])).toEqual([["file", true]]);
    expect(stored()[0]!.fileNames).toEqual(["a.png", "b.pdf"]);
    expect(toasts[0]).toContain("had attachments");
  });

  it("tells a card answer that lost its files to be answered again, not re-attached", async () => {
    seed([
      entry('Answer to your question "Q?": see the attached file(s) [card c1]', {
        fileNames: ["a.png"],
      }),
    ]);
    await install();
    expect(queue().map((m) => m.requiresRetry)).toEqual([true]);
    expect(toasts[0]).toContain("delete the queued line and answer the card again");
    expect(toasts[0]).not.toContain("attach them again");
  });

  it("keeps firstSeenAt through a restore and later writes", async () => {
    const first = Date.now() - 5 * 60_000;
    seed([entry("a", { firstSeenAt: first })]);
    await install();
    expect(stored()[0]!.firstSeenAt).toBe(first);
    useChatStore.getState().enqueueMessage("b");
    expect(stored()[0]!.firstSeenAt).toBe(first);
    const second = stored()[1]!.firstSeenAt;
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 10_000);
    useChatStore.getState().enqueueMessage("c");
    expect(
      stored()
        .map((e) => e.firstSeenAt)
        .slice(0, 2),
    ).toEqual([first, second]);
  });

  it("a restored note waits for the agent, then flushes once with its stable id", async () => {
    seed([entry("a")]);
    setChat({ boundAgentId: null, sessionStatus: "idle" });
    await install();
    useChatStore.getState().maybeFlushQueuedHead();
    expect(send).not.toHaveBeenCalled();
    expect(queue()).toHaveLength(1);

    useChatStore.setState({ boundAgentId: "agent_1" } as never);
    useChatStore.getState().maybeFlushQueuedHead();
    useChatStore.getState().maybeFlushQueuedHead();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "a",
      "agent_1",
      undefined,
      expect.objectContaining({ stableId: "sid_a", pinnedConversationId: CONV }),
    );
    expect(queue()).toEqual([]);
    await tick();
    expect(sessionStorage.getItem(AE_QUEUE_STORAGE_KEY)).toBeNull();
  });
});

describe("a note being sent", () => {
  /** Sends that hang until the returned call ends them all. */
  function hangingSend() {
    const ends: (() => void)[] = [];
    send.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          ends.push(resolve);
        }),
    );
    return () => {
      ends.forEach((end) => end());
      return tick();
    };
  }
  const line = (n: number): QueuedMessage => ({
    queueId: `q_${n}`,
    text: `note ${n}`,
    conversationId: CONV,
    stableId: `sid_${n}`,
  });

  it.each([
    ["the flush", () => useChatStore.getState().maybeFlushQueuedHead()],
    ["Send now", () => useChatStore.getState().steerMessage("q_1")],
    ["send all", () => useChatStore.getState().steerAllQueuedMessages(CONV)],
  ])("stays stored through %s until the send ends", async (_name, go) => {
    const end = hangingSend();
    await install();
    setChat({ sessionStatus: "idle", queuedMessages: [line(1)] });
    go();
    expect(queue()).toEqual([]);
    expect(stored()).toMatchObject([{ text: "note 1", stableId: "sid_1", sending: true }]);
    await end();
    expect(stored()).toEqual([]);
  });

  it.each([
    [["q_1", "q_2"], "note 3"],
    [["q_2", "q_1"], "note 3"],
    [["q_3", "q_1"], "note 2"],
    [["q_3", "q_2"], "note 1"],
  ])("keeps the order of lines sent one by one: %s", async (ids, left) => {
    const end = hangingSend();
    await install();
    setChat({ sessionStatus: "idle", queuedMessages: [line(1), line(2), line(3)] });
    for (const id of ids) useChatStore.getState().steerMessage(id);
    expect(stored().map((e) => e.text)).toEqual(["note 1", "note 2", "note 3"]);
    await end();
    expect(stored().map((e) => e.text)).toEqual([left]);
  });

  it("keeps a line ahead of a waiting one while another chat's line is on its way", async () => {
    const end = hangingSend();
    await install();
    const other = { ...line(3), conversationId: "conv_other" };
    setChat({ sessionStatus: "idle", queuedMessages: [line(1), line(2), other] });
    const otherEnds = aeQueueSendStarts(other, queue());
    useChatStore.setState({ queuedMessages: [line(1), line(2)] });
    useChatStore.getState().maybeFlushQueuedHead();
    expect(stored().map((e) => e.text)).toEqual(["note 1", "note 2", "note 3"]);
    await end();
    otherEnds();
    expect(stored().map((e) => e.text)).toEqual(["note 2"]);
  });

  it("comes back after a reload as a Retry that says it may have arrived", async () => {
    seed([entry("a", { sending: true }), entry("b")]);
    await install();
    expect(queue().map((m) => [m.text, m.stableId, m.requiresRetry])).toEqual([
      ["a", "sid_a", true],
      ["b", "sid_b", undefined],
    ]);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toContain("1 was being sent and may have arrived");
    expect(toasts[0]).not.toContain("already waiting");
    // A second reload says it again, until the Retry got an answer.
    expect(stored()[0]).toMatchObject({ requiresRetry: true, sending: true });
  });

  it("keeps the order of a batch when an earlier line failed and a later one is on its way", async () => {
    const ends: (() => void)[] = [];
    send.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          ends.push(resolve);
        }),
    );
    await install();
    setChat({ sessionStatus: "idle", queuedMessages: [line(1), line(2), line(3)] });
    useChatStore.getState().steerAllQueuedMessages(CONV);
    useChatStore.setState({ queuedMessages: [{ ...line(1), requiresRetry: true }] });
    ends[0]!();
    await tick();
    expect(stored().map((e) => e.text)).toEqual(["note 1", "note 2", "note 3"]);
    ends.slice(1).forEach((end) => end());
    await tick();
    expect(stored().map((e) => e.text)).toEqual(["note 1"]);
  });

  it("stays marked when its send ended without an answer and it waits in the queue", async () => {
    await install();
    setChat({ queuedMessages: [{ ...line(1), aeMayHaveArrived: true }] });
    expect(stored()).toMatchObject([{ text: "note 1", sending: true }]);
  });

  it("is stored once when its failed send puts it back in the queue", async () => {
    let fail = () => {};
    send.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          fail = () => {
            useChatStore.setState({ queuedMessages: [{ ...line(1), requiresRetry: true }] });
            expect(stored()).toHaveLength(1);
            resolve();
          };
        }),
    );
    await install();
    setChat({ sessionStatus: "idle", queuedMessages: [line(1)] });
    useChatStore.getState().maybeFlushQueuedHead();
    fail();
    await tick();
    expect(stored()).toHaveLength(1);
    expect(stored()[0]).toMatchObject({ requiresRetry: true });
    expect(stored()[0]).not.toHaveProperty("sending");
  });
});

describe("identity", () => {
  function deferred() {
    let resolve: (value: string | null) => void = () => {};
    const promise = new Promise<string | null>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  it("drops another user's note and counts it", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    identity.current = "bob";
    seed([entry("a", { userId: "alice" }), entry("b", { userId: "bob" })]);
    await install();
    expect(queue().map((m) => [m.text, m.requiresRetry])).toEqual([["b", undefined]]);
    expect(stored().map((e) => [e.text, e.userId])).toEqual([["b", "bob"]]);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("otherUser=1"));
  });

  it("waits for a delayed identity, and a note queued meanwhile is this page's user's", async () => {
    const probe = deferred();
    identity.resolve = () => probe.promise;
    seed([entry("a", { userId: "alice" })]);
    installAeQueuePersist();
    useChatStore.getState().enqueueMessage("b");
    expect(stored().map((e) => [e.text, e.userId])).toEqual([
      ["a", "alice"],
      ["b", null],
    ]);
    identity.current = "alice";
    probe.resolve("alice");
    await persist.restored();
    expect(queue().map((m) => [m.text, m.requiresRetry])).toEqual([
      ["a", undefined],
      ["b", undefined],
    ]);
    expect(stored().map((e) => [e.text, e.userId])).toEqual([
      ["a", "alice"],
      ["b", "alice"],
    ]);
  });

  it("a second reload during the identity wait relabels nobody", async () => {
    identity.resolve = () => new Promise(() => {});
    seed([entry("a", { userId: "alice" })]);
    installAeQueuePersist();
    useChatStore.getState().enqueueMessage("b");
    // The page dies with identity still unknown, and the next one learns it is alice.
    persist.reset({ lockWaitMs: 20 });
    setChat();
    identity.resolve = null;
    identity.current = "alice";
    await install();
    expect(queue().map((m) => [m.text, m.requiresRetry])).toEqual([
      ["a", undefined],
      ["b", true],
    ]);
    expect(stored().map((e) => [e.text, e.userId])).toEqual([
      ["a", "alice"],
      ["b", null],
    ]);
    expect(toasts[0]).toContain("before the signed-in user was known");
  });

  const carriedToast =
    "from before the reload is waiting until your sign-in is confirmed. " +
    "Reload the page to bring them back; don't retype them.";

  it("carries a user's note untouched while identity cannot be verified, and says so", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    seed([entry("a", { userId: "alice" })]);
    await install();
    expect(queue()).toEqual([]);
    useChatStore.getState().enqueueMessage("b");
    expect(stored().map((e) => [e.text, e.userId])).toEqual([
      ["a", "alice"],
      ["b", null],
    ]);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("carried=1"));
    expect(toasts).toEqual([`1 queued note ${carriedToast}`]);
  });

  it("stops waiting for a hanging identity at the cap and carries the notes", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    persist.reset({ lockWaitMs: 20, identityWaitMs: 30 });
    identity.resolve = () => new Promise(() => {});
    seed([entry("a", { userId: "alice" }), entry("b", { userId: "alice" })]);
    await install();
    expect(queue()).toEqual([]);
    expect(stored().map((e) => e.text)).toEqual(["a", "b"]);
    expect(toasts).toEqual([
      "2 queued notes from before the reload are waiting until your sign-in is confirmed. " +
        "Reload the page to bring them back; don't retype them.",
    ]);
  });

  it("carries owned notes when the identity probe fails, counting only the carried ones", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    identity.resolve = () => Promise.reject(new Error("unreachable"));
    seed([
      entry("a", { userId: "alice" }),
      entry("b", { userId: null, fileNames: ["x.png"] }),
      entry("c", { userId: null }),
    ]);
    await install();
    // Unknown both ways: restored under the normal rules; the attachment one waits for Retry.
    expect(queue().map((m) => [m.text, m.requiresRetry])).toEqual([
      ["b", true],
      ["c", undefined],
    ]);
    expect(stored().map((e) => e.text)).toEqual(["a", "b", "c"]);
    expect(toasts).toHaveLength(2);
    expect(toasts[0]).toBe(`1 queued note ${carriedToast}`);
    expect(toasts[1]).toContain("had attachments");
  });

  it("restores normally when identity is unknown both when queued and now", async () => {
    seed([entry("a", { userId: null })]);
    await install();
    expect(queue().map((m) => [m.text, m.requiresRetry])).toEqual([["a", undefined]]);
    expect(toasts).toEqual([]);
  });
});

describe("split view panes", () => {
  const parent = Object.getOwnPropertyDescriptor(window, "parent");

  function asPane(name: string) {
    Object.defineProperty(window, "parent", { value: {}, configurable: true });
    window.name = name;
  }

  afterEach(() => {
    if (parent) Object.defineProperty(window, "parent", parent);
    else Reflect.deleteProperty(window, "parent");
    window.name = "";
  });

  const read = (key: string) =>
    (
      JSON.parse(sessionStorage.getItem(key) ?? '{"entries":[]}') as {
        entries: { text: string }[];
      }
    ).entries.map((e) => e.text);

  it("keeps each pane's notes apart and a pane reload restores its own", async () => {
    const one = `${AE_SPLIT_PANE_NAME_PREFIX}-1`;
    const two = `${AE_SPLIT_PANE_NAME_PREFIX}-2`;
    asPane(one);
    await install();
    useChatStore.getState().enqueueMessage("pane one");

    // A second frame in the same tab: same sessionStorage, its own keys and lock.
    persist.reset({ lockWaitMs: 20 });
    setChat();
    asPane(two);
    await install();
    expect(queue()).toEqual([]);
    useChatStore.getState().enqueueMessage("pane two");
    expect(read(`${AE_QUEUE_STORAGE_KEY}:${one}`)).toEqual(["pane one"]);
    expect(read(`${AE_QUEUE_STORAGE_KEY}:${two}`)).toEqual(["pane two"]);
    expect(sessionStorage.getItem(AE_QUEUE_STORAGE_KEY)).toBeNull();
    const twoTab = sessionStorage.getItem(`${AE_QUEUE_TAB_ID_KEY}:${two}`);
    expect(sessionStorage.getItem(`${AE_QUEUE_TAB_ID_KEY}:${one}`)).not.toBe(twoTab);

    // Pane one reloads while pane two keeps running and holding its own lock.
    persist.reset({ lockWaitMs: 20 });
    locks.holdElsewhere(`${AE_QUEUE_LOCK_PREFIX}:${twoTab}`);
    setChat();
    asPane(one);
    await install();
    expect(queue().map((m) => [m.text, m.requiresRetry])).toEqual([["pane one", undefined]]);
    expect(read(`${AE_QUEUE_STORAGE_KEY}:${two}`)).toEqual(["pane two"]);
    expect(toasts).toEqual([]);
  });
});
