import { describe, expect, it } from "vitest";
import { aeFinishedAnsweredLine, aeFinishedCardOf, aeMasterCardOf } from "@/lib/aeMasterCard";
import { changed, finishedSchema } from "@/lib/aeMasterCardFixture";

type Obj = Record<string, unknown>;
const rowsOf = (card: Obj) => card.rows as Obj[];

describe("aeFinishedCardOf", () => {
  it("reads a server-shaped list", () => {
    const card = aeFinishedCardOf(finishedSchema())!;
    expect(card.rows).toHaveLength(3);
    expect(card.rows[0]).toMatchObject({ key: "s1", ticked: true, pr: { number: 418 } });
    expect(card.rows[1].pr).toBeNull();
    expect(card.close.value).toBe("Close ticked");
  });

  it("reads the only mode and the unknown pull request flag, and nothing else for either", () => {
    const only = aeFinishedCardOf(changed(finishedSchema(1), (c) => (c.mode = "only")))!;
    expect(only.mode).toBe("only");
    expect(aeFinishedCardOf(finishedSchema())!.mode).toBeNull();
    const unknown = aeFinishedCardOf(
      changed(finishedSchema(2), (c) => {
        rowsOf(c)[1].pr_unknown = true;
      }),
    )!;
    expect(unknown.rows[1].prUnknown).toBe(true);
    expect(unknown.rows[0].prUnknown).toBe(false);
    const bad: ((c: Obj) => void)[] = [
      (c) => (c.mode = "all"),
      (c) => (c.mode = true),
      (c) => (rowsOf(c)[1].pr_unknown = false),
      (c) => (rowsOf(c)[1].pr_unknown = "true"),
      (c) => (rowsOf(c)[0].pr_unknown = true), // has a chip and is ticked
    ];
    for (const edit of bad) expect(aeFinishedCardOf(changed(finishedSchema(2), edit))).toBeNull();
  });

  it("refuses a session id that is not exactly 32 hex characters", () => {
    const schema = finishedSchema() as Obj;
    const rows = (schema["x-ae-card"] as Obj).rows as { session: Obj }[];
    rows[0].session.id = `${"a".repeat(32)}?x`;
    expect(aeFinishedCardOf(schema)).toBeNull();
  });

  it("is never the question card, and the question parser never reads it", () => {
    expect(aeMasterCardOf(finishedSchema())).toBeNull();
  });

  it("accepts one row and twelve rows", () => {
    expect(aeFinishedCardOf(finishedSchema(1))?.rows).toHaveLength(1);
    expect(aeFinishedCardOf(finishedSchema(12))?.rows).toHaveLength(12);
  });

  const refusals: [string, (card: Obj, schema: Obj) => void][] = [
    [
      "thirteen rows",
      (c, s) => {
        c.rows = [...rowsOf(c), { ...rowsOf(c)[0], key: "s13", n: 13 }];
        c.total = 13;
        (s.properties as Obj).s13 = { type: "boolean", title: "x", default: true };
      },
    ],
    [
      "no rows",
      (c) => {
        c.rows = [];
        c.total = 0;
      },
    ],
    [
      "a wrong version",
      (c) => {
        c.v = 2;
      },
    ],
    [
      "an unknown card key",
      (c) => {
        c.extra = 1;
      },
    ],
    [
      "a total that is not the row count",
      (c) => {
        c.total = 2;
      },
    ],
    [
      "a negative more",
      (c) => {
        c.more = -1;
      },
    ],
    [
      "a row numbered wrong",
      (c) => {
        rowsOf(c)[1].n = 5;
      },
    ],
    [
      "a row key that is not s<n>",
      (c) => {
        rowsOf(c)[1].key = "x2";
      },
    ],
    [
      "a bad session id",
      (c) => {
        (rowsOf(c)[0].session as Obj).id = "../x";
      },
    ],
    [
      "a duplicate session id",
      (c) => {
        (rowsOf(c)[1].session as Obj).id = (rowsOf(c)[0].session as Obj).id;
      },
    ],
    [
      "an unknown status",
      (c) => {
        rowsOf(c)[0].status = "done";
      },
    ],
    [
      "an age over the cap",
      (c) => {
        rowsOf(c)[0].age = "x".repeat(41);
      },
    ],
    [
      "a line over 100",
      (c) => {
        rowsOf(c)[0].line = "x".repeat(101);
      },
    ],
    [
      "an empty line",
      (c) => {
        rowsOf(c)[0].line = "";
      },
    ],
    [
      "a title over 80",
      (c) => {
        (rowsOf(c)[0].session as Obj).title = "x".repeat(81);
      },
    ],
    [
      "an unknown chip state",
      (c) => {
        (rowsOf(c)[0].pr as Obj).state = "draft";
      },
    ],
    [
      "a negative chip more",
      (c) => {
        (rowsOf(c)[0].pr as Obj).more = -1;
      },
    ],
    [
      "a chip number of zero",
      (c) => {
        (rowsOf(c)[0].pr as Obj).number = 0;
      },
    ],
    [
      "an unknown row key",
      (c) => {
        rowsOf(c)[0].extra = 1;
      },
    ],
    [
      "a tick that differs from the schema default",
      (c) => {
        rowsOf(c)[1].ticked = true;
      },
    ],
    [
      "a missing row property",
      (_c, s) => {
        delete (s.properties as Obj).s2;
      },
    ],
    [
      "an extra schema property",
      (_c, s) => {
        (s.properties as Obj).s9 = { type: "boolean", default: false };
      },
    ],
    [
      "a row property that is not boolean",
      (_c, s) => {
        ((s.properties as Obj).s1 as Obj).type = "string";
      },
    ],
    [
      "a different enum order",
      (_c, s) => {
        (((s.properties as Obj).choice as Obj).enum as string[]).reverse();
      },
    ],
    [
      "a close value outside the enum",
      (c) => {
        (c.close as Obj).value = "Close all";
      },
    ],
  ];
  it.each(refusals)("refuses %s", (_name, edit) => {
    expect(aeFinishedCardOf(changed(finishedSchema(), edit))).toBeNull();
  });
});

describe("aeFinishedAnsweredLine", () => {
  const card = aeFinishedCardOf(finishedSchema())!;
  const line = (action: string, content?: Obj, reason?: string) =>
    aeFinishedAnsweredLine(card, { action, content, reason });

  it("counts the ticks the answer carries", () => {
    expect(line("accept", { choice: "Close ticked", s1: true, s2: true, s3: false })).toEqual({
      text: 'You picked "Close 2 ticked"',
      kind: "pick",
    });
  });
  it("names leave, stop, dismissed and the auto cases", () => {
    expect(line("accept", { choice: "Leave all open" }).text).toBe("Left all open");
    expect(line("accept", { choice: "Stop" }).text).toBe("Stopped here");
    expect(line("decline").text).toBe("Dismissed");
    expect(line("auto_resolved", undefined, "unanswered").text).toBe("Expired, not answered");
    expect(line("auto_resolved").text).toBe("Closed elsewhere");
    expect(line("accept", { choice: "other" }).text).toBe("Closed elsewhere");
  });
});
