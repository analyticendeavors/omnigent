// Shared reads for inline chat images, keyed by conversation and resolved path,
// so the same image shown twice is read once. Each entry counts its mounted
// users; a blob URL is revoked only when its entry is evicted, and an entry is
// evicted only once no image uses it, least recently used first.

export type ChatImageResult =
  { kind: "ready"; src: string } | { kind: "too-large" } | { kind: "failed" };

interface Entry {
  promise: Promise<ChatImageResult>;
  result: ChatImageResult | null;
  users: number;
}

export const CHAT_IMAGE_CACHE_LIMIT = 50;

const entries = new Map<string, Entry>();

function cacheKey(conversationId: string, path: string): string {
  return `${conversationId}\u0000${path}`;
}

function drop(key: string, entry: Entry): void {
  entries.delete(key);
  if (entry.result?.kind === "ready") URL.revokeObjectURL(entry.result.src);
}

function evictIdle(): void {
  for (const [key, entry] of entries) {
    if (entries.size <= CHAT_IMAGE_CACHE_LIMIT) return;
    if (entry.users === 0 && entry.result) drop(key, entry);
  }
}

/**
 * Takes a use of the image at (conversationId, path), starting `load` only
 * when no read is cached or in flight. Call the returned release on unmount.
 */
export function acquireChatImage(
  conversationId: string,
  path: string,
  load: () => Promise<ChatImageResult>,
): { promise: Promise<ChatImageResult>; release: () => void } {
  const key = cacheKey(conversationId, path);
  let entry = entries.get(key);
  if (entry) {
    entries.delete(key); // re-insert as most recently used
  } else {
    const created: Entry = { promise: Promise.resolve({ kind: "failed" }), result: null, users: 0 };
    created.promise = load()
      .catch((): ChatImageResult => ({ kind: "failed" }))
      .then((result) => {
        created.result = result;
        // A failed read is not kept, so a later mount tries again.
        if (result.kind === "failed" && entries.get(key) === created) entries.delete(key);
        else if (created.users === 0 && entries.get(key) !== created) drop(key, created);
        evictIdle();
        return result;
      });
    entry = created;
  }
  entries.set(key, entry);
  entry.users += 1;
  const used = entry;
  let released = false;
  return {
    promise: used.promise,
    release: () => {
      if (released) return;
      released = true;
      used.users -= 1;
      evictIdle();
    },
  };
}

/** Empties the cache, revoking every blob URL. For tests. */
export function resetChatImageCache(): void {
  for (const [key, entry] of entries) drop(key, entry);
}
