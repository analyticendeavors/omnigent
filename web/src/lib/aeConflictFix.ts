// A sent Fix conflicts (omnigent-ae, 2026-12-17): the server lists the conflict as the chat's
// (`fixing`) until its head changes, it stops conflicting or 30 minutes pass. These helpers mark
// the shared waiting list at the click, so every surface shows the sent state at once, and keep
// a list read that started before the click from undoing the mark.

import type { QueryClient } from "@tanstack/react-query";
import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { aeWaitsOnOwner } from "@/lib/aeWaitsOnOwner";

/** How long a click's mark waits for the server to show it. */
export const AE_FIX_HOLD_MS = 30_000;

interface FixMark {
  sentAt: number;
  sentTo: string;
  title: string | null;
  markedMs: number;
}

const marks = new Map<string, FixMark>();

const prKey = (url: string) => url.trim().replace(/\/+$/, "").toLowerCase();

function marked(item: AeWaitingItem, mark: FixMark): AeWaitingItem {
  return {
    ...item,
    fixing: true,
    fix_sent_at: mark.sentAt,
    fix_sent_to: mark.sentTo,
    fix_sent_to_title: mark.title,
    // The line is queued for the chat, so it reads as working until the server says otherwise.
    fix_chat_busy: item.fix_chat_busy ?? true,
  };
}

/** The list with its counts folded again the way the server folds them. */
export function aeRecountWaiting(list: AeWaitingList, items: AeWaitingItem[]): AeWaitingList {
  const counted = items.filter(aeWaitsOnOwner);
  const by = (key: "session_id" | "family_root") => {
    const out: Record<string, number> = {};
    for (const item of counted) {
      const id = item.session_id;
      const name = key === "family_root" ? (item.family_root ?? id) : id;
      if (id && name) out[name] = (out[name] ?? 0) + 1;
    }
    return out;
  };
  return {
    ...list,
    items,
    total: counted.length,
    counts: Object.fromEntries(
      Object.keys(list.counts).map((kind) => [
        kind,
        counted.filter((item) => item.kind === kind).length,
      ]),
    ),
    counts_by_session: by("session_id"),
    counts_by_family: by("family_root"),
  };
}

function withMarks(list: AeWaitingList, pick: (url: string) => FixMark | null): AeWaitingList {
  let changed = false;
  const items = list.items.map((item) => {
    if (item.kind !== "conflict" || !item.url) return item;
    const mark = pick(prKey(item.url));
    if (!mark) return item;
    changed = true;
    return marked(item, mark);
  });
  return changed ? aeRecountWaiting(list, items) : list;
}

/** Mark the cached list at a click: the conflict of `prUrl` is the chat's now, not the owner's. */
export function aeMarkFixing(
  client: QueryClient,
  prUrl: string,
  sentAt: number,
  sentTo: string,
  title: string | null,
): void {
  const key = prKey(prUrl);
  const mark = { sentAt, sentTo, title, markedMs: Date.now() };
  marks.set(key, mark);
  client.setQueryData<AeWaitingList>(
    AE_WAITING_QUERY_KEY,
    (list) => list && withMarks(list, (url) => (url === key ? mark : null)),
  );
}

/**
 * A list read: the marks re-applied to it when it started before the click and its item lacks
 * the send. A mark goes once the server shows it, or after `AE_FIX_HOLD_MS`.
 */
export function aeHoldFixes(list: AeWaitingList, startedMs: number): AeWaitingList {
  if (marks.size === 0) return list;
  const now = Date.now();
  for (const [key, mark] of marks) {
    const shown = list.items.find(
      (item) =>
        item.kind === "conflict" &&
        item.url &&
        prKey(item.url) === key &&
        (item.fix_sent_at ?? 0) >= mark.sentAt - 1,
    );
    if (shown || now - mark.markedMs > AE_FIX_HOLD_MS) marks.delete(key);
  }
  return withMarks(list, (url) => {
    const mark = marks.get(url);
    return mark && startedMs < mark.markedMs ? mark : null;
  });
}

/** Test seam: forget every mark. */
export function aeResetFixMarks(): void {
  marks.clear();
}

/**
 * The fixing conflicts the timeline shows outside Your move: this chat's and its family's, or
 * every one in the master chat.
 */
export function aeFixingRows(
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
  family?: ReadonlySet<string>,
  master = false,
): AeWaitingItem[] {
  if (!items || !sessionId) return [];
  return items.filter(
    (item) =>
      item.kind === "conflict" &&
      item.fixing &&
      (master ||
        item.session_id === sessionId ||
        Boolean(item.session_id && family?.has(item.session_id))),
  );
}

/** The chats with any listed item, counted or not: a change in one rereads the list. */
export function aeListedChats(list: AeWaitingList | undefined): ReadonlySet<string> {
  const out = new Set<string>();
  for (const item of list?.items ?? []) if (item.session_id) out.add(item.session_id);
  return out;
}
