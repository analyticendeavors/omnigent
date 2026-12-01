import { describe, expect, it } from "vitest";
import { aeChoiceCardParts } from "./aeChoiceCard";

const field = { title: "Which one?" };

describe("aeChoiceCardParts", () => {
  it("strips the prefix only when the tool name names that server", () => {
    expect(aeChoiceCardParts("ae asks: Go?", "mcp:ae", field)).toMatchObject({
      server: "ae",
      question: "Go?",
    });
    const other = aeChoiceCardParts("ae asks: Go?", "mcp:other", field);
    expect(other.server).toBeNull();
    expect(other.question).toBe("ae asks: Go?");
    expect(aeChoiceCardParts("ae asks: Go?", "Bash", field).server).toBeNull();
  });

  it("splits a reading from its marker line", () => {
    const parts = aeChoiceCardParts("note line\n\nQuestion: Send it?", "mcp:ae", field);
    expect(parts).toEqual({ server: null, reading: "note line", question: "Send it?" });
  });

  it("shows a short one-line message whole as the question", () => {
    expect(aeChoiceCardParts("Continue?", undefined, field).reading).toBe("");
  });

  it("puts a long message with no marker in the reading, with the field title as question", () => {
    const long = "x".repeat(300);
    expect(aeChoiceCardParts(long, undefined, field)).toEqual({
      server: null,
      reading: long,
      question: "Which one?",
    });
  });

  it("uses a fixed question when the title repeats the message's end or is empty", () => {
    const long = `${"x".repeat(300)}\nWhich one?`;
    expect(aeChoiceCardParts(long, undefined, field).question).toBe("Choose one:");
    expect(aeChoiceCardParts(long, undefined, { title: "" }).question).toBe("Choose one:");
  });

  it("falls back to the field title when there is no message", () => {
    expect(aeChoiceCardParts("", undefined, field).question).toBe("Which one?");
  });
});
