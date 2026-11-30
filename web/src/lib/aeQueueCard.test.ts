import { describe, expect, it } from "vitest";
import { aeQueueAnsweredLine, aeQueueCardOf } from "@/lib/aeMasterCard";
import { queueSchema } from "@/lib/aeMasterCardFixture";

type Card = Record<string, unknown> & {
  questions: Record<string, unknown>;
  finished: Record<string, unknown>;
  there: Record<string, unknown>;
  starts: Record<string, unknown>[];
};
type Schema = Record<string, unknown> & {
  properties: { choice: { enum: string[] } };
  "x-ae-card": Card;
};

describe("aeQueueCardOf", () => {
  it("reads the full card, a card with one group empty, and counts the rest as more", () => {
    const full = aeQueueCardOf(queueSchema())!;
    expect(full.total).toBe(7);
    expect(full.questions).toMatchObject({ count: 4, more: 1, oldest: "2d 4h" });
    expect(full.starts.map((s) => s.first)).toEqual(["questions", "finished"]);
    expect(full.there.names[0].reason).toBe("an MCP form");
    const noFinished = aeQueueCardOf(queueSchema({ finished: 0 }))!;
    expect(noFinished.starts.map((s) => s.first)).toEqual(["questions"]);
    expect(aeQueueCardOf(queueSchema({ questions: 0 }))!.questions.oldest).toBeNull();
  });

  it("is null for nothing to start, a missing key and another kind", () => {
    expect(aeQueueCardOf(queueSchema({ questions: 0, finished: 0 }))).toBeNull();
    expect(aeQueueCardOf({ type: "object" })).toBeNull();
    expect(aeQueueCardOf(null)).toBeNull();
    expect(aeQueueCardOf(queueSchema({ extra: { kind: "ask" } }))).toBeNull();
  });

  // The last three are no longer sent; cards already in a chat's history still carry them.
  it.each([
    "a helper",
    "a stopped helper",
    "a blocker",
    "a helper waits on you",
    "a helper stopped",
    "marked blocked",
  ])("keeps the card for %s", (words) => {
    const schema = queueSchema() as unknown as Schema;
    (schema["x-ae-card"].there.names as Record<string, unknown>[])[0].reason = words;
    expect(aeQueueCardOf(schema)!.there.names[0].reason).toBe(words);
  });

  const refusals: [string, (schema: Schema) => void][] = [
    ["a ref chip", (s) => void (s["x-ae-card"].ref = "7Q2K")],
    ["a ticket", (s) => void (s["x-ae-card"].ticket = "t")],
    ["a Reject", (s) => void (s["x-ae-card"].reject = { value: "Reject", label: "Reject" })],
    ["another version", (s) => void (s["x-ae-card"].v = 2)],
    ["a total that is not the sum", (s) => void (s["x-ae-card"].total = 99)],
    ["a negative count", (s) => void (s["x-ae-card"].questions.count = -1)],
    ["more that does not add up", (s) => void (s["x-ae-card"].questions.more = 0)],
    [
      "four names in a row",
      (s) => {
        const q = s["x-ae-card"].questions;
        q.names = [...(q.names as unknown[]), (q.names as unknown[])[0]];
        q.more = 0;
      },
    ],
    [
      "a name with an unlinkable id",
      (s) => void ((s["x-ae-card"].questions.names as Record<string, unknown>[])[0].id = "../x"),
    ],
    [
      "a name that is too long",
      (s) =>
        void ((s["x-ae-card"].questions.names as Record<string, unknown>[])[0].title = "t".repeat(
          81,
        )),
    ],
    [
      "a reason in the questions group",
      (s) =>
        void ((s["x-ae-card"].questions.names as Record<string, unknown>[])[0].reason =
          "an open gate"),
    ],
    [
      "a reason in words of its own",
      (s) =>
        void ((s["x-ae-card"].there.names as Record<string, unknown>[])[0].reason = "click here"),
    ],
    [
      "a reason code in place of words",
      (s) =>
        void ((s["x-ae-card"].there.names as Record<string, unknown>[])[0].reason = "mcp_form"),
    ],
    [
      "a session id that carries a query",
      (s) =>
        void ((s["x-ae-card"].questions.names as Record<string, unknown>[])[0].id =
          `${"a".repeat(32)}?x`),
    ],
    ["merged above the count", (s) => void (s["x-ae-card"].finished.merged = 9)],
    ["a long oldest", (s) => void (s["x-ae-card"].questions.oldest = "o".repeat(41))],
    [
      "an oldest with no questions",
      (s) => void ((s["x-ae-card"].questions.count = 0), (s["x-ae-card"].total = 3)),
    ],
    ["a start with other words", (s) => void (s["x-ae-card"].starts[0].label = "Do it")],
    ["a start in the wrong order", (s) => void s["x-ae-card"].starts.reverse()],
    ["a missing start", (s) => void s["x-ae-card"].starts.pop()],
    [
      "a Not now with other words",
      (s) => void (s["x-ae-card"].notnow = { value: "Not now", label: "Later" }),
    ],
    ["an enum that differs", (s) => void (s.properties.choice.enum[0] = "Other")],
    ["an enum with an extra value", (s) => void s.properties.choice.enum.push("Reject")],
  ];
  it.each(refusals)("refuses %s", (_name, mutate) => {
    const schema = queueSchema() as Schema;
    mutate(schema);
    expect(aeQueueCardOf(schema)).toBeNull();
  });
});

describe("aeQueueAnsweredLine", () => {
  const card = aeQueueCardOf(queueSchema())!;
  it("names the pick and never says anything started or was sent", () => {
    const pick = aeQueueAnsweredLine(card, {
      action: "accept",
      content: { choice: "Start with the questions" },
    });
    expect(pick).toEqual({ text: 'You picked "Start with the questions"', kind: "pick" });
    for (const response of [
      { action: "accept", content: { choice: "Not now" } },
      { action: "accept", content: { choice: "nope" } },
      { action: "decline" },
      { action: "auto_resolved", reason: "unanswered" },
      { action: "auto_resolved" },
    ]) {
      expect(aeQueueAnsweredLine(card, response).text).not.toMatch(/sent|started|delivered/i);
    }
    expect(
      aeQueueAnsweredLine(card, { action: "accept", content: { choice: "Not now" } }).text,
    ).toBe("Not now");
  });
});
