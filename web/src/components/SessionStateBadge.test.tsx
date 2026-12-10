import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SessionStateBadge } from "./SessionStateBadge";
import type { SessionState } from "@/hooks/useSessionState";

function renderBadge(state: SessionState) {
  return render(
    <TooltipProvider>
      <SessionStateBadge state={state} />
    </TooltipProvider>,
  );
}

afterEach(cleanup);

describe("SessionStateBadge — per-state rendering", () => {
  it("renders awaiting as a 20px speech-bubble marker with a count-aware accessible label", () => {
    renderBadge({ kind: "awaiting", count: 3 });
    const badge = screen.getByTestId("session-state-badge");
    expect(badge).toHaveAttribute("data-state", "awaiting");
    expect(badge).toHaveAttribute("aria-label", "3 approval prompts waiting");
    // A round pink marker in place of the 104px "Needs response" pill, so the
    // title keeps its room; the wording lives in the tooltip and label.
    const marker = within(badge).getByTestId("ae-awaiting-marker");
    expect(marker).toHaveClass("size-5", "rounded-full", "bg-brand-accent/20", "text-brand-accent");
    expect(marker.querySelector("svg")).toHaveClass("size-3!");
    expect(badge).not.toHaveTextContent("Needs response");
  });

  it("keeps the awaiting tooltip text unchanged", async () => {
    renderBadge({ kind: "awaiting", count: 2, cards: 1 });
    const badge = screen.getByTestId("session-state-badge");
    // The bubble has no words, so a keyboard user Tabs to it and the tooltip opens.
    expect(badge).toHaveAttribute("tabindex", "0");
    expect(badge).toHaveClass("focus-visible:ring-2");
    await userEvent.tab();
    expect(badge).toHaveFocus();
    const tips = await screen.findAllByText("2 approval prompts and 1 question waiting");
    expect(tips.length).toBeGreaterThan(0);
  });

  it("uses singular wording when only one prompt is pending", () => {
    renderBadge({ kind: "awaiting", count: 1 });
    expect(screen.getByTestId("session-state-badge")).toHaveAttribute(
      "aria-label",
      "1 approval prompt waiting",
    );
  });

  it("names open question cards beside pop-ups in the same tag", () => {
    renderBadge({ kind: "awaiting", count: 0, cards: 1 });
    const badge = screen.getByTestId("session-state-badge");
    expect(badge).toHaveAttribute("aria-label", "1 question waiting");
    expect(within(badge).getByTestId("ae-awaiting-marker")).toBeInTheDocument();
    cleanup();
    renderBadge({ kind: "awaiting", count: 2, cards: 3 });
    expect(screen.getByTestId("session-state-badge")).toHaveAttribute(
      "aria-label",
      "2 approval prompts and 3 questions waiting",
    );
  });

  it("renders running with a spinning grey spinner", () => {
    const { container } = renderBadge({ kind: "running" });
    const badge = screen.getByTestId("session-state-badge");
    expect(badge).toHaveAttribute("data-state", "running");
    // The running indicator is a grey spinner; a missing spinner
    // (or the old success-tone dot grid) means it regressed.
    const spinner = container.querySelector('[data-testid="running-dot"]');
    expect(spinner).not.toBeNull();
    expect(spinner?.getAttribute("class")).toContain("animate-spin");
    expect(spinner?.getAttribute("class")).toContain("text-muted-foreground");
    expect(spinner?.getAttribute("class")).toContain("size-3");
    expect(container.querySelector(".bg-success")).toBeNull();
  });

  it("renders starting with the same spinner as running and its own label", () => {
    const { container } = renderBadge({ kind: "starting" });
    const badge = screen.getByTestId("session-state-badge");
    expect(badge).toHaveAttribute("data-state", "starting");
    expect(badge).toHaveAttribute("aria-label", "Session starting up");
    const spinner = container.querySelector('[data-testid="running-dot"]');
    expect(spinner).not.toBeNull();
    expect(spinner?.getAttribute("class")).toContain("animate-spin");
  });

  it("renders unseen messages as a solid (non-pulsing) brand-pink dot", () => {
    const { container } = renderBadge({ kind: "unseen" });
    const badge = screen.getByTestId("session-state-badge");
    expect(badge).toHaveAttribute("aria-label", "New messages");
    expect(badge).toHaveAttribute("data-state", "unseen");
    // Unread reuses the brand-pink token but stays static; the pulsing
    // variant (running-pulse-dot) is reserved for the running state.
    const dot = container.querySelector(".bg-brand-accent");
    expect(dot).not.toBeNull();
    expect(dot?.getAttribute("class")).toContain("size-1.5");
    expect(dot?.getAttribute("class")).not.toContain("running-pulse-dot");
    expect(container.querySelector(".bg-info")).toBeNull();
  });

  it("renders a static CircleAlert in the same destructive color as error text", () => {
    const { container } = renderBadge({ kind: "error" });
    const badge = screen.getByRole("img", { name: "Latest message is an error" });
    expect(badge).toHaveAttribute("data-state", "error");
    const icon = container.querySelector("svg.lucide-circle-alert");
    expect(icon).toHaveClass("size-3.5", "shrink-0", "text-destructive");
    expect(icon).toHaveAttribute("aria-hidden", "true");
    expect(icon).not.toHaveClass("animate-spin", "animate-pulse", "text-brand-accent");
  });

  it("renders a host disconnect as a neutral outline dot", () => {
    const { container } = renderBadge({ kind: "disconnected" });
    const badge = screen.getByRole("img", { name: "Host disconnected" });
    expect(badge).toHaveAttribute("data-state", "disconnected");
    expect(container.querySelector("svg")).toBeNull();
    expect(badge.firstElementChild).toHaveClass(
      "size-2",
      "rounded-full",
      "border",
      "border-muted-foreground",
    );
  });
});
