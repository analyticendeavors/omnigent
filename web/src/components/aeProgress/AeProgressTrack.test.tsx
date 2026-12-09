import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

import { authenticatedFetch } from "@/lib/identity";
import { AeActionDock } from "@/components/AeActionDock";
import { AeAttentionStrip } from "@/components/aeAttention/AeAttentionStrip";
import { AeProgressBar, AeProgressMark } from "@/components/aeProgress/AeProgressMarks";
import {
  AE_PROGRESS_CHILD_SAMPLE,
  AE_PROGRESS_LONG_ASK_SAMPLE,
  AE_PROGRESS_NEEDS_YOU_SAMPLE,
  AE_PROGRESS_NO_RECORD_SAMPLE,
  AE_PROGRESS_PLAN_NOW_MS,
  AE_PROGRESS_PLAN_SAMPLE,
  AE_PROGRESS_PLAN_UNMEASURED_SAMPLE,
  AE_PROGRESS_SAMPLE,
  AE_PROGRESS_SAMPLE_NOW_MS,
  AE_PROGRESS_SEEN_SAMPLE,
  AE_PROGRESS_UNKNOWN_SAMPLE,
  AE_PROGRESS_WAIT_AHEAD_SAMPLE,
} from "./aeProgressSample";

const fetched = vi.mocked(authenticatedFetch);

function setup(answer: object | null, seen: object | null = null) {
  fetched.mockImplementation(async (input) => {
    if (String(input).includes("conv_builder")) return Response.json(AE_PROGRESS_CHILD_SAMPLE);
    if (String(input).endsWith("/progress/seen")) {
      return seen ? Response.json(seen) : new Response("{}", { status: 404 });
    }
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
/** Unfolds an ask's row, unless it opened on its own. */
function unfold(title: string) {
  const row = screen
    .getAllByTestId("ae-progress-ask")
    .find((one) => one.textContent?.startsWith(title))!;
  const button = within(row).getAllByRole("button")[0]!;
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
}
const AMBER = ["text-amber-700", "dark:text-amber-400"] as const;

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
  it("shows the sorted bar, what is left and the finish", async () => {
    setup(AE_PROGRESS_SAMPLE);
    const row = await track();
    expect(screen.getByTestId("ae-progress-left")).toHaveTextContent("5 left");
    expect(row).not.toHaveTextContent("Now:");
    // An older server sends no buckets: no pill, and the one finish.
    expect(screen.queryByTestId("ae-progress-on-you")).toBeNull();
    expect(screen.getByTestId("ae-progress-finish")).toHaveTextContent(/^about /);
    const segments = [...screen.getByTestId("ae-progress-bar").children].map((one) =>
      one.getAttribute("data-segment"),
    );
    expect(segments).toEqual(["done", "done", "running", "running", "you", "waiting", "waiting"]);
    expect(row).toHaveAccessibleName(/^Progress: 5 left, about .*\. Open the timeline$/);
    expect(row).toHaveAttribute("type", "button");
    expect(row).toHaveAttribute("aria-expanded", "false");
  });

  it("shows the on-you pill and the machine finish from a newer server", async () => {
    vi.spyOn(Date, "now").mockReturnValue(AE_PROGRESS_PLAN_NOW_MS);
    setup(AE_PROGRESS_PLAN_SAMPLE);
    const row = await track();
    expect(screen.getByTestId("ae-progress-left")).toHaveTextContent("15 left");
    const pill = screen.getByTestId("ae-progress-on-you");
    expect(pill).toHaveTextContent("2 on you");
    expect(pill).toHaveClass("border-warning", ...AMBER);
    expect(screen.getByTestId("ae-progress-finish")).toHaveTextContent(/^machine ~1:10/);
    expect(screen.getByTestId("ae-progress-bar").children).toHaveLength(25);
    expect(row).toHaveAccessibleName(/^Progress: 15 left, 2 on you, machine work done about /);
  });

  it("gives way by the row's own width: the finish, the bar, then the pill", async () => {
    vi.spyOn(Date, "now").mockReturnValue(AE_PROGRESS_PLAN_NOW_MS);
    setup(AE_PROGRESS_PLAN_SAMPLE);
    await track();
    expect(screen.getByTestId("ae-progress-finish").className).toContain("@max-[400px]:hidden");
    const bar = screen.getByTestId("ae-progress-bar").className;
    expect(bar).toContain("@max-[250px]:w-16");
    // Beside a pill the bar goes first, so what waits on the user stays in view.
    expect(bar).toContain("@max-[200px]:hidden");
    expect(bar).not.toContain("@max-[110px]:hidden");
    expect(screen.getByTestId("ae-progress-on-you").className).toContain("@max-[140px]:hidden");
  });

  it("hides the pill when nothing is on the user", async () => {
    const plan = AE_PROGRESS_PLAN_SAMPLE;
    setup({ ...plan, counts: { ...plan.counts, on_you: 0, on_you_now: 0, waiting: 10 } });
    await track();
    expect(screen.queryByTestId("ae-progress-on-you")).toBeNull();
    // With no pill to make room for, the bar keeps its place down to 110 px.
    const bar = screen.getByTestId("ae-progress-bar").className;
    expect(bar).toContain("@max-[110px]:hidden");
    expect(bar).not.toContain("@max-[200px]:hidden");
  });

  it("keeps the clock time while the wait on the user is ahead", async () => {
    setup(AE_PROGRESS_WAIT_AHEAD_SAMPLE);
    const row = await track();
    const finish = screen.getByTestId("ae-progress-finish");
    expect(finish).toHaveTextContent(/^about /);
    expect(finish).not.toHaveClass("text-amber-700");
    expect(row).toHaveAccessibleName(/, about .*\. Open the timeline$/);
    const sheet = await openSheet();
    const header = within(sheet).getByRole("heading", { level: 3 }).nextElementSibling;
    expect(header).toHaveTextContent(/^about /);
    expect(header).toHaveClass("text-muted-foreground");
    expect(rowOf("Your Merge click").getByText("yours")).toBeInTheDocument();
  });

  it("never says it needs the user once the wait is reached", async () => {
    setup(AE_PROGRESS_NEEDS_YOU_SAMPLE);
    const row = await track();
    expect(screen.queryByTestId("ae-progress-finish")).toBeNull();
    expect(row).toHaveAccessibleName("Progress: 5 left. Open the timeline");
    expect(row.textContent).not.toMatch(/needs you/i);
    const sheet = await openSheet();
    expect(sheet.textContent).not.toMatch(/needs you|clock stops here/i);
    expect(within(sheet).getByRole("heading", { level: 3 }).nextElementSibling).toBeNull();
    const yours = rowOf("Your Merge click").getByText("yours");
    expect(yours).toHaveClass("text-muted-foreground/70");
    expect(yours).not.toHaveClass(...AMBER);
    expect(within(sheet).getByText(/^Finish moved from/)).toHaveClass(...AMBER);
    const stale = within(sheet).getByText(/^New message at/, {
      selector: "[class~='text-amber-700']",
    });
    expect(stale).toHaveClass(...AMBER);
  });

  it("dashes the user's own open step in amber, and sorts the bar's segments as given", () => {
    const { container } = render(
      <>
        <AeProgressMark state="next" />
        <AeProgressMark state="next" you />
        <AeProgressMark state="done" you />
        <AeProgressBar segments={["done", "running", "you", "waiting"]} />
      </>,
    );
    const [next, yours, done] = container.querySelectorAll("[data-state-mark]");
    expect(next).not.toHaveClass("border-dashed");
    expect(yours).toHaveClass("border-dashed", "border-warning");
    expect(done).not.toHaveClass("border-dashed");
    const bar = [...container.querySelectorAll("[data-segment]")];
    expect(bar.map((one) => one.className.match(/bg-[\w-]+/)?.[0])).toEqual([
      "bg-success",
      "bg-brand-accent",
      "bg-warning",
      "bg-muted-foreground",
    ]);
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
    unfold("Date format setting for the CSV");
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

describe("progress sheet from an older server", () => {
  it("keeps the older header and the moved line, with a row per open ask", async () => {
    setup(AE_PROGRESS_SAMPLE);
    const sheet = await openSheet();
    expect(sheet).toHaveTextContent("2 of 7 done · 2 running");
    expect(sheet).toHaveTextContent(/Finish moved from .* to .*: 2 asks added/);
    expect(screen.queryByTestId("ae-progress-since")).toBeNull();
    expect(screen.queryByTestId("ae-progress-machine")).toBeNull();
    expect(screen.queryByTestId("ae-progress-your-move")).toBeNull();
    // No seen call to an older server: its view has no plan.
    expect(fetched.mock.calls.some(([url]) => String(url).endsWith("/seen"))).toBe(false);
    const asks = within(sheet).getAllByTestId("ae-progress-ask");
    expect(asks).toHaveLength(3);
    expect(asks[0]).toHaveTextContent("2 of 5 · Builder chat on Button and menu built");
    expect(within(sheet).getByRole("img", { name: "Your step" })).toHaveAttribute("data-you");
    expect(rowOf("Your Merge click").getByText("YOU")).toHaveClass(...AMBER);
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
    unfold("Date format setting for the CSV");
    expect(rowOf("Date format setting").getByText("Helper")).toBeInTheDocument();
    unfold("Screenshot for the release notes");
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
    expect(within(sheet).getAllByTestId("ae-progress-ask")).toHaveLength(2);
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

describe("progress sheet from a newer server", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(AE_PROGRESS_PLAN_NOW_MS);
  });

  it("heads with what is left, done today and the buckets", async () => {
    setup(AE_PROGRESS_PLAN_SAMPLE);
    const sheet = await openSheet();
    expect(within(sheet).getByRole("heading", { level: 3, name: "15 left" })).toBeInTheDocument();
    expect(within(sheet).getByText("10 done today")).toHaveClass("text-success");
    expect(sheet).toHaveTextContent("5 running · 2 on you · 8 waiting to start");
    expect(within(sheet).getByText("5 running")).toHaveClass("text-brand-accent");
    expect(within(sheet).getByText("2 on you")).toHaveClass(...AMBER);
  });

  it("tells the machine finish, the waits and what each answer starts", async () => {
    setup(AE_PROGRESS_PLAN_SAMPLE, AE_PROGRESS_SEEN_SAMPLE);
    await openSheet();
    const block = screen.getByTestId("ae-progress-machine");
    expect(block).toHaveTextContent(/Machine work done\s*about 1:10/);
    expect(block).toHaveTextContent("Then 4 wait on you; each answer starts its next step");
    expect(block).not.toHaveTextContent("with no time yet");
    expect(block).toHaveTextContent("~45 min more");
    expect(await within(block).findByText("+38 min (2 asks)")).toHaveClass(...AMBER);
    expect(block).toHaveTextContent(/Moved since 9:51/);
  });

  it("keeps the measured machine finish and counts the steps with no time yet", async () => {
    setup(AE_PROGRESS_PLAN_UNMEASURED_SAMPLE);
    await openSheet();
    const block = screen.getByTestId("ae-progress-machine");
    expect(block).toHaveTextContent(/Machine work done\s*about 1:10/);
    expect(within(block).getByText("+1 step with no time yet")).toHaveClass(
      "text-muted-foreground",
    );
  });

  it("forecasts the waits on the user the machine work reaches, even when none is on them now", async () => {
    const plan = AE_PROGRESS_PLAN_SAMPLE;
    setup({ ...plan, counts: { ...plan.counts, on_you: 0, on_you_now: 0, waiting: 10 } });
    await openSheet();
    expect(screen.getByTestId("ae-progress-machine")).toHaveTextContent("Then 4 wait on you");
    expect(screen.queryByTestId("ae-progress-on-you")).toBeNull();
  });

  it("marks the slim bar's machine finish when steps have no time yet", async () => {
    setup(AE_PROGRESS_PLAN_UNMEASURED_SAMPLE);
    const row = await track();
    expect(screen.getByTestId("ae-progress-finish")).toHaveTextContent(/^machine ~1:10 AM Wed\+$/);
    expect(row).toHaveAccessibleName(/about 1:10 AM Wed, plus 1 step with no time yet\. Open/);
  });

  it("says unknown with the count when no measured machine work is left", async () => {
    setup({ ...AE_PROGRESS_PLAN_SAMPLE, machine_finish_at: null, machine_unknown: 2 });
    await openSheet();
    const block = screen.getByTestId("ae-progress-machine");
    expect(block).toHaveTextContent(/Machine work done\s*unknown/);
    expect(block).toHaveTextContent("+2 steps with no time yet");
  });

  it("drops the answer clause when no answer starts measured work", async () => {
    const plan = AE_PROGRESS_PLAN_SAMPLE;
    const asks = plan.asks.map((ask) => ({
      ...ask,
      checkpoints: ask.checkpoints.map((c) => ({
        ...c,
        unlocks_at: "unlocks_at" in c && c.unlocks_at === null ? null : 0,
      })),
    }));
    setup({ ...plan, asks });
    await openSheet();
    const block = screen.getByTestId("ae-progress-machine");
    expect(block).toHaveTextContent("Then 4 wait on you");
    expect(block).not.toHaveTextContent("each answer");
    expect(block).not.toHaveTextContent("Moved since");
  });

  it("pins the user's reachable moves with their since times", async () => {
    setup(AE_PROGRESS_PLAN_SAMPLE);
    await openSheet();
    const strip = within(screen.getByTestId("ae-progress-your-move"));
    expect(strip.getByRole("heading")).toHaveTextContent(/^Your move · 2$/);
    const moves = strip.getAllByRole("listitem");
    expect(moves.map((one) => one.textContent)).toEqual([
      expect.stringMatching(/^Vote on Follow, On-sale, Accesssince 8:59/),
      expect.stringMatching(/^Send the Find the Others replysince 9:41/),
    ]);
  });

  it("draws the since band from the seen answer, once per opening", async () => {
    setup(AE_PROGRESS_PLAN_SAMPLE, AE_PROGRESS_SEEN_SAMPLE);
    const sheet = await openSheet();
    const band = await within(sheet).findByTestId("ae-progress-since");
    expect(band).toHaveTextContent(/Since you looked at 9:51/);
    // The band's title is no heading: the tray's h2 heads the card.
    expect(within(band).queryByRole("heading")).toBeNull();
    expect(
      within(band)
        .getAllByRole("listitem")
        .map((one) => one.textContent),
    ).toEqual([
      "✓Regulars fix round 3 merged with main",
      "✓Progress timeline chat opened",
      "+2 asks: Sponsor credit vote pages, timeline redesign",
      "Finish moved +38 min",
    ]);
    // The band sits above the tray's heading.
    const heading = within(sheet).getByRole("heading", { level: 2, name: "Timeline" });
    expect(band.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const seenCalls = () =>
      fetched.mock.calls.filter(
        ([url, init]) => String(url).endsWith("/progress/seen") && init?.method === "POST",
      );
    expect(seenCalls()).toHaveLength(1);
    expect(String(seenCalls()[0]![0])).toBe("/v1/ae/sessions/conv_progress_track/progress/seen");
    // A poll while open keeps the band; closing and opening again asks again.
    fireEvent.click(screen.getByTestId("ae-progress-track"));
    expect(screen.queryByTestId("ae-progress-since")).toBeNull();
    await openSheet();
    await waitFor(() => expect(seenCalls()).toHaveLength(2));
  });

  it("heads the band without a clock when the server sends no previous look", async () => {
    const { from: _from, ...since } = AE_PROGRESS_SEEN_SAMPLE.since;
    setup(AE_PROGRESS_PLAN_SAMPLE, { ...AE_PROGRESS_SEEN_SAMPLE, since });
    await openSheet();
    const band = await screen.findByTestId("ae-progress-since");
    expect(band).toHaveTextContent(/^Since you last looked/);
    expect(screen.getByTestId("ae-progress-machine")).toHaveTextContent("Moved since you looked");
  });

  it("draws no band on a first look, or when the route is missing", async () => {
    setup(AE_PROGRESS_PLAN_SAMPLE, { seen_at: null, since: null });
    await openSheet();
    await waitFor(() =>
      expect(fetched.mock.calls.some(([url]) => String(url).endsWith("/seen"))).toBe(true),
    );
    expect(screen.queryByTestId("ae-progress-since")).toBeNull();
    expect(screen.getByTestId("ae-progress-sheet")).toHaveTextContent("15 left");
  });

  it("writes one line per open ask; past six, five show and the rest fold", async () => {
    setup(AE_PROGRESS_PLAN_SAMPLE);
    const sheet = await openSheet();
    const asks = within(sheet).getAllByTestId("ae-progress-ask");
    expect(asks).toHaveLength(5);
    expect(asks[0]).toHaveTextContent(
      /^Regulars 1A~11:30.*4 of 6 · Reviewer on Regulars fix check 3/,
    );
    expect(asks[1]).toHaveTextContent("1 of 2 · PR #344 checks");
    expect(asks[3]).toHaveTextContent(/^Big group; Follow, On-sale, Accesson you/);
    expect(within(asks[3]!).getByText("on you")).toHaveClass(...AMBER);
    const fold = screen.getByTestId("ae-progress-fold");
    expect(fold).toHaveTextContent("+3 more open asks · ✓ 3 finished today");
    fireEvent.click(fold);
    expect(within(sheet).getAllByTestId("ae-progress-ask")).toHaveLength(8);
    const done = within(sheet).getByRole("list", { name: "Finished today" });
    expect(within(done).getAllByRole("listitem")).toHaveLength(10);
    expect(done).not.toHaveTextContent("Done yesterday");
  });

  it("opens the ask with a running step on its own, with its open steps and roles", async () => {
    setup(AE_PROGRESS_PLAN_SAMPLE);
    const sheet = await openSheet();
    const [regulars] = within(sheet).getAllByTestId("ae-progress-ask");
    expect(within(regulars!).getAllByRole("button")[0]).toHaveAttribute("aria-expanded", "true");
    // Done steps fold into "Finished today"; the open ones show.
    expect(within(regulars!).queryByText("Regulars data model")).toBeNull();
    expect(rowOf("Regulars fix check 3").getByText("Reviewer")).toBeInTheDocument();
    expect(
      rowOf("Regulars PR 346 CI, merge, deploy").getByRole("link", { name: "PR #346" }),
    ).toHaveAttribute("href", "https://github.com/example/drizzle/pull/346");
    unfold("Polish audit, top nav");
    // Behind the running audit: a plain next step with a muted note, not the amber look.
    const later = rowOf("Vote on the polish changes");
    expect(later.queryByText("YOU")).toBeNull();
    expect(later.getByText("you, later")).toBeInTheDocument();
    expect(later.getByRole("img", { name: "Next" })).not.toHaveClass("border-warning");
    unfold("Big group; Follow, On-sale, Access");
    const group = screen
      .getAllByTestId("ae-progress-ask")
      .find((one) => one.textContent?.startsWith("Big group"))!;
    // The same name is in the Your move strip, so look inside the ask.
    const now = within(within(group).getByText("Vote on Follow, On-sale, Access").closest("li")!);
    expect(now.getByText("YOU")).toBeInTheDocument();
    expect(now.queryByText("you, later")).toBeNull();
  });

  it("bounds a long ask's mini bar so its count keeps room", async () => {
    setup(AE_PROGRESS_LONG_ASK_SAMPLE);
    const sheet = await openSheet();
    const [long] = within(sheet).getAllByTestId("ae-progress-ask");
    const bar = within(long!).getByTestId("ae-progress-ask-bar");
    expect(bar.children).toHaveLength(60);
    expect(bar.className).toContain("max-w-[min(30%,120px)]");
    expect(bar.className).toContain("gap-px");
    expect(bar.className).not.toContain("flex-none");
    expect(long).toHaveTextContent("30 of 60");
  });

  it("says All done once nothing is left", async () => {
    const plan = AE_PROGRESS_PLAN_SAMPLE;
    const finished = plan.asks.map((ask) => ({
      ...ask,
      checkpoints: ask.checkpoints.map((c) => ({ ...c, state: "done", ended_at: c.ended_at ?? 1 })),
    }));
    setup({
      ...plan,
      counts: { ...plan.counts, left: 0, on_you: 0, on_you_now: 0, waiting: 0, running: 0 },
      asks: finished,
    });
    const row = await track();
    expect(screen.getByTestId("ae-progress-left")).toHaveTextContent("All done");
    expect(row).toHaveAccessibleName(/^Progress: All done/);
    const sheet = await openSheet();
    expect(within(sheet).getByRole("heading", { level: 3, name: "All done" })).toBeInTheDocument();
    expect(sheet).not.toHaveTextContent("0 left");
  });

  it("names the fold Fewer asks when nothing finished today", async () => {
    const plan = AE_PROGRESS_PLAN_SAMPLE;
    const asks = plan.asks.map((ask) => ({
      ...ask,
      checkpoints: ask.checkpoints.filter((c) => c.state !== "done"),
    }));
    setup({ ...plan, asks, finished: [] });
    const sheet = await openSheet();
    const fold = screen.getByTestId("ae-progress-fold");
    expect(fold).toHaveTextContent("+3 more open asks");
    expect(fold).not.toHaveTextContent("finished");
    fireEvent.click(fold);
    expect(fold).toHaveTextContent(/^Fewer askshide/);
    expect(fold).not.toHaveAttribute("aria-controls");
    expect(within(sheet).queryByRole("list", { name: "Finished today" })).toBeNull();
  });

  it("points the fold at the finished list it opens", async () => {
    setup(AE_PROGRESS_PLAN_SAMPLE);
    const sheet = await openSheet();
    const fold = screen.getByTestId("ae-progress-fold");
    fireEvent.click(fold);
    const list = within(sheet).getByRole("list", { name: "Finished today" });
    expect(fold).toHaveAttribute("aria-controls", list.id);
    expect(fold).toHaveAttribute("aria-expanded", "true");
  });

  it("folds finished work alone when every open ask fits", async () => {
    const plan = AE_PROGRESS_PLAN_SAMPLE;
    setup({ ...plan, asks: plan.asks.slice(0, 5) });
    await openSheet();
    expect(screen.getByTestId("ae-progress-fold")).toHaveTextContent(
      "✓ Finished today · 10 steps, 3 asks",
    );
  });
});

describe("Your move rows open their waiting item", () => {
  const SID = "conv_progress_track";
  function setupWaiting(view: object, items: object[]) {
    fetched.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/v1/ae/cards/waiting")) {
        return Response.json({ items, counts: {}, total: items.length, degraded: [] });
      }
      if (url.endsWith("/progress/seen")) return new Response("{}", { status: 404 });
      return Response.json(view);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AeAttentionStrip />
          <AeActionDock sessionId={SID} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }
  const item = (id: string, text: string, kind = "task") => ({
    id,
    kind,
    text,
    choices: kind === "decide" ? ["Ship all"] : [],
    pictures: [],
    session_id: SID,
    session_title: "Progress chat",
    asked_at: 1_796_842_843,
    url: `/c/${SID}`,
  });

  it("opens the step's own item in the strip's panel, and folds the timeline", async () => {
    setupWaiting(AE_PROGRESS_PLAN_SAMPLE, [
      item(`step:${SID}:s11`, "Vote on Follow, On-sale, Access"),
    ]);
    await openSheet();
    const strip = within(screen.getByTestId("ae-progress-your-move"));
    const open = await strip.findByTestId("ae-progress-move-open");
    expect(open).toHaveTextContent("Vote on Follow, On-sale, Access");
    // The other move has no item: it stays a plain line.
    expect(strip.getAllByTestId("ae-progress-move-open")).toHaveLength(1);
    fireEvent.click(open);
    const panel = await screen.findByRole("region", { name: "Waiting on you" });
    expect(within(panel).getByTestId("ae-wait-row")).toHaveAttribute(
      "data-item",
      `step:${SID}:s11`,
    );
    await waitFor(() => expect(screen.queryByTestId("ae-progress-your-move")).toBeNull());
  });

  it("opens the question card a step names in full", async () => {
    const view = structuredClone(AE_PROGRESS_PLAN_SAMPLE) as unknown as {
      asks: { checkpoints: { id: string; card_id?: string }[] }[];
    };
    for (const ask of view.asks) {
      for (const cp of ask.checkpoints) if (cp.id === "s17") cp.card_id = "card_find";
    }
    setupWaiting(view, [
      item("card_first", "An older question", "decide"),
      item("card_find", "Send the Find the Others reply?", "decide"),
    ]);
    await openSheet();
    const strip = within(screen.getByTestId("ae-progress-your-move"));
    const open = await strip.findByText("Send the Find the Others reply");
    fireEvent.click(open);
    const card = await screen.findByTestId("ae-wait-card");
    expect(card).toHaveAttribute("data-item", "card_find");
    expect(within(card).getByTestId("ae-wait-text")).toHaveTextContent(
      "Send the Find the Others reply?",
    );
  });
});
