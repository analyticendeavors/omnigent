import { describe, expect, it } from "vitest";
import { aeAnsweredLine, aeMasterCardOf } from "./aeMasterCard";
import { cardSchema, changed } from "./aeMasterCardFixture";

type Obj = Record<string, unknown>;
const choice = (card: Obj, i: number) => (card.choices as Obj[])[i];
const enumOf = (schema: Obj) => ((schema.properties as Obj).choice as Obj).enum as string[];

describe("aeMasterCardOf session id", () => {
  it("refuses an id that is not exactly 32 hex characters", () => {
    const schema = cardSchema() as Obj;
    const card = schema["x-ae-card"] as Obj;
    expect(aeMasterCardOf(schema)).not.toBeNull();
    (card.session as Obj).id = `${"a".repeat(32)}#x`;
    expect(aeMasterCardOf(schema)).toBeNull();
  });
});

describe("aeMasterCardOf accepts", () => {
  it("two choices with every optional key", () => {
    const card = aeMasterCardOf(cardSchema());
    expect(card?.choices).toHaveLength(2);
    expect(card?.choices[0]).toMatchObject({ n: 1, label: "File it", recommended: true });
    expect(card).toMatchObject({
      topic: "Refunds",
      quote:
        "The export works for orders and line items. Refunds need a join on the returns table that this branch does not have yet.",
    });
    expect(card?.session.title).toBe("Add CSV export to orders report");
  });
  it("three choices without topic, quote or meanings", () => {
    const schema = changed(cardSchema([{ label: "A" }, { label: "B" }, { label: "C" }]), (card) => {
      delete card.topic;
      delete card.quote;
    });
    const card = aeMasterCardOf(schema);
    expect(card?.choices.map((c) => c.means)).toEqual([null, null, null]);
    expect(card?.topic).toBeNull();
    expect(card?.quote).toBeNull();
  });
  it("four choices, none recommended", () => {
    const card = aeMasterCardOf(
      cardSchema([{ label: "A" }, { label: "B" }, { label: "C" }, { label: "D" }]),
    );
    expect(card?.choices).toHaveLength(4);
    expect(card?.choices.some((c) => c.recommended)).toBe(false);
  });
});

describe("aeMasterCardOf refuses", () => {
  const cases: [string, (card: Obj, schema: Obj) => void][] = [
    ["a version other than 1", (c) => void (c.v = 2)],
    ["another kind", (c) => void (c.kind = "queue")],
    ["a position as a float", (c) => void (c.position = 1.5)],
    ["a position past the total", (c) => void (c.position = 4)],
    ["a position below 1", (c) => void (c.position = 0)],
    ["a total as a string", (c) => void (c.total = "3")],
    ["a session id the app does not link", (c) => void ((c.session as Obj).id = "../x")],
    ["a null topic", (c) => void (c.topic = null)],
    ["a missing question", (c) => void delete c.question],
    [
      "no choices",
      (c, s) => {
        c.choices = [];
        enumOf(s).splice(0, 2);
      },
    ],
    [
      "five choices",
      (c, s) => {
        c.choices = [0, 1, 2, 3, 4].map((i) => ({
          value: `${i + 1}. x`,
          n: i + 1,
          label: "x",
          recommended: false,
        }));
        ((s.properties as Obj).choice as Obj).enum = [
          ...(c.choices as Obj[]).map((x) => x.value),
          "s",
          "t",
        ];
      },
    ],
    ["an enum with an extra value", (_c, s) => void enumOf(s).push("extra")],
    ["an enum that differs from a choice value", (_c, s) => void (enumOf(s)[0] = "1. Other")],
    ["a wrong choice number", (c) => void (choice(c, 1).n = 5)],
    [
      "a value that is not number, label and suffix",
      (c, s) => {
        choice(c, 1).value = "2. Add it now (the session recommends)";
        enumOf(s)[1] = "2. Add it now (the session recommends)";
      },
    ],
    [
      "two recommended choices",
      (c, s) => {
        choice(c, 1).recommended = true;
        choice(c, 1).value = "2. Add it now (the session recommends)";
        enumOf(s)[1] = "2. Add it now (the session recommends)";
      },
    ],
    ["skip not second to last in the enum", (_c, s) => void enumOf(s).reverse()],
    ["an over-long title", (c) => void ((c.session as Obj).title = "t".repeat(81))],
    ["an over-long topic", (c) => void (c.topic = "t".repeat(81))],
    ["an over-long question", (c) => void (c.question = "q".repeat(401))],
    [
      "an over-long label",
      (c, s) => {
        const long = "l".repeat(121);
        choice(c, 1).label = long;
        choice(c, 1).value = `2. ${long}`;
        enumOf(s)[1] = `2. ${long}`;
      },
    ],
    ["an over-long meaning", (c) => void (choice(c, 0).means = "m".repeat(201))],
    ["an over-long quote", (c) => void (c.quote = "q".repeat(241))],
    ["an over-long footer label", (c) => void ((c.stop as Obj).label = "s".repeat(41))],
    ["an unknown key in the card", (c) => void (c.extra = "x")],
    ["an unknown key in a choice", (c) => void (choice(c, 0).href = "https://x")],
    ["a recommended flag as a string", (c) => void (choice(c, 0).recommended = "true")],
  ];
  it.each(cases)("%s", (_name, edit) => {
    expect(aeMasterCardOf(changed(cardSchema(), edit))).toBeNull();
  });
  it("a schema with no card key, or no schema", () => {
    expect(aeMasterCardOf({ type: "object" })).toBeNull();
    expect(aeMasterCardOf(null)).toBeNull();
    expect(aeMasterCardOf(undefined)).toBeNull();
  });
  it("a schema whose choice field is not a string enum", () => {
    expect(
      aeMasterCardOf(changed(cardSchema(), (_c, s) => void ((s.properties as Obj).choice = {}))),
    ).toBeNull();
  });
});

describe("aeAnsweredLine", () => {
  const card = aeMasterCardOf(cardSchema())!;
  const pickOf = (value: string) => ({ action: "accept", content: { choice: value } });
  it("names a choice by its label, not its number, and only a pick is a pick", () => {
    expect(aeAnsweredLine(card, pickOf(card.choices[1].value))).toEqual({
      text: 'You picked "Add it now"',
      kind: "pick",
    });
  });
  it("says Skipped and Stopped here for the two fixed buttons", () => {
    expect(aeAnsweredLine(card, pickOf(card.skip.value))).toEqual({
      text: "Skipped",
      kind: "skip",
    });
    expect(aeAnsweredLine(card, pickOf(card.stop.value))).toEqual({
      text: "Stopped here",
      kind: "stop",
    });
  });
  it("does not claim an answer for a decline, a cancel, an expiry or a closure elsewhere", () => {
    expect(aeAnsweredLine(card, { action: "decline" }).text).toBe("Dismissed");
    expect(aeAnsweredLine(card, { action: "cancel" }).text).toBe("Dismissed");
    expect(aeAnsweredLine(card, { action: "auto_resolved", reason: "unanswered" })).toEqual({
      text: "Expired, not answered",
      kind: "expired",
    });
    expect(aeAnsweredLine(card, { action: "auto_resolved" })).toEqual({
      text: "Closed elsewhere",
      kind: "elsewhere",
    });
    expect(aeAnsweredLine(card, pickOf("not one of the values")).kind).toBe("elsewhere");
    expect(aeAnsweredLine(card, { action: "accept" }).kind).toBe("elsewhere");
  });
});
