// The background queue flush reads each chat's status from the sidebar's cache. A chat the user
// left that has scrolled out of the loaded pages has no row there, so a line queued for it from
// the inbox would wait until the user opened it again (omnigent-ae, 2026-12-10). Such a chat's
// status is read once here and kept a few seconds, then the flush runs again.

/** Statuses the server takes a new turn in: a turn that ended or failed is not busy. */
export const AE_FLUSHABLE_STATUSES: ReadonlySet<string> = new Set(["idle", "waiting", "failed"]);

/** How long a status read here is trusted, and how long a failed read waits to retry. */
export const AE_STATUS_FRESH_MS = 5_000;

const read = new Map<string, { status: string | undefined; at: number }>();
const reading = new Set<string>();
// Bumped when a chat's status is forgotten, so a read already out cannot bring it back.
const generation = new Map<string, number>();

/** A status read here within the last few seconds; undefined when none. */
export function aeFetchedStatus(sessionId: string, now = Date.now()): string | undefined {
  const hit = read.get(sessionId);
  return hit && now - hit.at < AE_STATUS_FRESH_MS ? hit.status : undefined;
}

/**
 * Read the status of each chat not read lately, at most one read per chat at a time; `onRead`
 * runs after each successful read so the caller can flush again. A failed read is remembered
 * as unknown for the same few seconds, so a dead chat cannot spin the flush.
 */
export function aeReadMissingStatuses(
  sessionIds: Iterable<string>,
  fetchStatus: (sessionId: string) => Promise<string>,
  onRead: () => void,
  now = Date.now(),
): void {
  for (const id of sessionIds) {
    const hit = read.get(id);
    if (reading.has(id) || (hit && now - hit.at < AE_STATUS_FRESH_MS)) continue;
    reading.add(id);
    const started = generation.get(id) ?? 0;
    let stale = false;
    void fetchStatus(id)
      .then((status) => {
        stale = (generation.get(id) ?? 0) !== started;
        if (stale) return;
        read.set(id, { status, at: Date.now() });
        onRead();
      })
      .catch(() => {
        stale = (generation.get(id) ?? 0) !== started;
        if (!stale) read.set(id, { status: undefined, at: Date.now() });
      })
      .finally(() => {
        reading.delete(id);
        // A read that started before the chat's status was forgotten is read again.
        if (stale) onRead();
      });
  }
}

/**
 * Forget a chat's status once a queued line is taken for it: the status was read before that
 * line started a turn, so the next line waits for a fresh read.
 */
export function aeForgetFetchedStatus(sessionId: string): void {
  read.delete(sessionId);
  generation.set(sessionId, (generation.get(sessionId) ?? 0) + 1);
}

/** Test seam: forget every read. */
export function aeResetFetchedStatuses(): void {
  read.clear();
  reading.clear();
  generation.clear();
}
