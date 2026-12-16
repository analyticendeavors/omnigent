// The owner's acts on the waiting list, recorded by the server at once (round 4, 2026-12-11).
// Answer, Dismiss and Done post with deliver "queue": the server holds them and sends the chat's
// queued acts as one message when it is free, and every tab and the phone read them in the list's
// `queued` part. Here the item moves to `queued` in the cache the moment it is posted, the same
// state the next read returns, so this tab never shows it open in between.

import type { QueryClient } from "@tanstack/react-query";
import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_PROGRESS_QUERY_ROOT, AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { aeActsInFlight } from "@/lib/aeWaitingMemo";
import { authenticatedFetch } from "@/lib/identity";

/** What the owner did: answered a card, cleared it, or marked a step done or dropped. */
export type AeServerAct =
  | { kind: "answer"; answer: string }
  | { kind: "dismiss"; reason: string }
  | { kind: "step"; stepId: string; reason: string; as: "done" | "dropped" };

let client: QueryClient | null = null;

/** The page's query client, bound by the list's hook so a plain function can update the list. */
export function aeBindWaitingClient(queryClient: QueryClient): void {
  client = queryClient;
}

/** The route and body for an act; every one asks the server to queue it. */
export function aeActRoute(item: AeWaitingItem, act: AeServerAct): { path: string; body: unknown } {
  const card = `/v1/ae/cards/${encodeURIComponent(item.id)}`;
  switch (act.kind) {
    case "answer":
      return { path: `${card}/answer`, body: { answer: act.answer, deliver: "queue" } };
    case "dismiss":
      return { path: `${card}/dismiss`, body: { reason: act.reason, deliver: "queue" } };
    case "step":
      return {
        path: "/v1/ae/steps/dismiss",
        body: {
          session_id: item.session_id,
          step_id: act.stepId,
          reason: act.reason,
          as: act.as,
          deliver: "queue",
        },
      };
  }
}

/** The list with *itemId* moved from the open items to the queued ones, the count less one. */
export function aeMoveToQueued(
  list: AeWaitingList,
  itemId: string,
  line: string,
  act: string,
  queueId?: string,
  // A step the list has not read yet, rebuilt from the chat's record: queued, counted nowhere.
  unlisted?: AeWaitingItem,
): AeWaitingList {
  const item = list.items.find((one) => one.id === itemId);
  const known = (list.queued ?? []).find((one) => one.id === itemId);
  if (!item && !known && unlisted) {
    const queued: AeWaitingItem = {
      ...unlisted,
      state: "queued",
      queue_id: queueId,
      queued_line: line,
      queued_act: act,
      queued_at: Date.now() / 1000,
    };
    return { ...list, queued: [...(list.queued ?? []), queued] };
  }
  if (!item) {
    if (!known || !queueId || known.queue_id) return list;
    const queued = list.queued.map((one) =>
      one.id === itemId ? { ...one, queue_id: queueId } : one,
    );
    return { ...list, queued };
  }
  const sid = item.session_id ?? "";
  const bySession = { ...list.counts_by_session };
  if (sid && bySession[sid]) bySession[sid] = Math.max(0, bySession[sid] - 1);
  // The server counts a family under its root chat, as the item names it.
  const root = item.family_root ?? sid;
  const byFamily = { ...list.counts_by_family };
  if (root && byFamily[root]) byFamily[root] = Math.max(0, byFamily[root] - 1);
  const counts: Record<string, number> = { ...list.counts };
  if (counts[item.kind]) counts[item.kind] = Math.max(0, counts[item.kind] - 1);
  return {
    ...list,
    items: list.items.filter((one) => one.id !== itemId),
    queued: [
      ...(list.queued ?? []).filter((one) => one.id !== itemId),
      {
        ...item,
        state: "queued",
        queue_id: queueId,
        queued_line: line,
        queued_act: act,
        queued_at: Date.now() / 1000,
      },
    ],
    counts,
    counts_by_session: bySession,
    counts_by_family: byFamily,
    total: Math.max(0, list.total - 1),
  };
}

// An answer over the route's limit, or a step's pasted results, goes as the chat's own line,
// which the server cannot hold. The item it answers shows as queued until that line sends or
// is removed, by item id: the line's words.
let lineHeld: ReadonlyMap<string, string> = new Map();

/** A line in the chat store's queue, as far as holding its item goes. */
export interface AeHeldLine {
  text: string;
  aeAction?: { itemId: string; lineOnly?: boolean };
}

/** The chat store's queue changed: hold what its waiting lines answer, and read the list again. */
export function aeQueuedLinesChanged(lines: readonly AeHeldLine[]): void {
  const next = new Map<string, string>();
  for (const line of lines) if (line.aeAction?.lineOnly) next.set(line.aeAction.itemId, line.text);
  const same =
    next.size === lineHeld.size && [...next].every(([id, text]) => lineHeld.get(id) === text);
  if (same) return;
  lineHeld = next;
  void client?.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
}

/** The list with every item a waiting line answers moved to queued, so no surface counts it. */
export function aeHoldLineAnswers(list: AeWaitingList): AeWaitingList {
  let held = list;
  for (const [itemId, line] of lineHeld) held = aeMoveToQueued(held, itemId, line, "answer");
  return held;
}

async function post(path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await authenticatedFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let data: Record<string, unknown> = {};
  try {
    data = ((await res.json()) as Record<string, unknown> | null) ?? {};
  } catch {
    // An empty body: the status says enough.
  }
  if (!res.ok) {
    const detail = data.detail;
    throw new Error(typeof detail === "string" ? detail : `the server answered ${res.status}`);
  }
  return data;
}

/** The list with a refused act's item open again, where it was before the act moved it. */
export function aeTakeBackQueued(
  list: AeWaitingList,
  item: AeWaitingItem,
  listed = true,
): AeWaitingList {
  const known = (list.queued ?? []).find((one) => one.id === item.id);
  if (!known || known.queue_id || list.items.some((one) => one.id === item.id)) return list;
  // A step rebuilt from the record was never on the list: it only leaves the queued part.
  if (!listed) return { ...list, queued: list.queued.filter((one) => one.id !== item.id) };
  const sid = item.session_id ?? "";
  const bySession = { ...list.counts_by_session };
  if (sid) bySession[sid] = (bySession[sid] ?? 0) + 1;
  const root = item.family_root ?? sid;
  const byFamily = { ...list.counts_by_family };
  if (root) byFamily[root] = (byFamily[root] ?? 0) + 1;
  const counts: Record<string, number> = { ...list.counts };
  counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  return {
    ...list,
    items: [...list.items, item],
    queued: list.queued.filter((one) => one.id !== item.id),
    counts,
    counts_by_session: bySession,
    counts_by_family: byFamily,
    total: list.total + 1,
  };
}

const inFlight = aeActsInFlight;

/** Whether an act on this item is still on its way to the server. */
export function aeActInFlight(itemId: string): boolean {
  return inFlight.has(itemId);
}

/** Read again what an act changes: the list, and the timeline's own count of what is on you. */
function readAgain(qc: QueryClient | null): void {
  void qc?.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
  void qc?.invalidateQueries({ queryKey: [AE_PROGRESS_QUERY_ROOT] });
}

/**
 * Record an act on the server. The item shows as queued at once; a refused act puts it back
 * (the list is read again) and throws with the server's reason.
 */
export async function aeQueueAct(
  item: AeWaitingItem,
  act: AeServerAct,
  line: string,
): Promise<void> {
  const qc = client;
  // A second click while the first is on its way, or on an item already queued, posts nothing.
  const held = qc?.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)?.queued ?? [];
  if (inFlight.has(item.id) || held.some((one) => one.id === item.id && one.queue_id)) return;
  const word = act.kind === "step" ? act.as : act.kind;
  inFlight.add(item.id);
  let listed = true;
  qc?.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, (list) => {
    if (!list) return list;
    listed = list.items.some((one) => one.id === item.id);
    return aeMoveToQueued(list, item.id, line, word, undefined, item);
  });
  const { path, body } = aeActRoute(item, act);
  try {
    const data = await post(path, body);
    const queueId = typeof data.queue_id === "string" ? data.queue_id : undefined;
    inFlight.delete(item.id);
    qc?.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, (list) =>
      list ? aeMoveToQueued(list, item.id, line, word, queueId) : list,
    );
  } catch (failure) {
    // Refused: the item is open again here at once, not only after the next read.
    inFlight.delete(item.id);
    qc?.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, (list) =>
      list ? aeTakeBackQueued(list, item, listed) : list,
    );
    throw failure;
  } finally {
    inFlight.delete(item.id);
    readAgain(qc);
  }
}

/** Take a queued act back before it sends; the item is open again on the next read. */
export async function aeUndoQueued(queueId: string): Promise<void> {
  try {
    await post(`/v1/ae/queue/${encodeURIComponent(queueId)}/undo`, {});
  } finally {
    readAgain(client);
  }
}
