import { describe, expect, it } from "vitest";
import { parseAePairNote } from "@/lib/aePairNote";

const head = (title = "Release", id = "0123abcd") =>
  `Note from the chat "${title}" (/c/${id}), not from the user:`;

describe("parseAePairNote", () => {
  it("reads the title, the id and the words", () => {
    expect(parseAePairNote(`${head()}\n\nMerged.\n\nGo on.`)).toEqual({
      title: "Release",
      id: "0123abcd",
      words: "Merged.\n\nGo on.",
    });
    expect(parseAePairNote(`${head("A (b) c", "conv_0123-x")}\n\nHi`)?.id).toBe("conv_0123-x");
  });

  it("leaves every other text alone", () => {
    for (const text of [
      "Merged.",
      head(),
      `${head()}\n\n  `,
      `${head()}\nMerged.`,
      `${head()} Merged.\n\nMore`,
      `Hi\n${head()}\n\nMerged.`,
      `> ${head()}\n\nMerged.`,
      `${head("")}\n\nMerged.`,
      `${head('a" b')}\n\nMerged.`,
      `${head("Release", "a/b")}\n\nMerged.`,
      `${head().replace("not from the user", "from the user")}\n\nMerged.`,
    ]) {
      expect(parseAePairNote(text), text).toBeNull();
    }
  });
});
