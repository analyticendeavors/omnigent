import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

import { authenticatedFetch } from "@/lib/identity";
import { AeActionDock } from "@/components/AeActionDock";
import { AeProgressBar, AeProgressMark } from "@/components/aeProgress/AeProgressMarks";
import {
  AE_PROGRESS_CHILD_SAMPLE,
  AE_PROGRESS_NEEDS_YOU_SAMPLE,
  AE_PROGRESS_NO_RECORD_SAMPLE,
  AE_PROGRESS_SAMPLE,
  AE_PROGRESS_SAMPLE_NOW_MS,
  AE_PROGRESS_UNKNOWN_SAMPLE,
  AE_PROGRESS_WAIT_AHEAD_SAMPLE,
} from "./aeProgressSample";

const fetched = vi.mocked(authenticatedFetch);

function setup(answer: object | null) {
  fetched.mockImplementation(async (input) => {
    if (String(input).includes("conv_builder")) return Response.json(AE_PROGRESS_CHILD_SAMPLE);
    return answer ? Response.json(answer) : new Response("{}", { status: 404 });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AeActionDock sessionId="conv_progress_track" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const track = () => screen.findByTestId("ae-progress-track");
async function openSheet() {
  fireEvent.click(await track());
  return screen.findByRole("region", { name: "Progress timeline" });
}
const rowOf = (name: string) => within(screen.getByText(name).closest("li")!);

beforeEach(() => {
  fetched.mockReset();
  // The sample's clock is today, so no time on the page carries a weekday.
  vi.spyOn(Date, "now").mockReturnValue(AE_PROGRESS_SAMPLE_NOW_MS);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("progress track", () => {
  it("shows the dots, the count, the running step and the finish", async () => {
    setup(AE_PROGRESS_SAMPLE);
    const row = await track();
    expect(row).toHaveTextContent("2 of 7");
    expect(row).toHaveTextContent("Now: Button and menu built");
    // The raw text, as a screen reader or a copy gets it.
    expect(row.textContent).toMatch(/2 of 7 · Now: Button and menu built · \+1 more about /);
    expect(screen.getByTestId("ae-progress-finish")).toHaveTextContent(/^about /);
    expect(
      screen.getByTestId("ae-progress-dots").querySelectorAll("[data-state-mark]"),
    ).toHaveLength(7);
    expect(row).toHaveAccessibleName(/^Progress: 2 of 7 done, about .*\. Open the timeline$/);
    expect(row).toHaveAttribute("type", "button");
    expect(row).toHaveAttribute("aria-expanded", "false");
  });

  it.each([
    [12, "ae-progress-dots", "ae-progress-bar"],
    [13, "ae-progress-bar", "ae-progress-dots"],
  ])("draws %i counted steps as %s", async (count, drawn, absent) => {
    const ask = AE_PROGRESS_SAMPLE.asks[0]!;
    const checkpoints = Array.from({ length: count }, (_, i) => ({
      ...ask.checkpoints[0]!,
      id: `m${i}`,
    }));
    setup({
      ...AE_PROGRESS_SAMPLE,
      counts: { done: count, running: 0, total: count },
      asks: [{ ...ask, checkpoints }],
    });
    await track();
    expect(screen.getByTestId(drawn)).toBeInTheDocument();
    expect(screen.queryByTestId(absent)).toBeNull();
  });

  it.each([
    ["no finish", null, "@max-[186px]:hidden"],
    ["a finish", AE_PROGRESS_SAMPLE.finish_at, "@max-[294px]:hidden"],
  ])("hides twelve dots by the row's own width with %s", async (_label, finishAt, rule) => {
    const ask = AE_PROGRESS_SAMPLE.asks[0]!;
    const checkpoints = Array.from({ length: 12 }, (_, i) => ({
      ...ask.checkpoints[0]!,
      id: `m${i}`,
    }));
    setup({
      ...AE_PROGRESS_SAMPLE,
      finish_at: finishAt,
      counts: { done: 10, running: 0, total: 12 },
      asks: [{ ...ask, checkpoints }],
    });
    await track();
    expect(screen.getByTestId("ae-progress-dots").className).toContain(rule);
  });

  it("sizes the dots strip to its dots: a max width and short connectors", async () => {
    setup(AE_PROGRESS_SAMPLE);
    await track();
    const strip = screen.getByTestId("ae-progress-dots");
    expect(strip.className).toContain("max-w-35");
    expect(strip.className).not.toMatch(/(^| )w-35/);
    expect(strip.querySelector(".w-4")).not.toBeNull();
  });

  it("draws a bar past twelve steps, with no finish once a wait is reached", async () => {
    const ask = AE_PROGRESS_SAMPLE.asks[0]!;
    const many = Array.from({ length: 13 }, (_, i) => ({ ...ask.checkpoints[0], id: `m${i}` }));
    const asks = [{ ...ask, checkpoints: many }];
    setup({ ...AE_PROGRESS_SAMPLE, waits_on_user: true, finish_at: null, asks });
    await track();
    expect(screen.queryByTestId("ae-progress-dots")).toBeNull();
    expect(screen.getByTestId("ae-progress-bar").children).toHaveLength(13);
    expect(screen.queryByTestId("ae-progress-finish")).toBeNull();
  });

  it("keeps the clock time while the wait on the user is ahead", async () => {
    setup(AE_PROGRESS_WAIT_AHEAD_SAMPLE);
    const row = await track();
    const finish = screen.getByTestId("ae-progress-finish");
    expect(finish).toHaveTextContent(/^about /);
    expect(finish).toHaveClass("font-semibold");
    expect(finish).not.toHaveClass("text-amber-700");
    expect(row).toHaveAccessibleName(/, about .*\. Open the timeline$/);
    const sheet = await openSheet();
    const header = within(sheet).getByRole("heading", { level: 3 }).nextElementSibling;
    expect(header).toHaveTextContent(/^about /);
    expect(header).toHaveClass("text-muted-foreground");
    expect(rowOf("Your Merge click").getByText("yours")).toBeInTheDocument();
  });

  it("draws no time cell on a done step with no end time", async () => {
    const [ask, ...rest] = AE_PROGRESS_SAMPLE.asks;
    const [first, ...others] = ask!.checkpoints;
    setup({
      ...AE_PROGRESS_SAMPLE,
      asks: [{ ...ask!, checkpoints: [{ ...first!, ended_at: null }, ...others] }, ...rest],
    });
    await openSheet();
    const row = screen.getByText(first!.name).closest("li")!;
    expect(within(row).getByRole("img", { name: "Done" })).toBeInTheDocument();
    expect(within(row).queryByTestId("ae-progress-time")).toBeNull();
    expect(screen.getByText(first!.name).parentElement).toHaveClass("col-span-2");
  });

  it("never says it needs the user once the wait is reached", async () => {
    setup(AE_PROGRESS_NEEDS_YOU_SAMPLE);
    const row = await track();
    const amber = ["text-amber-700", "dark:text-amber-400"] as const;
    expect(screen.queryByTestId("ae-progress-finish")).toBeNull();
    expect(row).toHaveAccessibleName("Progress: 2 of 7 done. Open the timeline");
    expect(row.textContent).not.toMatch(/needs you/i);
    const sheet = await openSheet();
    expect(sheet.textContent).not.toMatch(/needs you|clock stops here/i);
    expect(within(sheet).getByRole("heading", { level: 3 }).nextElementSibling).toBeNull();
    const yours = rowOf("Your Merge click").getByText("yours");
    expect(yours).toHaveClass("text-muted-foreground/70");
    expect(yours).not.toHaveClass(...amber);
    expect(within(sheet).getByText("+10 min")).toHaveClass(...amber);
    expect(within(sheet).getByText(/^Finish moved from/)).toHaveClass(...amber);
    const stale = within(sheet).getByText(/^New message at/, {
      selector: "[class~='text-amber-700']",
    });
    expect(stale).toHaveClass(...amber);
  });

  it("draws the user's own step exactly like a next step", () => {
    const { container } = render(
      <>
        <AeProgressMark state="next" />
        <AeProgressMark state="needs_you" />
        <AeProgressBar segments={["next", "needs_you"]} />
      </>,
    );
    const [next, yours] = container.querySelectorAll("[data-state-mark]");
    expect(yours!.className).toBe(next!.className);
    expect(yours!.innerHTML).toBe(next!.innerHTML);
    const [nextBar, yourBar] = container.querySelectorAll("[data-segment]");
    expect(yourBar!.className).toBe(nextBar!.className);
  });

  it("says the finish is unknown, on the track and in the sheet", async () => {
    setup(AE_PROGRESS_UNKNOWN_SAMPLE);
    await track();
    const finish = screen.getByTestId("ae-progress-finish");
    expect(finish).toHaveTextContent("finish unknown");
    expect(finish).toHaveClass("text-muted-foreground");
    const sheet = await openSheet();
    expect(sheet).toHaveTextContent(
      "Finish unknown: no measured time yet for Three reviews and fixes",
    );
    expect(rowOf("Three reviews and fixes").getByText("unknown")).toBeInTheDocument();
    expect(rowOf("Date format setting").getAllByText(/min in$/)).not.toHaveLength(0);
  });

  it.each([
    ["no view", null],
    ["no record and no rows", { has_record: false, rows: [] }],
    ["no record, whatever rows the server built", AE_PROGRESS_NO_RECORD_SAMPLE],
  ])("draws nothing with %s", async (_what, answer) => {
    const { container } = setup(answer);
    await waitFor(() => expect(fetched).toHaveBeenCalled());
    await new Promise((done) => {
      setTimeout(done, 20);
    });
    expect(container).toBeEmptyDOMElement();
  });
});

describe("progress sheet", () => {
  it("groups the steps by ask, with each added time and the moved line", async () => {
    setup(AE_PROGRESS_SAMPLE);
    const sheet = await openSheet();
    expect(sheet).toHaveTextContent("2 of 7 done · 2 running");
    expect(sheet).toHaveTextContent(/Finish moved from .* to .*: 2 asks added/);
    const groups = within(sheet).getAllByRole("heading", { level: 4 });
    expect(groups).toHaveLength(3);
    expect(groups[0]).toHaveTextContent(/Ask 1 · /);
    expect(groups[0]).toHaveTextContent("2 / 5");
    expect(groups[0]).not.toHaveTextContent("min");
    expect(groups[1]).toHaveTextContent(/Ask 2 · added .*\+10 min/);
    expect(groups[2]).toHaveTextContent("+5 min");
    expect(within(sheet).getByRole("img", { name: "Your step" })).toBeInTheDocument();
  });

  it("writes each owner's small line", async () => {
    setup(AE_PROGRESS_SAMPLE);
    await openSheet();
    const child = rowOf("Button and menu built");
    expect(child.getByText("Builder chat")).toBeInTheDocument();
    expect(child.getByText("step 2 of 4")).toBeInTheDocument();
    expect(child.getByRole("link", { name: /Open chat/ })).toHaveAttribute(
      "href",
      "/c/conv_builder",
    );
    expect(rowOf("Date format setting").getByText("Helper")).toBeInTheDocument();
    expect(
      rowOf("Screenshot of the new menu").getByText("starts when Button and menu built is done"),
    ).toBeInTheDocument();
  });

  it("reads a child chat's steps only once its row is folded open", async () => {
    setup(AE_PROGRESS_SAMPLE);
    const sheet = await openSheet();
    const childRead = () =>
      fetched.mock.calls.some(([url]) => String(url).includes("conv_builder"));
    expect(childRead()).toBe(false);
    const fold = within(sheet).getByRole("button", { name: "Show the steps of Builder chat" });
    fireEvent.click(fold);
    expect(await within(sheet).findByText("Menu markup")).toBeInTheDocument();
    expect(childRead()).toBe(true);
    expect(sheet).toHaveTextContent("plus 1 more");
    expect(fold).toHaveAttribute("aria-expanded", "true");
  });

  it("marks unplaced messages, the stale one in the warning tone", async () => {
    setup(AE_PROGRESS_SAMPLE);
    const sheet = await openSheet();
    const list = within(sheet).getByRole("list", { name: "Messages not placed yet" });
    const [fresh, stale] = within(list).getAllByRole("listitem");
    expect(fresh).toHaveTextContent(/New message at .*, not placed yet/);
    expect(fresh).toHaveTextContent("Also sort the export by order date");
    expect(fresh).not.toHaveClass("border-warning");
    expect(stale).toHaveClass("border-warning", "border-dashed");
  });

  it("keys rows with an empty id apart", async () => {
    const errors = vi.spyOn(console, "error");
    const ask = AE_PROGRESS_SAMPLE.asks[0]!;
    const noId = { ...ask, id: "", checkpoints: ask.checkpoints.map((c) => ({ ...c, id: "" })) };
    setup({
      ...AE_PROGRESS_SAMPLE,
      asks: [noId, noId],
      unplaced: AE_PROGRESS_SAMPLE.unplaced.map((message) => ({ ...message, id: "" })),
    });
    const sheet = await openSheet();
    expect(within(sheet).getAllByRole("heading", { level: 4 })).toHaveLength(2);
    expect(noId.checkpoints.length).toBeGreaterThan(1);
    expect(AE_PROGRESS_SAMPLE.unplaced.length).toBeGreaterThan(1);
    expect(errors.mock.calls.filter((call) => /\bkey\b/.test(call.join(" ")))).toEqual([]);
  });

  it("names the caret for the timeline, and closes from it", async () => {
    setup(AE_PROGRESS_SAMPLE);
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Collapse the progress timeline" }));
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
    expect(screen.getByRole("button", { name: "Show the progress timeline" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("closes on Escape and hands focus back to the progress button", async () => {
    setup(AE_PROGRESS_SAMPLE);
    const sheet = await openSheet();
    const button = screen.getByTestId("ae-progress-track");
    expect(button).toHaveAttribute("aria-controls", screen.getByTestId("ae-dock-tray").id);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const fold = within(sheet).getByRole("button", { name: "Show the steps of Builder chat" });
    fold.focus();
    fireEvent.keyDown(fold, { key: "Escape" });
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
    expect(button).toHaveFocus();
    expect(button).not.toHaveAttribute("aria-controls");
  });
});
