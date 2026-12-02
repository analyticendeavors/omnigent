import { describe, expect, it } from "vitest";
import { aeAnsweredLine, aeMasterCardOf, aeReadingShowable } from "./aeMasterCard";
import codePoints from "./aeReadingCodePoints.json";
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

describe("aeMasterCardOf reading", () => {
  const withReading = (reading: unknown, extra: Obj = {}) =>
    changed(cardSchema(), (card) => {
      delete card.has_reading;
      card.reading = reading;
      Object.assign(card, extra);
    });
  it("returns a reading and no note", () => {
    const card = aeMasterCardOf(withReading("Two fixes:\nA\tb"));
    expect(card?.reading).toBe("Two fixes:\nA\tb");
    expect(card?.hasReading).toBe(false);
  });
  it("is null when the card carries none", () => {
    expect(aeMasterCardOf(cardSchema())?.reading).toBeNull();
  });
  it("refuses a card with both a reading and the note flag", () => {
    expect(aeMasterCardOf(withReading("x", { has_reading: true }))).toBeNull();
  });
  it.each([
    ["empty", ""],
    ["a number", 12],
    ["null", null],
  ])("refuses %s", (_name, value) => {
    expect(aeMasterCardOf(withReading(value))).toBeNull();
  });
  it("counts the cap in code points", () => {
    expect(aeMasterCardOf(withReading("\u{1F600}".repeat(4000)))).not.toBeNull();
    expect(aeMasterCardOf(withReading("\u{1F600}".repeat(4001)))).toBeNull();
  });
  it.each(codePoints.refused)("refuses U+%i in a reading", (point) => {
    expect(aeReadingShowable(`see${String.fromCodePoint(point)}this`)).toBe(false);
    expect(aeMasterCardOf(withReading(`see${String.fromCodePoint(point)}this`))).toBeNull();
  });
  it.each(codePoints.allowed)("allows U+%i in a reading", (point) => {
    expect(aeReadingShowable(`see${String.fromCodePoint(point)}this`)).toBe(true);
  });
  it.each(codePoints.refusedStrings)("refuses the string %j in a reading", (value) => {
    expect(aeReadingShowable(value)).toBe(false);
  });
  it.each(codePoints.allowedStrings)("allows the string %j in a reading", (value) => {
    expect(aeReadingShowable(value)).toBe(true);
  });
});

describe("aeMasterCardOf reading_format (2026-12-02)", () => {
  const withFormat = (extra: Obj, reading: string | null = "**Plan**\n\n- one") =>
    changed(cardSchema(), (card) => {
      delete card.has_reading;
      if (reading !== null) card.reading = reading;
      Object.assign(card, extra);
    });
  it("reads the one value the server sets", () => {
    const card = aeMasterCardOf(withFormat({ reading_format: "markdown" }));
    expect(card?.readingFormatted).toBe(true);
  });
  it("draws plain when the key is absent (an older server)", () => {
    expect(aeMasterCardOf(withFormat({}))?.readingFormatted).toBe(false);
  });
  it.each(["html", "Markdown", "", true, 1, null])("refuses the value %j", (value) => {
    expect(aeMasterCardOf(withFormat({ reading_format: value }))).toBeNull();
  });
  it("refuses reading_format without a reading", () => {
    expect(aeMasterCardOf(withFormat({ reading_format: "markdown" }, null))).toBeNull();
  });
  it("refuses reading_format together with has_reading", () => {
    expect(
      aeMasterCardOf(withFormat({ reading_format: "markdown", has_reading: true })),
    ).toBeNull();
  });
  it.each(codePoints.formattedRefused)("draws %j plain even with the flag set", (text) => {
    const card = aeMasterCardOf(withFormat({ reading_format: "markdown" }, text.slice(0, 4000)));
    expect(card?.readingFormatted ?? false).toBe(false);
  });
});
