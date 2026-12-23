// A chat list read from before a live update must not put a chat's old status back.
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";
import type { Conversation } from "@/hooks/useConversations";
import { aeRowsSeen } from "@/lib/aeRowsSeen";
import type { ConversationsInfiniteData } from "@/lib/sessionListCache";

const row = (status: string, over: Partial<Conversation> = {}) =>
  ({
    id: "c1",
    object: "conversation",
    title: "One",
    created_at: 0,
    updated_at: 0,
    labels: { "ae.status": status },
    ...over,
  }) as Conversation;
const pages = (one: Conversation): ConversationsInfiniteData =>
  ({
    pages: [{ data: [one], first_id: "c1", last_id: "c1", has_more: false }],
    pageParams: [undefined],
  }) as unknown as ConversationsInfiniteData;

let qc: QueryClient;
let clock: number;
let rows: ReturnType<typeof aeRowsSeen>;
const deleting = new Set<string>();
const archiving = new Set<string>();

beforeEach(() => {
  clock = 1_000;
  deleting.clear();
  archiving.clear();
  qc = new QueryClient();
  rows = aeRowsSeen(qc, {
    activeId: () => undefined,
    deleting: (id) => deleting.has(id),
    archiving: (id) => archiving.has(id),
    now: () => clock,
  });
  qc.getQueryCache().subscribe((event) => rows.onCacheEvent(event));
});

/** Read *key* and let *during* happen while the read is on its way. */
async function read(key: readonly unknown[], answer: unknown, during: () => void) {
  await qc.fetchQuery({
    queryKey: key,
    queryFn: async () => {
      clock += 10;
      during();
      clock += 10;
      return answer;
    },
  });
}
const shown = (key: readonly unknown[]) =>
  qc.getQueryData<ConversationsInfiniteData>(key)!.pages[0].data.map((r) => r.labels["ae.status"]);

describe("a chat list read overtaken by a live update", () => {
  it.each([[["conversations", "", false]], [["project-sessions", "Site"]]])(
    "keeps the live row in %j",
    async (key) => {
      await read(key, pages(row("blocked")), () => rows.note([row("working")]));
      expect(shown(key)).toEqual(["working"]);
    },
  );

  it("keeps the live row in the pinned list, and its pin", async () => {
    const key = ["pinned-conversations"];
    const pinned = row("blocked", {
      pending_elicitations_count: 1,
      labels: { "ae.status": "blocked", "omnigent.pinned": "7" },
    });
    await read(key, { conversations: [pinned], filterHonored: true }, () =>
      rows.note([row("working", { pending_elicitations_count: 0 })]),
    );
    const [got] = qc.getQueryData<{ conversations: Conversation[] }>(key)!.conversations;
    expect(got.labels).toEqual({ "ae.status": "working", "omnigent.pinned": "7" });
    expect(got.pending_elicitations_count).toBe(0);
  });

  it("believes a read that began after the update", async () => {
    const key = ["conversations", "", false];
    rows.note([row("working")]);
    clock += 10;
    await read(key, pages(row("blocked")), () => {});
    expect(shown(key)).toEqual(["blocked"]);
  });

  it("brings back no chat that is being deleted, archived or is gone", async () => {
    const key = ["conversations", "", false];
    archiving.add("c1");
    await read(key, pages(row("blocked")), () => rows.note([row("working", { archived: false })]));
    expect(shown(key)).toEqual([]);
    archiving.clear();
    deleting.add("c1");
    await read(key, pages(row("blocked")), () => rows.note([row("working")]));
    expect(shown(key)).toEqual(["blocked"]); // left to the list's own delete filter
    deleting.clear();
    await read(key, pages(row("blocked")), () => {
      rows.note([row("working")]);
      rows.forget(["c1"]);
    });
    expect(shown(key)).toEqual([]);
    const pins = ["pinned-conversations"];
    await read(pins, { conversations: [row("blocked")], filterHonored: true }, () =>
      rows.forget(["c1"]),
    );
    expect(qc.getQueryData(pins)).toEqual({ conversations: [], filterHonored: true });
    // It is back when a later read lists it, as an unarchived or shared chat is.
    clock += 10;
    await read(key, pages(row("review")), () => {});
    expect(shown(key)).toEqual(["review"]);
  });

  it("asks for no read of its own", async () => {
    const key = ["conversations", "", false];
    let reads = 0;
    await read(key, pages(row("blocked")), () => {
      reads += 1;
      rows.note([row("working", { updated_at: 99 })]);
    });
    expect(reads).toBe(1);
    expect(qc.getQueryState(key)!.isInvalidated).toBe(false);
  });
});
