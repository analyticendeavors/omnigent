import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

import { AE_WAITING_QUERY_KEY, type AeWaitingItem } from "@/lib/aeWaitingCards";
import { AeQueuedText } from "./AeQueuedAnswerChip";
import { AeYourMovePill } from "./AeYourMovePill";

const VOTE: AeWaitingItem = {
  id: "card_nav",
  kind: "vote",
  text: "Holiday navigation? Two layouts.",
  choices: [],
  pictures: [],
  session_id: "conv_a",
  session_title: "Drizzle search build",
  asked_at: 1,
  url: "/c/conv_a",
  tag: "holiday-nav",
};

function renderText(text: string, requiresRetry = false) {
  const client = new QueryClient();
  client.setQueryData(AE_WAITING_QUERY_KEY, { items: [VOTE], counts: {}, total: 1, degraded: [] });
  return render(
    <QueryClientProvider client={client}>
      <AeQueuedText message={{ queueId: "q_1", conversationId: "conv_a", text, requiresRetry }} />
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe("the queue's answer chip", () => {
  it("names the item a queued line answers and hides its marker", () => {
    renderText("Two rows (1B). [vote holiday-nav]");
    expect(screen.getByTestId("queued-message-answers")).toHaveTextContent(
      "answers: Holiday navigation vote",
    );
    expect(screen.getByText("Two rows (1B).")).toBeTruthy();
  });

  it("shows no chip for a plain line or a failed send", () => {
    renderText("just a note");
    expect(screen.queryByTestId("queued-message-answers")).toBeNull();
    cleanup();
    renderText("Two rows. [vote holiday-nav]", true);
    expect(screen.queryByTestId("queued-message-answers")).toBeNull();
  });
});

describe("the Your move pill", () => {
  it("counts the waiting items and hides at zero", () => {
    const onClick = vi.fn();
    const { rerender } = render(<AeYourMovePill count={3} open={false} onClick={onClick} />);
    const pill = screen.getByTestId("ae-your-move-pill");
    expect(pill).toHaveTextContent(/^Your move · 3$/);
    expect(pill).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(pill);
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(<AeYourMovePill count={0} open={false} onClick={onClick} />);
    expect(screen.queryByTestId("ae-your-move-pill")).toBeNull();
  });
});

describe("W10: the answer chip stays in its column on a phone", () => {
  it("truncates a long chip inside the words' column instead of keeping its full width", () => {
    renderText(`${"A long typed answer ".repeat(8)}[vote holiday-nav]`);
    const chip = screen.getByTestId("queued-message-answers");
    // A shrink-0, no-wrap chip kept its full width and ran under the row's icons.
    expect(chip.className).not.toMatch(/\bshrink-0\b/);
    expect(chip.className).not.toMatch(/\bwhitespace-nowrap\b/);
    expect(chip.className).toMatch(/\bmin-w-0\b/);
    expect(chip.className).toMatch(/\bmax-w-full\b/);
    expect(chip.className).toMatch(/\btruncate\b/);
    expect(chip).toHaveAttribute("title", "answers: Holiday navigation vote");
  });
});
