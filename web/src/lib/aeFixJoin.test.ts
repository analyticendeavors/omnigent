import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", async (original) => ({
  ...(await original<object>()),
  authenticatedFetch: fetchMock,
}));

import { initChatStore, useChatStore } from "@/store/chatStore";
import { aeFixConflicts } from "./aeWaitingInbox";
import { AE_FIX_JOIN_MS, aeFixQueued, aeJoinFix, aeNextToSend } from "./aeFixJoin";

const url = (n: number) => `https://github.com/o/r/pull/${n}`;
const line = (n: number) =>
  `Fix conflicts: PR #${n} (o/r) conflicts with main. ${url(n)} Merge main into its branch (no force push), run the gate again, push, then report.`;
const both = `${line(5)}\n${line(6)}\nDo these in one go, then report once.`;
const queue = () => useChatStore.getState().queuedMessages;
const fix = (n: number, chat = "far") => useChatStore.getState().aeEnqueueFix(chat, line(n));

let client: QueryClient;
const setStatus = (status: string) =>
  client.setQueryData(["conversations", "", false], {
    pages: [{ data: [{ id: "far", status }], first_id: null, last_id: null, has_more: false }],
    pageParams: [undefined],
  });
const sent = () =>
  fetchMock.mock.calls
    .filter(([path, init]) => String(path).endsWith("/far/events") && init?.method === "POST")
    .map(([, init]) => JSON.parse(String(init.body)).data.content[0].text as string);

beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient();
  initChatStore(client);
  fetchMock.mockReset();
  fetchMock.mockImplementation(
    async () => new Response(JSON.stringify({ queued: true }), { status: 202 }),
  );
  useChatStore.setState({ conversationId: null, queuedMessages: [] });
});
afterEach(() => {
  useChatStore.setState({ queuedMessages: [] });
  vi.useRealTimers();
});

describe("Fix conflicts lines for one chat", () => {
  it("joins lines, each once", () => {
    expect(aeJoinFix(line(5), line(5))).toBe(line(5));
    expect(aeJoinFix(line(5), line(6))).toBe(both);
    expect(aeJoinFix(both, line(6))).toBe(both);
  });

  it("sends presses close together as one message", async () => {
    setStatus("idle");
    fix(5);
    await vi.advanceTimersByTimeAsync(AE_FIX_JOIN_MS - 500);
    fix(6);
    await vi.advanceTimersByTimeAsync(AE_FIX_JOIN_MS - 500);
    expect(sent()).toEqual([]);
    expect(aeFixQueued(queue(), `${url(6)}/`)).toBe("waits");
    expect(aeFixQueued(queue(), url(66))).toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent()).toEqual([both]);
    expect(queue()).toEqual([]);
  });

  it("waits for a busy chat, and joins there however late", async () => {
    setStatus("running");
    fix(5);
    await vi.advanceTimersByTimeAsync(60_000);
    fix(6);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent()).toEqual([]);
    expect(queue().map((m) => m.text)).toEqual([both]);
    setStatus("idle");
    useChatStore.getState().flushBackgroundQueues();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent()).toEqual([both]);
  });

  it("keeps chats apart, and leaves the user's own words and failed sends alone", () => {
    const own = { queueId: "q", text: `${line(5)}\nAlso the docs.`, conversationId: "far" };
    const failed = { queueId: "r", text: line(5), conversationId: "far", requiresRetry: true };
    useChatStore.setState({ queuedMessages: [own, failed] });
    fix(6);
    fix(7, "other");
    expect(queue().map((m) => m.text)).toEqual([own.text, line(5), line(6), line(7)]);
  });

  it("waits for a press the server is slow to look up, and goes alone when it is refused", async () => {
    setStatus("idle");
    const fixes: ((answer: Response) => void)[] = [];
    fetchMock.mockImplementation((path: string) =>
      path === "/v1/ae/prs/fix-conflicts"
        ? new Promise((answer) => {
            fixes.push(answer);
          })
        : Promise.resolve(new Response(JSON.stringify({ queued: true }), { status: 202 })),
    );
    const answer = (n: number) => new Response(JSON.stringify({ message: line(n) }));
    const first = aeFixConflicts("far", url(5));
    const second = aeFixConflicts("far", url(6));
    const third = aeFixConflicts("far", url(7)).catch(() => "refused");
    fixes[0]!(answer(5));
    await first;
    await vi.advanceTimersByTimeAsync(AE_FIX_JOIN_MS * 2);
    expect(sent()).toEqual([]);
    fixes[1]!(answer(6));
    await second;
    await vi.advanceTimersByTimeAsync(AE_FIX_JOIN_MS * 2);
    expect(sent()).toEqual([]);
    fixes[2]!(new Response("{}", { status: 409 }));
    expect(await third).toBe("refused");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent()).toEqual([both]);
  });

  it("joins nothing to a line that was tried: the server may have it under its id", async () => {
    setStatus("idle");
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fix(5);
    const id = queue()[0]!.stableId;
    await vi.advanceTimersByTimeAsync(AE_FIX_JOIN_MS + 100);
    fix(6);
    expect(queue().map((m) => m.text)).toEqual([line(5), line(6)]);
    expect(queue()[0]!.stableId).toBe(id);
  });

  it("lets a message typed meanwhile go first", () => {
    fix(5);
    const typed = { queueId: "q", text: "And the docs?", conversationId: "far" };
    expect(aeNextToSend([...queue(), typed], "far")).toBe(typed);
    expect(aeNextToSend(queue(), "far", Date.now() + AE_FIX_JOIN_MS)?.text).toBe(line(5));
  });
});
