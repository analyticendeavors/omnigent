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
    expect(parts).toMatchObject({ server: null, reading: "note line", question: "Send it?" });
  });

  it("shows a short one-line message whole as the question", () => {
    expect(aeChoiceCardParts("Continue?", undefined, field).reading).toBe("");
  });

  it("puts a long message with no marker in the reading, with the field title as question", () => {
    const long = "x".repeat(300);
    expect(aeChoiceCardParts(long, undefined, field)).toMatchObject({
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

  it("ignores a marker whose question is over the cap; a split question joins its lines", () => {
    const long = `note\nQuestion: ${"x".repeat(6000)}`;
    const parts = aeChoiceCardParts(long, "mcp:ae", field);
    expect(parts.reading).toBe(long);
    expect(parts.question).toBe("Which one?");
    const multi = aeChoiceCardParts("note\nQuestion: a\nb", "mcp:ae", field);
    expect(multi.reading).toBe("note");
    expect(multi.question).toBe("a b");
  });

  it("puts a title over 240 characters in the reading and asks Choose one:", () => {
    const title = "t".repeat(300);
    const parts = aeChoiceCardParts("Go?", undefined, { title });
    expect(parts.question).toBe("Go?");
    const none = aeChoiceCardParts("", undefined, { title });
    expect(none.question).toBe("Choose one:");
    expect(none.reading).toBe(title);
  });

  it("never adds a title that is the message itself to the reading, and marks it shown", () => {
    const text = `${"n".repeat(300)}\n\nQuestion: Build it?`;
    const parts = aeChoiceCardParts(`ae asks: ${text}`, "mcp:ae", { title: text });
    expect(parts).toMatchObject({
      reading: "n".repeat(300),
      question: "Build it?",
      titleShown: true,
    });
    const short = aeChoiceCardParts("note\nQuestion: Go?", "mcp:ae", {
      title: "note\nQuestion: Go?",
    });
    expect(short).toMatchObject({ reading: "note", question: "Go?", titleShown: true });
    expect(aeChoiceCardParts("Go?", undefined, field).titleShown).toBe(false);
    expect(aeChoiceCardParts("Go?", undefined, { title: "t".repeat(300) }).titleShown).toBe(true);
  });

  it("moves a long field description into the reading", () => {
    const description = "d".repeat(6000);
    const parts = aeChoiceCardParts("note\n\nQuestion: Go?", "mcp:ae", { ...field, description });
    expect(parts.descriptionInReading).toBe(true);
    expect(parts.reading).toBe(`note\n\n${description}`);
    expect(aeChoiceCardParts("Go?", undefined, { ...field, description: "short" })).toMatchObject({
      descriptionInReading: false,
      reading: "",
    });
  });

  it("honours the marker only for AE's own server or a non-MCP card", () => {
    const msg = "other asks: tool arg\nQuestion: X";
    const other = aeChoiceCardParts(msg, "mcp:other", field);
    expect(other.reading).toContain("Question: X");
    expect(other.question).toBe("Which one?");
    expect(aeChoiceCardParts("a\nQuestion: X", "mcp:ae", field).question).toBe("X");
    expect(aeChoiceCardParts("a\nQuestion: X", undefined, field).question).toBe("X");
  });

  it("treats a bare `mcp:` tool name as another server", () => {
    const parts = aeChoiceCardParts(" asks: a\nQuestion: X", "mcp:", field);
    expect(parts.server).toBeNull();
    expect(parts.question).toBe("Which one?");
  });
});
