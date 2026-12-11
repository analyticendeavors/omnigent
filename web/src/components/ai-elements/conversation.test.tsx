import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const stick = vi.hoisted(() => ({ isAtBottom: false, scrollToBottom: vi.fn() }));

vi.mock("use-stick-to-bottom", () => ({
  StickToBottom: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  useStickToBottomContext: () => stick,
}));

import { ConversationScrollButton } from "./conversation";

afterEach(() => {
  cleanup();
  stick.isAtBottom = false;
  stick.scrollToBottom.mockReset();
});

describe("ConversationScrollButton", () => {
  it("has an accessible name and a tooltip", () => {
    render(<ConversationScrollButton />);
    const button = screen.getByRole("button", { name: "Go to bottom" });
    expect(button.getAttribute("title")).toBe("Go to bottom");
  });

  it("renders as a filled 38px circle in the inverse page colours", () => {
    render(<ConversationScrollButton />);
    const button = screen.getByRole("button", { name: "Go to bottom" });
    const classes = button.className.split(/\s+/);
    for (const cls of [
      "bg-foreground",
      "text-background",
      "rounded-full",
      "size-[38px]",
      "bottom-8",
    ]) {
      expect(classes).toContain(cls);
    }
    // No translucent outline fill or border from the old outline variant.
    expect(classes).not.toContain("bg-background");
    expect(classes).not.toContain("border-border");
    expect(classes).not.toContain("size-7");
    expect(button.querySelector("svg")?.getAttribute("data-icon-size")).toBe("18");
  });

  it("scrolls to the bottom instantly on click", () => {
    render(<ConversationScrollButton />);
    fireEvent.click(screen.getByRole("button", { name: "Go to bottom" }));
    expect(stick.scrollToBottom).toHaveBeenCalledWith("instant");
  });

  it("is hidden when the transcript is already at the bottom", () => {
    stick.isAtBottom = true;
    render(<ConversationScrollButton />);
    expect(screen.queryByRole("button", { name: "Go to bottom" })).toBeNull();
  });
});
