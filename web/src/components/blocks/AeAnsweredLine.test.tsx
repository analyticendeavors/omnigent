import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AeAnsweredLine } from "./AeAnsweredLine";

describe("AeAnsweredLine", () => {
  it("cuts the question with a title holding the whole text, and toggles the reading", () => {
    render(
      <AeAnsweredLine icon={<i />} question="Q?" answer="Yes" reading="the note" plainReading />,
    );
    expect(screen.getByTitle("Q?").className).toContain("truncate");
    expect(screen.queryByTestId("ask-user-question-reading")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show what you read" }));
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain("the note");
    fireEvent.click(screen.getByRole("button", { name: "Hide what you read" }));
    expect(screen.queryByTestId("ask-user-question-reading")).toBeNull();
  });

  it("has no toggle without a reading", () => {
    render(<AeAnsweredLine icon={<i />} answer="Yes" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("cuts a long policy tag to 30% of the row with the whole text in its title", () => {
    render(<AeAnsweredLine icon={<i />} answer="Yes" tag="a very long policy label" />);
    const tag = screen.getByTitle("a very long policy label");
    expect(tag.className).toContain("truncate");
    expect(tag.className).toContain("max-w-[30%]");
  });
});
