import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { aeAwayNoteOf } from "@/lib/aeAwayNote";
import { AeAwayNoteCard } from "./AeAwayNoteCard";

const note = aeAwayNoteOf({
  v: 1,
  kind: "away",
  at: "08:00",
  total: 2,
  done: 2,
  refused: 0,
  rows: [
    { action: "merge", target: "https://github.com/o/r/pull/1", result: "merged" },
    { action: "merged-unchecked-head", target: "https://github.com/o/r/pull/2", result: "" },
  ],
  more: 0,
})!;

afterEach(cleanup);

describe("AeAwayNoteCard", () => {
  it("heads the card with done and refused, and words an unchecked merged head", () => {
    render(<AeAwayNoteCard note={note} />);
    expect(screen.getByRole("group", { name: "While you were away: 2 done" })).toBeTruthy();
    const line = screen.getByText("Merged, but the merged head was not the one checked");
    expect(line.closest("li")?.textContent).toContain("https://github.com/o/r/pull/2");
    expect(screen.queryByText("merged-unchecked-head")).toBeNull();
  });
});
