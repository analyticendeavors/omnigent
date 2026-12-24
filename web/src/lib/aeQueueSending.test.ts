import { afterEach, describe, expect, it } from "vitest";
import { aeQueueSendStarts, aeQueueWithSending } from "@/lib/aeQueueSending";
import type { QueuedMessage } from "@/store/chatStore";

const line = (id: string): QueuedMessage => ({
  queueId: id,
  text: id,
  conversationId: `conv_${id[0]}`,
});
const lines = (ids: string): QueuedMessage[] => ids.split(" ").filter(Boolean).map(line);

let ends: (() => void)[] = [];
/** Send `id` out of `queue`; its answer stays out. Returns the queue without it. */
function sendOut(queue: QueuedMessage[], id: string): QueuedMessage[] {
  ends.push(
    aeQueueSendStarts(
      queue.find((m) => m.queueId === id)!,
      queue,
    ),
  );
  return queue.filter((m) => m.queueId !== id);
}
/** What a reload would bring back for chat `a`, in order. */
const chatA = (queue: QueuedMessage[]): string =>
  aeQueueWithSending(queue)
    .map((l) => l.message.queueId)
    .filter((id) => id.startsWith("a"))
    .join(" ");

afterEach(() => {
  for (const end of ends) end();
  ends = [];
});

/** Every ordered pick of any size out of `ids`. */
const picks = (ids: string[]): string[][] => [
  [],
  ...ids.flatMap((id) => picks(ids.filter((other) => other !== id)).map((rest) => [id, ...rest])),
];

describe("aeQueueWithSending", () => {
  it("keeps a chat's order for every order of sends, with another chat's lines between", () => {
    const start = "b1 a1 a2 b2 a3";
    const all = picks(start.split(" "));
    expect(all).toHaveLength(326);
    for (const sends of all) {
      let queue = lines(start);
      for (const id of sends) queue = sendOut(queue, id);
      const label = `sent ${sends.join(", ")}`;
      expect(chatA(queue), label).toBe("a1 a2 a3");
      expect(aeQueueWithSending(queue), label).toHaveLength(5);
      // A line typed since then comes last.
      expect(chatA([...queue, line("a4")]), label).toBe("a1 a2 a3 a4");
      // The other chat's lines coming back anywhere, or moving, change nothing here.
      const own = queue.filter((m) => m.conversationId === "conv_a");
      for (let at = 0; at <= own.length; at += 1) {
        const mixed = [...own.slice(0, at), ...lines("b2 b1"), ...own.slice(at)];
        expect(chatA(mixed), label).toBe("a1 a2 a3");
      }
      for (const end of ends.splice(0)) end();
    }
  });

  it("lets no line that was behind a sent one overtake it when an earlier line moves down", () => {
    const queue = sendOut(lines("a1 a2 a3 a4"), "a3");
    expect(queue.map((m) => m.queueId)).toEqual(["a1", "a2", "a4"]);
    expect(chatA(lines("a1 a4 a2"))).toBe("a1 a3 a4 a2");
  });

  it("lists a line once when its failed send put it back in the queue", () => {
    sendOut(lines("a1 a2"), "a1");
    expect(aeQueueWithSending(lines("a1 a2")).map((l) => [l.message.queueId, l.sending])).toEqual([
      ["a1", false],
      ["a2", false],
    ]);
  });
});
