import { describe, expect, it } from "vitest";
import { aeFixAnsweredLine, aeFixCardOf } from "@/lib/aeFixCard";
import { aeFinishedCardOf } from "@/lib/aeMasterCard";
import { finishedSchema, fixSchema } from "@/lib/aeMasterCardFixture";

type Obj = Record<string, unknown>;
const rowsOf = (card: Obj) => card.rows as Obj[];

describe("aeFixCardOf", () => {
  it("reads a server-shaped list", () => {
    const card = aeFixCardOf(fixSchema())!;
    expect(card.rows.map((r) => r.fix)).toEqual(["close_side", "host", null]);
    expect(card.rows.map((r) => r.ticked)).toEqual([true, false, false]);
    expect(card.fix.value).toBe("Fix ticked");
  });

  it("never reads the finished list, and the finished parser never reads it", () => {
    expect(aeFixCardOf(finishedSchema())).toBeNull();
    expect(aeFinishedCardOf(fixSchema())).toBeNull();
  });

  const refusals: [string, (card: Obj, schema: Obj) => void][] = [
    ["another version", (c) => (c.v = 2)],
    ["an extra key", (c) => (c.command = "x")],
    ["a total that differs", (c) => (c.total = 2)],
    ["no rows", (c) => (c.rows = [])],
    ["a key out of order", (c) => (rowsOf(c)[0].key = "f2")],
    ["an unknown fix", (c) => (rowsOf(c)[0].fix = "delete")],
    ["a session row with a box fix", (c) => (rowsOf(c)[0].fix = "host")],
    ["reworded session fix", (c) => (rowsOf(c)[0].label = "Harmless")],
    ["a ticked row with no fix", (c) => (rowsOf(c)[2].ticked = true)],
    ["a family id with a query", (c) => ((rowsOf(c)[0].family as Obj).id = `${"a".repeat(32)}?x`)],
    ["a box for a row with no fix", (_c, s) => ((s.properties as Obj).f3 = { type: "boolean" })],
    ["a missing box", (_c, s) => delete (s.properties as Obj).f2],
    ["a box ticked unlike its row", (_c, s) => (((s.properties as Obj).f2 as Obj).default = true)],
    ["swapped buttons", (c) => ([c.fix, c.leave] = [c.leave, c.fix])],
  ];
  it.each(refusals)("refuses %s", (_name, edit) => {
    const schema = fixSchema() as Obj;
    edit(schema["x-ae-card"] as Obj, schema);
    expect(aeFixCardOf(schema)).toBeNull();
  });
});

describe("aeFixAnsweredLine", () => {
  const card = aeFixCardOf(fixSchema())!;
  const line = (choice: string) =>
    aeFixAnsweredLine(card, { action: "accept", content: { choice, f1: true, f2: true } }).text;

  it("counts the ticks and names the other answers", () => {
    expect(line("Fix ticked")).toBe('You picked "Fix 2 ticked"');
    expect(line("Leave all")).toBe("Left all");
    expect(line("Stop")).toBe("Stopped here");
    expect(line("Close ticked")).toBe("Closed elsewhere");
    expect(aeFixAnsweredLine(card, { action: "cancel" }).text).toBe("Dismissed");
  });
});
