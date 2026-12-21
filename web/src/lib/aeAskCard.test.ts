import { describe, expect, it } from "vitest";
import {
  aeAskAnsweredLine,
  aeAskCardOf,
  aeReadingShowable,
  AE_ASK_NOT_NOW,
} from "@/lib/aeMasterCard";
import codePoints from "@/lib/aeReadingCodePoints.json";
import { askSchema, changed, SESSION_ID, TYPED_PROP } from "@/lib/aeMasterCardFixture";

const walk = () => askSchema(undefined, { walk: true, session: true, waited: "2d 14h" });

describe("aeAskCardOf", () => {
  it("reads a walk ask about a session and a plain ask", () => {
    const card = aeAskCardOf(walk())!;
    expect(card.session).toEqual({ id: SESSION_ID, title: "Episode 4 redraw" });
    expect(card.waited).toBe("2d 14h");
    expect(card.choices[0]).toMatchObject({ label: "Hold for the thumbnail", recommended: true });
    expect(card.stop?.label).toBe("Stop, 8 more wait");
    expect(card.notNow).toBeNull();
    const plain = aeAskCardOf(
      askSchema([{ label: "Wait", means: "Hold the slot", recommended: true }, { label: "Park" }]),
    )!;
    expect(plain.notNow?.value).toBe(AE_ASK_NOT_NOW);
    expect(plain.skip).toBeNull();
    expect(plain.choices[0].means).toBe("Hold the slot");
  });

  const refusals: [
    string,
    (card: Record<string, unknown>, schema: Record<string, unknown>) => void,
  ][] = [
    ["a ref chip", (c) => void (c.ref = "7Q2K")],
    ["a place in the walk", (c) => void (c.position = 2)],
    ["an unknown key", (c) => void (c.topic = "x")],
    ["another version", (c) => void (c.v = 2)],
    ["the question kind", (c) => void (c.kind = "question")],
    ["an empty question", (c) => void (c.question = "")],
    ["a long question", (c) => void (c.question = "q".repeat(401))],
    [
      "a long label",
      (c) => void ((c.choices as Record<string, unknown>[])[0].label = "l".repeat(81)),
    ],
    [
      "a value that is not the label",
      (c) => void ((c.choices as Record<string, unknown>[])[1].value = "Other"),
    ],
    [
      "a numbered value",
      (c) => void ((c.choices as Record<string, unknown>[])[1].value = "1. Upload now"),
    ],
    [
      "a recommended choice that is not first",
      (c, schema) => {
        const rows = c.choices as Record<string, unknown>[];
        rows[0].recommended = false;
        rows[0].value = "Hold for the thumbnail";
        rows[1].recommended = true;
        rows[1].value = "Upload now (Recommended)";
        // Keep the enum in step, so only the not-first rule can refuse it.
        const props = schema.properties as { choice: { enum: string[] } };
        props.choice.enum[0] = "Hold for the thumbnail";
        props.choice.enum[1] = "Upload now (Recommended)";
      },
    ],
    [
      "a relay tile with a meaning",
      (c) => void ((c.choices as Record<string, unknown>[])[0].means = "x"),
    ],
    [
      "a relay that is not true",
      (c) => void ((c.choices as Record<string, unknown>[])[0].relay = 1),
    ],
    ["a bad session id", (c) => void (c.session = { id: "a/b", title: "x" })],
    ["a long title", (c) => void (c.session = { id: SESSION_ID, title: "t".repeat(81) })],
    [
      "a session id that carries a query",
      (c) => void (c.session = { id: `${SESSION_ID}?x`, title: "Episode 4 redraw" }),
    ],
    ["Skip without Stop", (c) => void delete c.stop],
    [
      "Not now beside a walk",
      (c) => void (c.notnow = { value: AE_ASK_NOT_NOW, label: AE_ASK_NOT_NOW }),
    ],
  ];
  it.each(refusals)("refuses %s", (_name, edit) => {
    expect(aeAskCardOf(changed(walk(), edit))).toBeNull();
  });

  it("refuses relay and waited without a session, waited outside a walk, a reworded Not now", () => {
    const rows = [{ label: "A", relay: true }, { label: "B" }];
    expect(aeAskCardOf(askSchema(rows))).toBeNull();
    expect(
      aeAskCardOf(askSchema(undefined, { walk: true, waited: "1h", session: false })),
    ).toBeNull();
    expect(aeAskCardOf(askSchema(undefined, { session: true, waited: "1h" }))).toBeNull();
    const reworded = changed(askSchema(), (c) => {
      c.notnow = { value: "Never mind", label: "Never mind" };
    });
    expect(aeAskCardOf(reworded)).toBeNull();
  });

  it("refuses an enum that disagrees with the card", () => {
    const schema = walk();
    const props = schema.properties as { choice: { enum: string[] } };
    props.choice.enum = [...props.choice.enum].reverse();
    expect(aeAskCardOf(schema)).toBeNull();
    props.choice.enum = props.choice.enum.slice(1);
    expect(aeAskCardOf(schema)).toBeNull();
  });

  it("refuses five choices, none, and a card with no key", () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ label: `L${i}` }));
    expect(aeAskCardOf(askSchema(many))).toBeNull();
    expect(aeAskCardOf(askSchema([]))).toBeNull();
    expect(aeAskCardOf({ type: "object" })).toBeNull();
    expect(aeAskCardOf(null)).toBeNull();
  });
});

describe("aeAskAnsweredLine", () => {
  const card = aeAskCardOf(walk())!;
  const plain = aeAskCardOf(askSchema([{ label: "Wait" }, { label: "Park" }]))!;
  const line = (c: typeof card, action: string, choice?: string, reason?: string) =>
    aeAskAnsweredLine(c, { action, reason, content: choice ? { choice } : null }).text;
  it("never says sent", () => {
    expect(line(card, "accept", "Hold for the thumbnail (Recommended)")).toBe(
      'You picked "Hold for the thumbnail"',
    );
    expect(line(card, "accept", card.skip!.value)).toBe("Skipped");
    expect(line(card, "accept", card.stop!.value)).toBe("Stopped here");
    expect(line(plain, "accept", AE_ASK_NOT_NOW)).toBe("Not now");
    expect(line(card, "decline")).toBe("Dismissed");
    expect(line(card, "auto_resolved", undefined, "unanswered")).toBe("Expired, not answered");
    expect(line(card, "auto_resolved")).toBe("Closed elsewhere");
    expect(line(card, "accept", "something else")).toBe("Closed elsewhere");
  });
});

describe("aeAskCardOf reading", () => {
  const withReading = (reading: unknown) =>
    askSchema(undefined, { session: true, extra: { reading } });
  it("returns the reading, or null when there is none", () => {
    expect(aeAskCardOf(withReading("A | B\n---|---\n1 | 2"))?.reading).toBe(
      "A | B\n---|---\n1 | 2",
    );
    expect(aeAskCardOf(askSchema(undefined, { session: true }))?.reading).toBeNull();
  });
  it.each([
    ["empty", ""],
    ["a number", 12],
    ["null", null],
  ])("refuses %s", (_name, value) => {
    expect(aeAskCardOf(withReading(value))).toBeNull();
  });
  it("counts the cap in code points", () => {
    expect(aeAskCardOf(withReading("\u{1F600}".repeat(4000)))).not.toBeNull();
    expect(aeAskCardOf(withReading("\u{1F600}".repeat(4001)))).toBeNull();
  });
  it.each(codePoints.refused)("refuses U+%i in a reading", (point) => {
    expect(aeAskCardOf(withReading(`see${String.fromCodePoint(point)}this`))).toBeNull();
    expect(aeReadingShowable(`see${String.fromCodePoint(point)}this`)).toBe(false);
  });
});

describe("aeAskCardOf typed answer (2026-12-21)", () => {
  interface Fields {
    properties: Record<string, unknown>;
    required?: unknown;
  }
  const typed = (edit: (schema: Fields) => void = () => undefined) =>
    changed(askSchema(undefined, { walk: true, session: true, typed: true }), (_card, schema) =>
      edit(schema as unknown as Fields),
    );

  it("says whether the pop-up takes typed words", () => {
    expect(aeAskCardOf(typed())?.typed).toBe(true);
    expect(aeAskCardOf(walk())?.typed).toBe(false);
    expect(aeAskCardOf(typed((s) => void (s.required = [])))?.typed).toBe(true);
  });

  it.each<[string, (schema: Fields) => void]>([
    ["listed values", (s) => void (s.properties.typed_answer = { ...TYPED_PROP, enum: ["a"] })],
    ["a shorter cap", (s) => void (s.properties.typed_answer = { ...TYPED_PROP, maxLength: 2 })],
    ["a longer cap", (s) => void (s.properties.typed_answer = { ...TYPED_PROP, maxLength: 9000 })],
    ["no cap", (s) => void (s.properties.typed_answer = { type: "string", title: "Or type" })],
    ["a oneOf", (s) => void (s.properties.typed_answer = { ...TYPED_PROP, oneOf: [] })],
    ["a pattern", (s) => void (s.properties.typed_answer = { ...TYPED_PROP, pattern: "^a$" })],
    ["a default", (s) => void (s.properties.typed_answer = { ...TYPED_PROP, default: "yes" })],
    ["another type", (s) => void (s.properties.typed_answer = { ...TYPED_PROP, type: "number" })],
    ["no object", (s) => void (s.properties.typed_answer = "words")],
    ["a required choice", (s) => void (s.required = ["choice"])],
    ["a required typed field", (s) => void (s.required = ["typed_answer"])],
    ["a third field", (s) => void (s.properties.note = TYPED_PROP)],
    [
      "another name",
      (s) => {
        delete s.properties.typed_answer;
        s.properties.note = TYPED_PROP;
      },
    ],
  ])("refuses a typed field with %s", (_name, edit) => {
    expect(aeAskCardOf(typed(edit))).toBeNull();
  });

  it("says what was typed on the answered line, only for a card that takes words", () => {
    const words = { action: "accept", content: { typed_answer: " Hold until Friday " } };
    expect(aeAskAnsweredLine(aeAskCardOf(typed())!, words)).toEqual({
      text: "You typed: Hold until Friday",
      kind: "pick",
    });
    expect(aeAskAnsweredLine(aeAskCardOf(walk())!, words).text).toBe("Closed elsewhere");
  });

  it("does not show typed words that came with a value the card never offered", () => {
    const both = { action: "accept", content: { choice: "Other", typed_answer: "Friday" } };
    expect(aeAskAnsweredLine(aeAskCardOf(typed())!, both).text).toBe("Closed elsewhere");
  });

  it("names neither when an offered pick came with words, as the tool refuses both", () => {
    const card = aeAskCardOf(typed())!;
    for (const choice of ["Upload now", card.stop!.value]) {
      const both = { action: "accept", content: { choice, typed_answer: "Wait" } };
      expect(aeAskAnsweredLine(card, both).text).toBe("Closed elsewhere");
    }
    const blank = { action: "accept", content: { choice: "Upload now", typed_answer: " " } };
    expect(aeAskAnsweredLine(card, blank).text).toBe('You picked "Upload now"');
  });

  it("names the recommended choice from its bare label, which the tool accepts", () => {
    const card = aeAskCardOf(typed())!;
    const first = card.choices.find((c) => c.recommended)!;
    expect(first.value).toBe(`${first.label} (Recommended)`);
    const bare = { action: "accept", content: { choice: first.label } };
    expect(aeAskAnsweredLine(card, bare)).toEqual({
      text: `You picked "${first.label}"`,
      kind: "pick",
    });
  });
});
