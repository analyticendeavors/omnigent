// The shared inline-image cache: one read per (conversation, path), blob URLs
// revoked only once unused and evicted, at most CHAT_IMAGE_CACHE_LIMIT idle entries.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acquireChatImage,
  CHAT_IMAGE_CACHE_LIMIT,
  type ChatImageResult,
  resetChatImageCache,
} from "./aeChatImageCache";

const revokeObjectURL = vi.fn();
vi.stubGlobal("URL", Object.assign(URL, { revokeObjectURL }));

afterEach(() => {
  resetChatImageCache();
  revokeObjectURL.mockClear();
});

const ready = (src: string) => () => Promise.resolve<ChatImageResult>({ kind: "ready", src });

/** Reads and releases images `0.png` to `count - 1.png` one after another, in order. */
function readIdle(count: number): Promise<void> {
  return Array.from({ length: count }, (_, i) => i).reduce(
    (previous, i) =>
      previous.then(async () => {
        const use = acquireChatImage("conv_1", `${i}.png`, ready(`blob:${i}`));
        await use.promise;
        use.release();
      }),
    Promise.resolve(),
  );
}

describe("acquireChatImage", () => {
  it("shares one read between users of the same path", async () => {
    const load = vi.fn(ready("blob:a"));
    const first = acquireChatImage("conv_1", "a.png", load);
    const second = acquireChatImage("conv_1", "a.png", load);
    expect(await first.promise).toEqual(await second.promise);
    expect(load).toHaveBeenCalledTimes(1);
    acquireChatImage("conv_2", "a.png", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("never evicts an image still in use", async () => {
    const held = acquireChatImage("conv_1", "held.png", ready("blob:held"));
    await held.promise;
    await readIdle(CHAT_IMAGE_CACHE_LIMIT + 1);
    expect(revokeObjectURL).not.toHaveBeenCalledWith("blob:held");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:0");
  });

  it("keeps at most the limit of idle entries, least recently used first", async () => {
    await readIdle(CHAT_IMAGE_CACHE_LIMIT + 2);
    expect(revokeObjectURL.mock.calls.map(([url]) => url)).toEqual(["blob:0", "blob:1"]);
  });

  it("retries a failed read on the next use", async () => {
    const failing = vi.fn(() => Promise.reject(new Error("503")));
    const first = acquireChatImage("conv_1", "a.png", failing);
    expect(await first.promise).toEqual({ kind: "failed" });
    first.release();
    const load = vi.fn(ready("blob:a"));
    expect(await acquireChatImage("conv_1", "a.png", load).promise).toEqual({
      kind: "ready",
      src: "blob:a",
    });
    expect(load).toHaveBeenCalledTimes(1);
  });
});
