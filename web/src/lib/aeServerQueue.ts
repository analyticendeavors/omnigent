// The owner's acts on the waiting list, recorded by the server at once (round 4, 2026-12-11).
// Answer, Dismiss and Done post with deliver "queue": the server holds them and sends the chat's
// queued acts as one message when it is free, and every tab and the phone read them in the list's
// `queued` part. Here the item moves to `queued` in the cache the moment it is posted, the same
// state the next read returns, so this tab never shows it open in between.

import type { QueryClient } from "@tanstack/react-query";
import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_PROGRESS_QUERY_ROOT, AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { aeWaitsOnOwner } from "@/lib/aeWaitsOnOwner";
import { aeActsInFlight, aeHeldActs } from "@/lib/aeWaitingMemo";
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
  // The server counts only what waits on the owner; anything else was never in the counts.
  const counted = aeWaitsOnOwner(item) ? 1 : 0;
  const sid = item.session_id ?? "";
  const bySession = { ...list.counts_by_session };
  if (sid && bySession[sid]) bySession[sid] = Math.max(0, bySession[sid] - counted);
  // The server counts a family under its root chat, as the item names it.
  const root = item.family_root ?? sid;
  const byFamily = { ...list.counts_by_family };
  if (root && byFamily[root]) byFamily[root] = Math.max(0, byFamily[root] - counted);
  const counts: Record<string, number> = { ...list.counts };
  if (counts[item.kind]) counts[item.kind] = Math.max(0, counts[item.kind] - counted);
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
    total: Math.max(0, list.total - counted),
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

/** The server refused an act. */
export class AeActRefused extends Error {
  readonly status: number;
  /** The question or step was already answered or closed, so there is nothing to act on. */
  readonly settled: boolean;

  constructor(message: string, status: number, settled = false) {
    super(message);
    this.name = "AeActRefused";
    this.status = status;
    this.settled = settled;
  }
}

/** Why the server refused, from an error body (`{error: {message, settled?}}`, or `detail`). */
export function aeRefusal(data: Record<string, unknown>, status: number): AeActRefused {
  const error = (data.error ?? {}) as { message?: unknown; settled?: unknown };
  const why = [data.detail, data.error, error.message].find((one) => typeof one === "string");
  return new AeActRefused(
    (why as string | undefined) ?? `the server answered ${status}`,
    status,
    error.settled === true,
  );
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
  if (!res.ok) throw aeRefusal(data, res.status);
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
  const counted = aeWaitsOnOwner(item) ? 1 : 0;
  const sid = item.session_id ?? "";
  const bySession = { ...list.counts_by_session };
  if (sid) bySession[sid] = (bySession[sid] ?? 0) + counted;
  const root = item.family_root ?? sid;
  const byFamily = { ...list.counts_by_family };
  if (root) byFamily[root] = (byFamily[root] ?? 0) + counted;
  const counts: Record<string, number> = { ...list.counts };
  counts[item.kind] = (counts[item.kind] ?? 0) + counted;
  return {
    ...list,
    items: [...list.items, item],
    queued: list.queued.filter((one) => one.id !== item.id),
    counts,
    counts_by_session: bySession,
    counts_by_family: byFamily,
    total: list.total + counted,
  };
}

/** The list without an item that is settled on the server, wherever it stood. */
export function aeDropSettled(list: AeWaitingList, itemId: string): AeWaitingList {
  const moved = aeMoveToQueued(list, itemId, "", "closed");
  if (!(moved.queued ?? []).some((one) => one.id === itemId)) return list;
  return { ...moved, queued: moved.queued.filter((one) => one.id !== itemId) };
}

/** The list with a queued act taken back: its item is open again. */
function reopened(list: AeWaitingList, queueId: string): AeWaitingList {
  const known = (list.queued ?? []).find((one) => one.queue_id === queueId);
  if (!known) return list;
  if (list.items.some((one) => one.id === known.id)) {
    return { ...list, queued: list.queued.filter((one) => one !== known) };
  }
  const item: AeWaitingItem = { ...known, state: "open" };
  delete item.queue_id;
  delete item.queued_line;
  delete item.queued_act;
  delete item.queued_at;
  const queued = list.queued.map((one) => (one === known ? item : one));
  return aeTakeBackQueued({ ...list, queued }, item);
}

/**
 * A list whose read began at *startedMs*, with the acts it can be older than applied again: a read
 * on its way when the owner answers still says the card is open, and it takes seconds on a busy
 * box. A read begun after the server took the act says it better, so it ends the hold.
 */
export function aeHoldActs(list: AeWaitingList, startedMs: number): AeWaitingList {
  let held = list;
  for (const [itemId, one] of aeHeldActs) {
    if (one.endedMs !== null && startedMs > one.endedMs) {
      aeHeldActs.delete(itemId);
      continue;
    }
    if (!held.items.some((item) => item.id === itemId)) continue;
    held = one.settled
      ? aeDropSettled(held, itemId)
      : aeMoveToQueued(held, itemId, one.line, one.act, one.queueId);
  }
  return held;
}

const inFlight = aeActsInFlight;
/** The press each in-flight item belongs to; an Undo that beats the post's reply ends it. */
const presses = new Map<string, symbol>();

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
 * (the list is read again) and throws with the server's reason. An item the server already
 * settled (the agent closed its card, another tab answered it) is not put back: it leaves.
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
  const press = Symbol(item.id);
  presses.set(item.id, press);
  aeHeldActs.set(item.id, { line, act: word, endedMs: null });
  // Not ours any more: taken back, and a new act on the item may be on its way by now.
  const takenBack = () => presses.get(item.id) !== press;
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
    // A list read can name the act before this answer comes, and its Undo may already be through.
    if (takenBack()) return;
    inFlight.delete(item.id);
    aeHeldActs.set(item.id, { line, act: word, queueId, endedMs: Date.now() });
    qc?.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, (list) =>
      list ? aeMoveToQueued(list, item.id, line, word, queueId) : list,
    );
  } catch (failure) {
    if (takenBack()) return;
    // Refused: the item is open again here at once, not only after the next read.
    const settled = failure instanceof AeActRefused && failure.settled;
    inFlight.delete(item.id);
    if (settled) {
      aeHeldActs.set(item.id, { line, act: word, settled, endedMs: Date.now() });
    } else {
      aeHeldActs.delete(item.id);
    }
    qc?.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, (list) => {
      if (!list) return list;
      return settled ? aeDropSettled(list, item.id) : aeTakeBackQueued(list, item, listed);
    });
    throw failure;
  } finally {
    if (!takenBack()) {
      inFlight.delete(item.id);
      presses.delete(item.id);
    }
    readAgain(qc);
  }
}

const undoing = new Set<string>();

/**
 * Take a queued act back before it sends. Its item is open again at once: a slow read of the list
 * kept the Undo on screen, and a second press got a 404 for an act already taken back. An act the
 * server no longer holds leaves the list too. A second press while the first is out does nothing.
 */
export async function aeUndoQueued(queueId: string): Promise<void> {
  if (undoing.has(queueId)) return;
  undoing.add(queueId);
  const write = (next: (list: AeWaitingList) => AeWaitingList) =>
    client?.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, (list) => (list ? next(list) : list));
  try {
    await post(`/v1/ae/queue/${encodeURIComponent(queueId)}/undo`, {});
    const held = client?.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)?.queued ?? [];
    const itemId = held.find((one) => one.queue_id === queueId)?.id;
    if (itemId) aeHeldActs.delete(itemId);
    if (itemId && inFlight.delete(itemId)) presses.delete(itemId);
    write((list) => reopened(list, queueId));
  } catch (failure) {
    if (failure instanceof AeActRefused && failure.status === 404) {
      write((list) => ({
        ...list,
        queued: (list.queued ?? []).filter((one) => one.queue_id !== queueId),
      }));
    }
    throw failure;
  } finally {
    undoing.delete(queueId);
    readAgain(client);
  }
}
