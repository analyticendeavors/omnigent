import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { AeLeadNoteView } from "@/components/blocks/AeLeadNote";
import type { AeLeadNoteItem } from "@/lib/aeLeadNote";
import { BubbleView } from "@/pages/ChatPage";

afterEach(cleanup);

const REPORT: AeLeadNoteItem = {
  kind: "report",
  childId: "conv_child",
  role: "Builder",
  title: "speaker notes saved",
  shells: 0,
  body: "Notes saved. See [PR 727](https://github.com/o/r/pull/727).",
  trimmed: false,
};

function renderItems(items: AeLeadNoteItem[]) {
  return render(
    <MemoryRouter initialEntries={["/c/parent?file=README.md&debug=1"]}>
      <AeLeadNoteView items={items} />
    </MemoryRouter>,
  );
}

describe("AeLeadNoteView", () => {
  it("shows one closed row per report with no body", () => {
    renderItems([REPORT]);
    const button = screen.getByRole("button");
    expect(button).toHaveTextContent("Builder finished: speaker notes saved");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("ae-lead-note-body")).not.toBeInTheDocument();
  });

  it("opens to the report with live links and the child chat link", () => {
    renderItems([REPORT]);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("ae-lead-note-body")).toHaveTextContent("Notes saved.");
    expect(screen.getByRole("link", { name: "PR 727" })).toHaveAttribute(
      "href",
      "https://github.com/o/r/pull/727",
    );
    expect(screen.getByRole("link", { name: /Open Builder chat/ })).toHaveAttribute(
      "href",
      "/c/conv_child?debug=1",
    );
  });

  it("says paused with the running job count when shells still run", () => {
    renderItems([{ ...REPORT, shells: 2 }]);
    expect(screen.getByRole("button")).toHaveTextContent(
      "Builder paused: speaker notes saved · 2 background jobs running",
    );
  });

  it("draws merge, check-in and notice rows without a chevron", () => {
    renderItems([
      { kind: "merge", number: 726, title: "Deck notes", merged: true, url: "https://x" },
      { kind: "checkin" },
      { kind: "notice", childId: "n1", role: "Builder", title: "noisy", shells: 0 },
    ]);
    const rows = screen.getAllByTestId("ae-lead-note-row");
    expect(rows.map((row) => row.textContent)).toEqual([
      "PR #726 merged: Deck notes",
      "Check-in timer fired",
      "Builder reports paused for an hour",
    ]);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("BubbleView with a server note", () => {
  function renderText(text: string) {
    return render(
      <MemoryRouter initialEntries={["/c/parent"]}>
        <BubbleView
          bubble={{ kind: "user", itemId: "u1", content: [{ type: "input_text", text }] }}
        />
      </MemoryRouter>,
    );
  }

  it("swaps a check-in for a quiet row", () => {
    renderText("Check-in: run your check-in now.");
    expect(screen.getByTestId("ae-lead-note-row")).toHaveTextContent("Check-in timer fired");
    expect(screen.queryByTestId("message-bubble")).not.toBeInTheDocument();
  });

  it("keeps typed look-alike text as a user bubble", () => {
    renderText("Child report: hi");
    expect(screen.getByTestId("message-bubble")).toBeInTheDocument();
    expect(screen.queryByTestId("ae-lead-note")).not.toBeInTheDocument();
  });
});
