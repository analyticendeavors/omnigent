import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

import { authenticatedFetch } from "@/lib/identity";
import { AE_MASTER_CHAT_QUERY_KEY } from "@/lib/aeMasterChat";
import { aeResetSeenYes } from "@/lib/aeMergeForMe";
import { AE_WAITING_QUERY_KEY, type AeWaitingItem } from "@/lib/aeWaitingCards";
import { AeActionDock } from "@/components/AeActionDock";
import { useChatStore } from "@/store/chatStore";
import { AeProgressBar, AeProgressMark } from "@/components/aeProgress/AeProgressMarks";
import { AeProgressTrack } from "@/components/aeProgress/AeProgressTrack";
import { aeLookReplies } from "@/components/aeProgress/AeQuestionCards";
import { parseAeProgress } from "@/lib/aeProgress";
import {
  AE_PROGRESS_CHILD_SAMPLE,
  AE_PROGRESS_LONG_ASK_SAMPLE,
  AE_PROGRESS_MERGE_ON_YOU_SAMPLE,
  AE_PROGRESS_MERGING_NOW_MS,
  AE_PROGRESS_GETTING_READY_SAMPLE,
  AE_PROGRESS_MERGING_SAMPLE,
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
  aeGettingReadyItemSample,
  aeKeptItemSample,
  aeMergingItemSample,
} from "./aeProgressSample";

const fetched = vi.mocked(authenticatedFetch);

function setup(
  answer: object | null,
  seen: object | null = null,
  waiting: AeWaitingItem[] | null = null,
) {
  fetched.mockImplementation(async (input) => {
    if (String(input).includes("conv_builder")) return Response.json(AE_PROGRESS_CHILD_SAMPLE);
    if (String(input).endsWith("/progress/seen")) {
      return seen ? Response.json(seen) : new Response("{}", { status: 404 });
    }
    return answer ? Response.json(answer) : new Response("{}", { status: 404 });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // The list the sidebar polls; the dock only follows its cache.
  if (waiting) {
    client.setQueryData(AE_WAITING_QUERY_KEY, {
      items: waiting,
      counts: {},
      total: waiting.length,
      degraded: [],
    });
  }
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AeActionDock sessionId="conv_progress_track" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, client };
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
  it("shows a block per open step, what is left and the short finish", async () => {
    setup(AE_PROGRESS_SAMPLE);
    const row = await track();
    expect(screen.getByTestId("ae-progress-left")).toHaveTextContent("5 left");
    expect(row).not.toHaveTextContent("Now:");
    // An older server sends no buckets: no pill, and the one finish.
    expect(screen.queryByTestId("ae-progress-on-you")).toBeNull();
    expect(screen.getByTestId("ae-progress-finish")).toHaveTextContent(/^~\d/);
    const segments = [...screen.getByTestId("ae-progress-bar").children].map((one) =>
      one.getAttribute("data-segment"),
    );
    // Done steps are words in the sheet, never blocks.
    expect(segments).toEqual(["running", "running", "you", "waiting", "waiting"]);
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
    // The short finish: "~1:10 AM Wed", no "machine"; the label keeps the full words.
    expect(screen.getByTestId("ae-progress-finish")).toHaveTextContent(/^~1:10 AM Wed$/);
    const bar = screen.getByTestId("ae-progress-bar");
    expect(bar).toHaveAttribute("data-look", "blocks");
    expect([...bar.children].map((one) => one.getAttribute("data-segment"))).toEqual([
      ...Array(5).fill("running"),
      ...Array(2).fill("you"),
      ...Array(8).fill("waiting"),
    ]);
    expect(row).toHaveAccessibleName(/^Progress: 15 left, 2 on you, machine work done about /);
  });

  it("gives way by the row's own width: the blocks narrow, the finish goes, the line takes over", async () => {
    vi.spyOn(Date, "now").mockReturnValue(AE_PROGRESS_PLAN_NOW_MS);
    setup(AE_PROGRESS_PLAN_SAMPLE);
    const row = await track();
    // jsdom has no container queries, so the tiers are read from the classes.
    expect(row.className).toContain("@container");
    expect(screen.getByTestId("ae-progress-finish").className).toContain("@max-[260px]:hidden");
    const blocks = screen.getByTestId("ae-progress-bar").className;
    // The blocks take what the words leave, so the words never give way first.
    expect(blocks).toContain("grow");
    expect(blocks).toContain("max-w-30");
    expect(blocks).toContain("@max-[200px]:hidden");
    const line = screen.getByTestId("ae-progress-line");
    expect(line).toHaveAttribute("data-look", "line");
    expect(line.className).toContain("hidden");
    expect(line.className).toContain("@max-[200px]:flex");
    expect(line.className).toContain("absolute");
    expect(line.className).toContain("overflow-hidden");
    expect(line.children).toHaveLength(15);
    expect(line.firstElementChild!.className).toContain("h-[3px]");
    expect(screen.getByTestId("ae-progress-on-you").className).toContain("@max-[110px]:hidden");
  });

  describe("the grey handed off pill", () => {
    const show = (over: Partial<ComponentProps<typeof AeProgressTrack>>) =>
      render(
        <AeProgressTrack
          view={parseAeProgress(AE_PROGRESS_SAMPLE)}
          nowMs={AE_PROGRESS_SAMPLE_NOW_MS}
          onYou={0}
          open={false}
          onClick={() => {}}
          {...over}
        />,
      );
    const pill = () => screen.getByTestId("ae-progress-handed-off");

    it("sits after what is left in grey, with a title, and shows only with a count", () => {
      show({ handed: 1 });
      expect(pill()).toHaveTextContent("1 handed off");
      expect(pill()).toHaveAttribute("title", expect.stringContaining("Answer them here"));
      expect(pill().className).not.toMatch(/warning|amber/);
      expect(screen.getByRole("button")).toHaveAccessibleName(/^1 handed off\. Progress: 5 left/);
      cleanup();
      show({});
      expect(screen.queryByTestId("ae-progress-handed-off")).toBeNull();
      expect(screen.getByRole("button")).toHaveAccessibleName(/^Progress: 5 left/);
    });

    it("goes first on a narrow track, and stays on a phone's when it is the only pill", () => {
      show({ handed: 1 });
      expect(pill()).toHaveClass("@max-[110px]:hidden");
      cleanup();
      show({ handed: 1, onYou: 2 });
      expect(pill()).toHaveClass("@max-[290px]:hidden");
      cleanup();
      show({ handed: 1, onYou: 2, paused: 1 });
      expect(pill()).toHaveClass("@max-[380px]:hidden");
    });

    it("names no zero wait when it is alone with no record", () => {
      show({ view: null, handed: 2 });
      expect(screen.getByRole("button")).toHaveAccessibleName("2 handed off. Open the questions");
      cleanup();
      show({ view: null, handed: 2, onYou: 1 });
      expect(screen.getByRole("button")).toHaveAccessibleName(
        "2 handed off. Waiting on you: 1. Open your questions",
      );
    });
  });

  it("caps a long chat's blocks, line and sheet header, keeping every kind", async () => {
    vi.spyOn(Date, "now").mockReturnValue(AE_PROGRESS_PLAN_NOW_MS);
    const counts = { ...AE_PROGRESS_PLAN_SAMPLE.counts, left: 120, waiting: 113 };
    setup({ ...AE_PROGRESS_PLAN_SAMPLE, counts });
    await track();
    expect(screen.getByTestId("ae-progress-left")).toHaveTextContent("120 left");
    const kinds = (id: string) =>
      [...screen.getByTestId(id).children].map((one) => one.getAttribute("data-segment"));
    for (const [id, cap] of [
      ["ae-progress-bar", 24],
      ["ae-progress-line", 30],
    ] as const) {
      expect(kinds(id)).toHaveLength(cap);
      expect(kinds(id)).toContain("running");
      expect(kinds(id)).toContain("you");
    }
    const sheet = within(await openSheet());
    expect(sheet.getByTestId("ae-progress-bar").children).toHaveLength(40);
  });

  it("hides the pill when nothing is on the user", async () => {
    const plan = AE_PROGRESS_PLAN_SAMPLE;
    setup({ ...plan, counts: { ...plan.counts, on_you: 0, on_you_now: 0, waiting: 10 } });
    await track();
    expect(screen.queryByTestId("ae-progress-on-you")).toBeNull();
    const segments = [...screen.getByTestId("ae-progress-line").children];
    expect(segments.map((one) => one.getAttribute("data-segment"))).not.toContain("you");
  });

  it("draws no blocks and no line once nothing is left", async () => {
    const plan = AE_PROGRESS_PLAN_SAMPLE;
    setup({ ...plan, counts: { ...plan.counts, left: 0, on_you: 0, on_you_now: 0, waiting: 0 } });
    await track();
    expect(screen.getByTestId("ae-progress-left")).toHaveTextContent("All done");
    expect(screen.queryByTestId("ae-progress-bar")).toBeNull();
    expect(screen.queryByTestId("ae-progress-line")).toBeNull();
  });

  it("keeps the clock time while the wait on the user is ahead", async () => {
    setup(AE_PROGRESS_WAIT_AHEAD_SAMPLE);
    const row = await track();
    const finish = screen.getByTestId("ae-progress-finish");
    expect(finish).toHaveTextContent(/^~\d/);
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
    for (const line of within(sheet).getAllByText(/^Not in the plan yet/)) {
      expect(line).not.toHaveClass(...AMBER);
    }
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

  it("lists messages outside the plan as quiet lines, none in the warning tone", async () => {
    setup(AE_PROGRESS_SAMPLE);
    const sheet = await openSheet();
    const list = within(sheet).getByRole("list", { name: "Messages not in the plan yet" });
    const [fresh, stale] = within(list).getAllByRole("listitem");
    expect(fresh).toHaveTextContent(/Not in the plan yet at /);
    expect(fresh).toHaveTextContent("Also sort the export by order date");
    // A quiet note line, not a step: no mark, no ring, no box, muted words.
    for (const line of [fresh, stale]) {
      expect(line).toHaveClass("text-muted-foreground", "text-xs");
      expect(line).not.toHaveClass("border", "border-dashed", "rounded-lg");
      expect(line.querySelector(".rounded-full, svg")).toBeNull();
    }
    for (const line of [fresh, stale]) {
      expect(within(line).getByText(/Not in the plan yet/)).not.toHaveClass(...AMBER);
      expect(line).not.toHaveTextContent(/overdue|New message/);
    }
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
    // The header's blocks are the track's: what is left, no done block.
    const [, header] = screen.getAllByTestId("ae-progress-bar");
    expect(sheet).toContainElement(header!);
    const segments = [...header!.children].map((one) => one.getAttribute("data-segment"));
    expect(segments).toHaveLength(15);
    expect(segments).not.toContain("done");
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
    expect(screen.getByTestId("ae-progress-finish")).toHaveTextContent(/^~1:10 AM Wed\+$/);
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
      // One line that wraps (5A): tag, words, then the actions with the time.
      expect.stringMatching(/^TASKVote on Follow, On-sale, Access.*since 8:59/),
      expect.stringMatching(/^TASKSend the Find the Others reply.*since 9:41/),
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

describe("questions first in the open pane", () => {
  const SID = "conv_progress_track";
  const question = (over: Partial<AeWaitingItem> = {}): AeWaitingItem => ({
    id: "card_budget",
    kind: "decide",
    text: "What monthly picture budget? 247 calendar events wait for a picture.",
    choices: ["$10 a month", "$20 a month", "Keep $5"],
    pictures: [],
    session_id: SID,
    session_title: "Drizzle List",
    asked_at: AE_PROGRESS_PLAN_NOW_MS / 1000 - 600,
    url: `/c/${SID}?message=resp_1`,
    ...over,
  });
  /** The plan sample with step `stepId` naming `cardId`, and an ask's message id. */
  function plan({
    cards = {},
    messages = {},
  }: {
    cards?: Record<string, string>;
    messages?: Record<string, string>;
  }): object {
    return {
      ...AE_PROGRESS_PLAN_SAMPLE,
      asks: AE_PROGRESS_PLAN_SAMPLE.asks.map((ask) => ({
        ...ask,
        message_id: messages[ask.id] ?? ask.message_id,
        checkpoints: ask.checkpoints.map((step) =>
          cards[step.id] ? { ...step, card_id: cards[step.id] } : step,
        ),
      })),
    };
  }

  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(AE_PROGRESS_PLAN_NOW_MS);
  });

  it("keeps a card answered elsewhere under a typed reply after the list's last card leaves", async () => {
    const { client } = setup(plan({}), null, [question()]);
    await screen.findByTestId("ae-progress-left");
    const sheet = await openSheet();
    fireEvent.change(within(sheet).getByTestId("ae-q-reply"), { target: { value: "half typed" } });
    // Another tab answers it; the poll drops the chat's only card.
    act(() => {
      client.setQueryData(AE_WAITING_QUERY_KEY, { items: [], counts: {}, total: 0, degraded: [] });
    });
    const questions = within(sheet).getByTestId("ae-questions");
    await waitFor(() =>
      expect(within(questions).getByTestId("ae-q-note")).toHaveTextContent("Answered elsewhere"),
    );
    expect(within(questions).getByTestId("ae-q-reply")).toHaveValue("half typed");
    fireEvent.click(within(questions).getByTestId("ae-q-dismiss"));
    expect(within(sheet).queryByTestId("ae-questions")).toBeNull();
    // Dismiss releases the hold itself, not only the card on screen.
    expect(client.getQueryData(["ae", "card-hold", SID]) ?? null).toBeNull();
    // The timeline itself stays open.
    expect(screen.getByRole("region", { name: "Progress timeline" })).toBeTruthy();
  });

  it("counts a card plus a step no card covers, and a covered step once", async () => {
    // Two reachable steps on the user (s11, s17); s11 waits on the listed card, so the server
    // lists the card and the step s17: 2 for this chat.
    setup(plan({ cards: { s11: "card_budget" } }), null, [
      question(),
      question({ id: "step:conv_progress_track:s17", kind: "task" }),
    ]);
    // The pill shows the card alone until the record arrives.
    await screen.findByTestId("ae-progress-left");
    expect(screen.getByTestId("ae-progress-on-you")).toHaveTextContent(/^2 on you$/);
    expect(await track()).toHaveAccessibleName(/^Progress: 15 left, 2 on you,/);
  });

  it("adds a card no step names to the steps on the user", async () => {
    setup(AE_PROGRESS_PLAN_SAMPLE, null, [
      question(),
      question({ id: "step:conv_progress_track:s11", kind: "task" }),
      question({ id: "step:conv_progress_track:s17", kind: "task" }),
    ]);
    await screen.findByTestId("ae-progress-left");
    expect(screen.getByTestId("ae-progress-on-you")).toHaveTextContent(/^3 on you$/);
  });

  it("counts only this chat's questions", async () => {
    setup(AE_PROGRESS_PLAN_SAMPLE, null, [
      question({ session_id: "conv_other" }),
      question({ id: "step:conv_progress_track:s17", kind: "task" }),
    ]);
    await screen.findByTestId("ae-progress-left");
    expect(screen.getByTestId("ae-progress-on-you")).toHaveTextContent(/^1 on you$/);
  });

  it("shows the pill alone with open questions and no progress record", async () => {
    setup(null, null, [question(), question({ id: "card_owners", kind: "task", choices: [] })]);
    const button = await track();
    expect(within(button).getByTestId("ae-progress-on-you")).toHaveTextContent(/^2 on you$/);
    expect(within(button).queryByTestId("ae-progress-left")).toBeNull();
    expect(button).toHaveAccessibleName("Waiting on you: 2. Open your questions");
    fireEvent.click(button);
    const sheet = await screen.findByRole("region", { name: "Your questions" });
    expect(within(sheet).getAllByTestId("ae-q-card")).toHaveLength(1);
    expect(within(sheet).getAllByTestId("ae-q-row")).toHaveLength(1);
    expect(within(sheet).queryByRole("heading", { name: "Timeline" })).toBeNull();
  });

  it("lists the chat's uncovered steps under its questions, the timeline folded below", async () => {
    setup(plan({ cards: { s11: "card_budget" } }), null, [question()]);
    const sheet = await openSheet();
    const cards = within(sheet).getByTestId("ae-questions");
    // The step a card covers drops; the other joins the list, not a Your move box.
    expect(
      within(within(cards).getByTestId("ae-q-steps"))
        .getAllByTestId("ae-row-text")
        .map((row) => row.textContent),
    ).toEqual([expect.stringMatching(/^Send the Find the Others reply/)]);
    expect(screen.queryByTestId("ae-progress-your-move")).toBeNull();
    // The timeline folds to one line under the list; Show opens it there.
    const fold = within(sheet).getByTestId("ae-timeline-fold");
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(fold).toHaveTextContent(/^Timeline15 left.*Show ›$/);
    expect(within(sheet).queryByRole("heading", { level: 3, name: "15 left" })).toBeNull();
    fireEvent.click(fold);
    const header = within(sheet).getByRole("heading", { level: 3, name: "15 left" });
    expect(cards.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fold).toHaveTextContent(/Hide ‹$/);
  });

  const CHILD = "conv_child";
  const childCard = () =>
    question({
      id: "card_child",
      text: "Two chats hold the Social tab work. Which one continues?",
      choices: ["This chat continues", "The other chat continues"],
      session_id: CHILD,
      session_title: "Social tab round 3",
      url: `/c/${CHILD}?message=resp_9`,
    });
  /** The conversation list the sidebar and the rail's Child chats read. */
  const seedRows = (client: QueryClient) =>
    act(() => {
      const row = (id: string, labels: Record<string, string>) => ({ id, labels, updated_at: 1 });
      client.setQueryData(["conversations", "", false], {
        pages: [
          {
            data: [
              row(SID, {}),
              row(CHILD, { "ae.orch": SID }),
              row("conv_other", {}),
              row("conv_third", { "ae.orch": "conv_other" }),
            ],
            has_more: false,
            last_id: null,
          },
        ],
        pageParams: [undefined],
      });
    });

  it("shows a child chat's card in its parent, by the child's name, and counts it", async () => {
    useChatStore.setState({ queuedMessages: [] });
    const { client } = setup(null, null, [childCard(), ...elsewhere()]);
    // The server counts a child's card under the child's id; the parent's pill sums its family.
    client.setQueryData(AE_WAITING_QUERY_KEY, {
      items: [childCard(), ...elsewhere()],
      counts: {},
      total: 1 + elsewhere().length,
      degraded: [],
      queued: [],
      counts_by_session: { [CHILD]: 1 },
      counts_by_family: {},
    });
    seedRows(client);
    expect(await screen.findByTestId("ae-progress-on-you")).toHaveTextContent("1 on you");
    fireEvent.click(await track());
    const cards = await screen.findByTestId("ae-questions");
    expect(within(cards).getByText(/Which one continues/)).toBeTruthy();
    expect(within(cards).getByTestId("ae-q-from")).toHaveTextContent("Social tab round 3");
    expect(within(cards).getByTestId("ae-q-jump")).toBeTruthy();
    expect(screen.queryByText(/H1 notes builder|Meet page widget/)).toBeNull();
    expect(screen.queryByTestId("ae-your-move-pill")).toBeNull();
    // The answer goes to the server's queue for the card (which names the child's chat), and
    // nothing goes into this chat's browser queue.
    fetched.mockClear();
    fetched.mockImplementation(async () => Response.json({ queue_id: "qa_9" }));
    fireEvent.click(within(cards).getByText("This chat continues"));
    await waitFor(() => {
      const posted = fetched.mock.calls.filter(([, init]) => init?.method === "POST");
      expect(posted).toHaveLength(1);
      expect(posted[0]![0]).toBe("/v1/ae/cards/card_child/answer");
      expect(JSON.parse(posted[0]![1]!.body as string)).toEqual({
        answer: "This chat continues",
        deliver: "queue",
      });
    });
    expect(useChatStore.getState().queuedMessages).toEqual([]);
  });

  it("counts a child's card beside this chat's own, naming only the child's", async () => {
    const own = question({ asked_at: AE_PROGRESS_PLAN_NOW_MS / 1000 - 60 });
    const { client } = setup(null, null, [own, childCard()]);
    seedRows(client);
    expect(await screen.findByTestId("ae-progress-on-you")).toHaveTextContent("2 on you");
    fireEvent.click(await track());
    const cards = await screen.findByTestId("ae-questions");
    expect(within(cards).getAllByTestId("ae-q-from")).toHaveLength(1);
    expect(within(cards).getByTestId("ae-q-row")).toHaveTextContent("Social tab round 3");
  });

  it("lists a child's stopped line in its parent's pane, and no other chat's", async () => {
    const stopped = question({
      id: `stopped:${CHILD}`,
      kind: "stopped",
      text: "Social tab round 3: lost its runner",
      code: "runner_unavailable",
      reason: "lost its runner",
      choices: [],
      session_id: CHILD,
      session_title: "Social tab round 3",
    });
    const { client } = setup(null, null, [stopped, ...elsewhere()]);
    seedRows(client);
    expect(await screen.findByTestId("ae-progress-on-you")).toHaveTextContent("1 on you");
    fireEvent.click(await track());
    const box = await screen.findByTestId("ae-progress-your-move");
    // A stopped chat is one row: its title, then the cause on its own.
    expect(within(box).getByTestId("ae-stopped-title")).toHaveTextContent(/^Social tab round 3$/);
    expect(within(box).getByTestId("ae-stopped-cause")).toHaveTextContent(/^lost its runner$/);
    expect(screen.queryByText(/H1 notes builder|Meet page widget/)).toBeNull();
  });

  it("offers Continue, not Fix it, on a chat's own generic stopped row", async () => {
    const own = (over: Record<string, unknown>) =>
      question({
        id: `stopped:${SID}`,
        kind: "stopped",
        text: "Admin Center Social tab redesign: stopped with an error",
        code: "native_turn_error",
        reason: "stopped with an error",
        choices: [],
        session_id: SID,
        session_title: "Admin Center Social tab redesign",
        ...over,
      });
    setup(plan({}), null, [own({})]);
    const sheet = await openSheet();
    const box = within(sheet).getByTestId("ae-progress-your-move");
    expect(within(box).getByTestId("ae-stopped-retry")).toBeTruthy();
    expect(within(box).queryByTestId("ae-stopped-fix")).toBeNull();
  });

  const childStep = () =>
    question({
      id: `step:${CHILD}:look`,
      kind: "task",
      text: "Look at the child's preview",
      choices: [],
      session_id: CHILD,
      session_title: "Social tab round 3",
    });

  it("counts a child's waiting step beside a record with nothing on you", async () => {
    const quiet = {
      ...AE_PROGRESS_PLAN_SAMPLE,
      asks: [],
      counts: { ...AE_PROGRESS_PLAN_SAMPLE.counts, on_you: 0, on_you_now: 0 },
    };
    const { client } = setup(quiet, null, [childStep()]);
    seedRows(client);
    await screen.findByTestId("ae-progress-left");
    expect(screen.getByTestId("ae-progress-on-you")).toHaveTextContent(/^1 on you$/);
    const sheet = await openSheet();
    expect(within(sheet).getByText("Look at the child's preview")).toBeTruthy();
  });

  it("counts a child's step beside this chat's own question card", async () => {
    const { client } = setup(null, null, [question(), childStep()]);
    seedRows(client);
    expect(await screen.findByTestId("ae-progress-on-you")).toHaveTextContent(/^2 on you$/);
  });

  it("leaves the master chat as it was: a child's card stays in the Your move box", async () => {
    const { client } = setup(AE_PROGRESS_SAMPLE, null, [childCard()]);
    seedRows(client);
    act(() => {
      client.setQueryData(AE_MASTER_CHAT_QUERY_KEY, { sessionId: SID, waiting: 1, unseen: false });
    });
    await screen.findByTestId("ae-progress-left");
    const sheet = await openSheet();
    expect(within(sheet).queryByTestId("ae-questions")).toBeNull();
    const box = within(sheet).getByTestId("ae-progress-your-move");
    expect(within(box).getByText(/Which one continues/)).toBeTruthy();
  });

  const elsewhere = () => [
    question({
      id: "stopped:conv_other",
      kind: "stopped",
      text: "H1 notes builder: lost its runner",
      code: "runner_unavailable",
      reason: "lost its runner",
      choices: [],
      session_id: "conv_other",
      session_title: "H1 notes builder",
    }),
    question({
      id: "card_widget",
      kind: "task",
      text: "Finish the Meet page widget",
      choices: [],
      session_id: "conv_third",
      session_title: "Meet page",
    }),
  ];

  it("keeps other chats' waits out of this chat's own pane, folded or unfolded", async () => {
    setup(plan({}), null, [question(), ...elsewhere()]);
    const sheet = await openSheet();
    const absent = () => {
      expect(within(sheet).queryByTestId("ae-progress-your-move")).toBeNull();
      expect(within(sheet).queryByText(/H1 notes builder/)).toBeNull();
      expect(within(sheet).queryByText(/Meet page widget/)).toBeNull();
    };
    expect(within(sheet).getByTestId("ae-questions")).toBeTruthy();
    absent();
    fireEvent.click(within(sheet).getByTestId("ae-timeline-fold"));
    absent();
    expect(screen.queryByTestId("ae-your-move-pill")).toBeNull();
  });

  const makeMaster = (client: QueryClient) =>
    act(() => {
      client.setQueryData(AE_MASTER_CHAT_QUERY_KEY, { sessionId: SID, waiting: 2, unseen: false });
    });

  it("shows no pill and no other chat's wait in a chat with a record and nothing on you", async () => {
    setup(AE_PROGRESS_SAMPLE, null, elsewhere());
    await screen.findByTestId("ae-progress-left");
    const sheet = await openSheet();
    expect(screen.queryByTestId("ae-your-move-pill")).toBeNull();
    expect(within(sheet).queryByTestId("ae-progress-your-move")).toBeNull();
    expect(within(sheet).queryByText(/H1 notes builder|Meet page widget/)).toBeNull();
  });

  it("lists every chat's waits in the master chat's pane", async () => {
    const { client } = setup(AE_PROGRESS_SAMPLE, null, elsewhere());
    makeMaster(client);
    await screen.findByTestId("ae-progress-left");
    const sheet = await openSheet();
    const box = within(sheet).getByTestId("ae-progress-your-move");
    // Grouped by chat (1B): a line per chat, the first open, the next opened by a tap.
    const lines = within(box).getAllByTestId("ae-inbox-chat-line");
    expect(lines.map((line) => line.textContent)).toEqual([
      "H1 notes builder1 stoppedstopped on you1",
      expect.stringMatching(/^Meet page1 answer1$/),
    ]);
    expect(within(box).getByTestId("ae-stopped-title")).toHaveTextContent("H1 notes builder");
    expect(within(box).queryByText(/Meet page widget/)).toBeNull();
    fireEvent.click(lines[1]!);
    expect(within(box).getByText(/Meet page widget/)).toBeTruthy();
    expect(within(box).queryByTestId("ae-stopped-row")).toBeNull();
  });

  it("keeps every chat's waits under the master chat's own questions", async () => {
    const { client } = setup(plan({}), null, [question(), ...elsewhere()]);
    makeMaster(client);
    const sheet = await openSheet();
    expect(within(sheet).getByTestId("ae-questions")).toBeTruthy();
    const box = within(sheet).getByTestId("ae-progress-your-move");
    expect(within(box).getByTestId("ae-stopped-title")).toHaveTextContent("H1 notes builder");
  });

  it("hides Your move when every reachable step has its card above", async () => {
    setup(plan({ cards: { s11: "card_budget", s17: "card_reply" } }), null, [
      question(),
      question({ id: "card_reply", kind: "task", text: "Send the reply", choices: [] }),
    ]);
    await openSheet();
    expect(screen.queryByTestId("ae-progress-your-move")).toBeNull();
    expect(screen.getByTestId("ae-progress-on-you")).toHaveTextContent(/^2 on you$/);
  });

  it("gives a step with no card a Jump to the message that set its ask", async () => {
    setup(plan({ messages: { r6: "item_reply" } }));
    await openSheet();
    const moves = screen.getAllByTestId("ae-progress-move");
    expect(within(moves[0]!).queryByTestId("ae-progress-move-jump")).toBeNull();
    const jump = within(moves[1]!).getByTestId("ae-progress-move-jump");
    expect(jump).toHaveAttribute("href", `/c/${SID}?message=item_reply`);
    expect(jump).toHaveAccessibleName("Jump: Send the Find the Others reply");
  });

  it("lays a step and its small line on one row, and names a long wait by a short label", async () => {
    const long = "Polish audit on the live site and vote page";
    setup(AE_PROGRESS_PLAN_SAMPLE);
    await openSheet();
    unfold("Polish");
    const row = screen.getByText("Vote on the polish changes").closest("li")!;
    const clause = within(row).getByText(/^starts when /);
    expect(clause).toHaveTextContent("starts when Polish audit on the live… is done");
    expect(clause).toHaveAttribute("title", `starts when ${long} is done`);
    // The name and its small line share one wrapping line box beside the mark.
    const line = within(row).getByTestId("ae-progress-step");
    expect(line).toHaveClass("flex-wrap", "flex-1", "min-w-0");
    expect(line).toContainElement(clause);
    expect(line).toContainElement(within(row).getByText("Vote on the polish changes"));
  });
});

describe("AeProgressTrack paused pill", () => {
  it("adds a filled pink pill for the chat's pop-ups before the on-you pill", () => {
    render(
      <AeProgressTrack
        view={null}
        nowMs={0}
        onYou={2}
        paused={1}
        open={false}
        onClick={() => {}}
      />,
    );
    const pill = screen.getByTestId("ae-progress-paused");
    expect(pill.textContent).toBe("1 paused");
    expect(pill.className).toContain("bg-brand-accent");
    expect(pill.className).toContain("text-white");
    expect(screen.getByTestId("ae-progress-on-you").textContent).toBe("2 on you");
    expect(screen.getByTestId("ae-progress-track").getAttribute("aria-label")).toBe(
      "Waiting on you: 1 paused, 2. Open your questions",
    );
  });

  it("draws no paused pill without a pop-up", () => {
    render(<AeProgressTrack view={null} nowMs={0} onYou={2} open={false} onClick={() => {}} />);
    expect(screen.queryByTestId("ae-progress-paused")).toBeNull();
    expect(screen.queryByTestId("ae-progress-joined")).toBeNull();
  });

  it("joins both pills into one pink total under 215 px, so a phone's track reads", () => {
    const view = parseAeProgress(AE_PROGRESS_PLAN_SAMPLE)!;
    render(
      <AeProgressTrack
        view={view}
        nowMs={0}
        onYou={2}
        paused={1}
        open={false}
        onClick={() => {}}
      />,
    );
    const joined = screen.getByTestId("ae-progress-joined");
    expect(joined.textContent).toBe("3 on you");
    expect(joined.className).toContain("hidden @max-[215px]:inline-block");
    expect(joined.className).toContain("@max-[110px]:hidden");
    expect(screen.getByTestId("ae-progress-paused").className).toContain("@max-[215px]:hidden");
    expect(screen.getByTestId("ae-progress-on-you").className).toContain("@max-[215px]:hidden");
    // The blocks give way to the line sooner while the paused pill takes room.
    expect(screen.getByTestId("ae-progress-line").className).toContain("@max-[270px]:flex");
    expect(joined.className).toContain("@max-[270px]:leading-[14px]");
  });

  it("keeps the pills' 200 px leading with no record, where no line is drawn", () => {
    render(
      <AeProgressTrack
        view={null}
        nowMs={0}
        onYou={2}
        paused={1}
        open={false}
        onClick={() => {}}
      />,
    );
    for (const id of ["ae-progress-paused", "ae-progress-on-you", "ae-progress-joined"]) {
      const cls = screen.getByTestId(id).className;
      expect(cls).toContain("@max-[200px]:leading-[14px]");
      expect(cls).not.toContain("@max-[270px]:leading");
    }
  });

  it("keeps the paused pill whole with nothing else on you", () => {
    const view = parseAeProgress(AE_PROGRESS_PLAN_SAMPLE)!;
    render(
      <AeProgressTrack
        view={view}
        nowMs={0}
        onYou={0}
        paused={1}
        open={false}
        onClick={() => {}}
      />,
    );
    expect(screen.queryByTestId("ae-progress-joined")).toBeNull();
    expect(screen.getByTestId("ae-progress-paused").className).not.toContain("@max-[215px]:hidden");
  });
});

describe("a merge wait whose checks have not all passed", () => {
  const SID = "conv_progress_track";
  const ref = "example/policies#625";
  const quiet = (pr: object = {}) => aeGettingReadyItemSample(SID, { ...pr }) as AeWaitingItem;
  beforeEach(() => {
    aeResetSeenYes();
    vi.spyOn(Date, "now").mockReturnValue(AE_PROGRESS_MERGING_NOW_MS);
  });

  it("is one quiet line, in no count and not in Your move", async () => {
    setup(AE_PROGRESS_GETTING_READY_SAMPLE, null, [quiet()]);
    const sheet = await openSheet();
    expect(sheet).toHaveTextContent("3 left");
    expect(sheet).not.toHaveTextContent(/on you|merging when green|Machine work/);
    const row = within(sheet).getByTestId("ae-getting-ready-row");
    expect(row).toHaveTextContent(
      /^policies#625 is getting readychecks 6 of 8, review recordedMerge when green$/,
    );
    expect(within(row).getByRole("link")).toHaveAttribute("title", ref);
    const press = within(row).getByRole("button", {
      name: `Merge when green: ${ref} at commit e7d2667`,
    });
    expect(press).toHaveClass("text-link", "max-md:min-h-11", "focus-visible:ring-2");
    expect(screen.queryByText(/Your move/)).toBeNull();
    expect(screen.queryByTestId("ae-merge-for-me-button")).toBeNull();
    expect(screen.queryByTestId("ae-progress-on-you")).toBeNull();
  });

  it("is never named as what the track waits on", async () => {
    const held = {
      ...AE_PROGRESS_GETTING_READY_SAMPLE,
      finish_basis: "lower_bound",
      behind_you: 1,
    };
    setup(held, null, [quiet()]);
    await waitFor(async () => expect(await track()).toHaveTextContent("3 left"));
    expect(await track()).not.toHaveTextContent("after your");
  });

  it("says a draft is still one in place of the press", async () => {
    setup(AE_PROGRESS_GETTING_READY_SAMPLE, null, [quiet({ draft: true, checks_passed: 8 })]);
    await openSheet();
    const row = screen.getByTestId("ae-getting-ready-row");
    expect(row).toHaveTextContent("checks 8 of 8, review recordedstill a draft");
    expect(within(row).queryByRole("button")).toBeNull();
  });

  const look = (over: object = {}, pr: object = {}) =>
    ({
      ...quiet(pr),
      id: "card_look",
      kind: "look",
      text: "Look at the new pills",
      pictures: [],
      own_press: "justfile",
      ...over,
    }) as AeWaitingItem;

  it("is one line for a look card with nothing to press, its card one click away", async () => {
    setup(AE_PROGRESS_GETTING_READY_SAMPLE, null, [quiet(), look()]);
    const sheet = await openSheet();
    expect(sheet).not.toHaveTextContent(/on you|Waiting on you|Look at the new pills/);
    const row = within(sheet).getByTestId("ae-getting-ready-row");
    expect(row).toHaveTextContent(
      /^policies#625 is getting readychecks 6 of 8, review recordedSee the card$/,
    );
    const see = within(row).getByRole("button", { name: "See the card" });
    expect(see).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(see);
    expect(row).toHaveTextContent("Look at the new pills");
    fireEvent.click(within(row).getByRole("button", { name: "Close" }));
    expect(row).not.toHaveTextContent("Look at the new pills");
  });

  it("says why a green one still cannot merge, and that a draft is one", async () => {
    const refused = "Behind the base branch.";
    setup(AE_PROGRESS_GETTING_READY_SAMPLE, null, [look({}, { checks_passed: 8, refused })]);
    await openSheet();
    expect(screen.getByTestId("ae-getting-ready-row")).toHaveTextContent(`ready${refused}See`);
    cleanup();
    setup(AE_PROGRESS_GETTING_READY_SAMPLE, null, [look({}, { draft: true })]);
    await openSheet();
    expect(screen.getByTestId("ae-getting-ready-row")).toHaveTextContent("still a draftSee");
  });

  it("carries a reply begun early to the full card once it can be pressed", async () => {
    const { client } = setup(AE_PROGRESS_GETTING_READY_SAMPLE, null, [look()]);
    await openSheet();
    fireEvent.click(screen.getByTestId("ae-getting-ready-see"));
    const field = () => within(screen.getByTestId("ae-progress-sheet")).getByRole("textbox");
    fireEvent.change(field(), { target: { value: "Bigger pills" } });
    const list = (item: AeWaitingItem) =>
      act(() => {
        const body = { items: [item], counts: {}, total: 1, degraded: [] };
        client.setQueryData(AE_WAITING_QUERY_KEY, body);
      });
    list(look({ getting_ready: undefined, pr: undefined }));
    expect(await screen.findByTestId("ae-questions")).toHaveTextContent("Look at the new pills");
    expect(field()).toHaveValue("Bigger pills");
    // A push while it is typed keeps the card in place, still answerable.
    list(look());
    expect(screen.getByTestId("ae-questions")).toHaveTextContent("Look at the new pills");
    expect(screen.queryByTestId("ae-getting-ready-row")).toBeNull();
    expect(screen.queryByTestId("ae-q-dismiss")).toBeNull();
    // Emptied to be written again, it stays too, until the tray closes.
    fireEvent.change(field(), { target: { value: "" } });
    expect(field()).toHaveValue("");
    fireEvent.change(field(), { target: { value: "Rounder pills" } });
    fireEvent.click(await track());
    await openSheet();
    fireEvent.click(screen.getByTestId("ae-getting-ready-see"));
    // The newest words, in whichever form the card has now.
    expect(field()).toHaveValue("Rounder pills");
    fireEvent.change(field(), { target: { value: "" } });
    expect(aeLookReplies.size).toBe(0);
  });

  it("keeps its line in reach in a chat with no plan", async () => {
    setup(null, null, [look()]);
    const bar = await track();
    expect(bar).toHaveTextContent(/^1 merge getting ready$/);
    expect(bar).toHaveAccessibleName("1 merge getting ready. Open");
    fireEvent.click(bar);
    expect(await screen.findByTestId("ae-getting-ready-row")).toBeInTheDocument();
  });

  /** Opens the sheet and presses twice, answered by `answer`; the list then holds `after`. */
  async function pressed(answer: () => Response, after: AeWaitingItem) {
    const posts: unknown[] = [];
    setup(AE_PROGRESS_GETTING_READY_SAMPLE, null, [quiet()]);
    await openSheet();
    fetched.mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/yes")) {
        posts.push([url, JSON.parse(String(init.body))]);
        return answer();
      }
      if (url.endsWith("/progress/seen")) return new Response("{}", { status: 404 });
      if (url.includes("/progress")) {
        const on = after.merging ? AE_PROGRESS_MERGING_SAMPLE : AE_PROGRESS_GETTING_READY_SAMPLE;
        return Response.json(on);
      }
      if (url.includes("/cards/waiting"))
        return Response.json({ items: [after], counts: {}, total: 0, degraded: [] });
      return new Response("{}", { status: 404 });
    });
    fireEvent.click(screen.getByTestId("ae-merge-when-green"));
    fireEvent.click(screen.getByTestId("ae-merge-when-green"));
    return posts;
  }

  it("Merge when green sends Merge for me's own press, then reads merges on its own", async () => {
    const merging = aeMergingItemSample(SID) as AeWaitingItem;
    const sha = (merging.pr as { head: string }).head;
    const posts = await pressed(
      () => Response.json({ yes: true, sha, at: AE_PROGRESS_MERGING_NOW_MS / 1000 }),
      merging,
    );
    const row = await screen.findByTestId("ae-merging-row");
    expect(within(row).getByRole("button", { name: /^Take it back/ })).toBeInTheDocument();
    expect(screen.queryByTestId("ae-getting-ready-row")).toBeNull();
    expect(posts).toEqual([
      ["/v1/ae/prs/example/policies/625/yes", { sha, session_id: SID, covers_look: false }],
    ]);
  });

  it("shows a refusal under the line, and Take it back only when the yes is unsure", async () => {
    await pressed(
      () => Response.json({ error: { code: "github_unavailable" } }, { status: 502 }),
      quiet(),
    );
    const row = screen.getByTestId("ae-getting-ready-row");
    expect(await within(row).findByRole("alert")).toHaveTextContent(
      "GitHub did not answer, so your yes was not saved. Press again in a few minutes.",
    );
    expect(within(row).queryByRole("button", { name: /^Take it back/ })).toBeNull();
    cleanup();
    await pressed(() => new Response("{}", { status: 504 }), quiet());
    expect(await screen.findByRole("alert")).toHaveTextContent("We could not confirm the yes.");
    expect(screen.getByRole("button", { name: /^Take it back/ })).toBeEnabled();
  });
});

describe("a press held while GitHub is over its limit", () => {
  const SID = "conv_progress_track";
  const kept = (pr: object = {}) => aeKeptItemSample(SID, { ...pr }) as AeWaitingItem;
  const clock = () => vi.spyOn(Date, "now").mockReturnValue(AE_PROGRESS_MERGING_NOW_MS);
  beforeEach(() => {
    aeResetSeenYes();
    clock();
  });

  it("is a box of its own that says until when, and on no one", async () => {
    setup(AE_PROGRESS_MERGING_SAMPLE, null, [kept()]);
    const sheet = await openSheet();
    const box = within(sheet).getByTestId("ae-kept-presses");
    expect(box).toHaveTextContent(/^Merging on its own · 1Merge policy PR 625/);
    expect(box).toHaveTextContent("checks 4 of 4");
    expect(within(box).getByRole("status")).toHaveTextContent(
      /^Your press is kept, .+GitHub is over its limit until .+\. Then it merges, if commit e7d2667 has not changed\.$/,
    );
    expect(sheet).toHaveTextContent("when GitHub answers again");
    expect(sheet).not.toHaveTextContent("on you");
    expect(screen.queryByTestId("ae-merging-row")).toBeNull();
    expect(screen.queryByTestId("ae-merge-for-me-button")).toBeNull();
  });

  it("with no timeline, the bar names it and the tray still offers Take it back", async () => {
    setup(null, null, [kept()]);
    const bar = await screen.findByTestId("ae-progress-track");
    expect(bar).toHaveTextContent("1 merge press kept");
    expect(bar).toHaveAccessibleName("1 merge press kept. Open");
    fireEvent.click(bar);
    expect(await screen.findByTestId("ae-kept-take-back")).toBeEnabled();
  });

  it("is the usual row once the yes is in, and a quiet line with the reason once it ended", async () => {
    setup(AE_PROGRESS_MERGING_SAMPLE, null, [aeMergingItemSample(SID) as AeWaitingItem]);
    await openSheet();
    expect(screen.queryByTestId("ae-kept-presses")).toBeNull();
    expect(screen.getByTestId("ae-merging-row")).toBeInTheDocument();
    cleanup();
    clock();
    setup(AE_PROGRESS_GETTING_READY_SAMPLE, null, [
      aeGettingReadyItemSample(SID, { kept: null, kept_ended: "changed" }) as AeWaitingItem,
    ]);
    await openSheet();
    expect(screen.getByTestId("ae-getting-ready-row")).toHaveTextContent(
      "The pull request changed while GitHub was over its limit, so your press was cancelled.",
    );
    expect(screen.getByTestId("ae-merge-when-green")).toBeEnabled();
  });

  it("Take it back sends the same DELETE and says a failure under the button", async () => {
    setup(AE_PROGRESS_MERGING_SAMPLE, null, [kept()]);
    await openSheet();
    const calls: unknown[] = [];
    const rest = fetched.getMockImplementation()!;
    fetched.mockImplementation(async (input, init) => {
      if (init?.method !== "DELETE") return rest(input, init);
      calls.push(String(input));
      return Response.json({ error: { message: "The store is down." } }, { status: 503 });
    });
    fireEvent.click(screen.getByRole("button", { name: /^Take it back: your kept press/ }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(calls).toEqual(["/v1/ae/prs/example/policies/625/yes"]);
  });
});

describe("a merge wait with the owner's yes at its head", () => {
  const SID = "conv_progress_track";
  const merging = () => aeMergingItemSample(SID) as AeWaitingItem;
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(AE_PROGRESS_MERGING_NOW_MS);
  });

  it("counts as merging when green, not on the owner, and leaves Your move", async () => {
    setup(AE_PROGRESS_MERGING_SAMPLE, null, [merging()]);
    const sheet = await openSheet();
    expect(within(sheet).getByRole("heading", { level: 3, name: "3 left" })).toBeInTheDocument();
    expect(sheet).toHaveTextContent("1 merging when green · 2 waiting to start");
    expect(within(sheet).getByText("1 merging when green")).toHaveClass("text-success");
    expect(sheet).not.toHaveTextContent("on you");
    const [, header] = screen.getAllByTestId("ae-progress-bar");
    const segments = [...header!.children].map((one) => one.getAttribute("data-segment"));
    expect(segments).toEqual(["merging", "waiting", "waiting"]);
    expect(header!.children[0]).toHaveClass("bg-emerald-500");
    const block = screen.getByTestId("ae-progress-machine");
    expect(block).toHaveTextContent(/^Machine work done\s*when 4 checks pass/);
    expect(block).not.toHaveTextContent("Then");
    const row = within(block).getByTestId("ae-merging-row");
    expect(row).toHaveTextContent("#625 merges on its own · checks 1 of 4 · your yes 10:14 AM");
    expect(within(row).getByRole("button", { name: /^Take it back/ })).toHaveClass(
      "text-link",
      "max-md:min-h-11",
    );
    expect(screen.queryByText(/Your move/)).toBeNull();
    expect(screen.queryByTestId("ae-merge-for-me-button")).toBeNull();
    expect(screen.queryByTestId("ae-progress-on-you")).toBeNull();
  });

  it("Take it back sends one DELETE, and the step is back in Your move with Merge for me", async () => {
    const { client } = setup(AE_PROGRESS_MERGING_SAMPLE, null, [merging()]);
    await openSheet();
    const deletes: string[] = [];
    let taken = false;
    fetched.mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === "DELETE") {
        deletes.push(url);
        taken = true;
        return Response.json({});
      }
      if (url.endsWith("/progress/seen")) return new Response("{}", { status: 404 });
      if (url.includes("/progress")) {
        return Response.json(taken ? AE_PROGRESS_MERGE_ON_YOU_SAMPLE : AE_PROGRESS_MERGING_SAMPLE);
      }
      if (url.includes("/cards/waiting")) {
        const items = [aeMergingItemSample(SID, !taken)];
        return Response.json({ items, counts: {}, total: taken ? 1 : 0, degraded: [] });
      }
      return new Response("{}", { status: 404 });
    });
    const button = within(screen.getByTestId("ae-merging-row")).getByRole("button", {
      name: /^Take it back/,
    });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByTestId("ae-merging-row")).toBeNull());
    expect(deletes).toEqual(["/v1/ae/prs/example/policies/625/yes"]);
    expect(await screen.findByText("Your move · 1")).toBeInTheDocument();
    expect(screen.getByTestId("ae-merge-for-me-button")).toBeInTheDocument();
    // The progress route answers again: the header and the pill count it on the owner.
    expect(await screen.findAllByText("1 on you")).toHaveLength(2);
    const list = client.getQueryData<{ items: AeWaitingItem[] }>(AE_WAITING_QUERY_KEY);
    expect(list!.items[0]).not.toHaveProperty("merging");
  });

  it("never names a merging wait as what the track waits on", async () => {
    // A server that still counts work behind it: the track does not blame the owner's merge.
    const held = { ...AE_PROGRESS_MERGING_SAMPLE, finish_basis: "lower_bound", behind_you: 1 };
    setup(held, null, [merging()]);
    await waitFor(async () => expect(await track()).toHaveTextContent("3 left"));
    expect(await track()).not.toHaveTextContent("after your");
    cleanup();
    setup(held, null, [aeMergingItemSample(SID, false) as AeWaitingItem]);
    await waitFor(async () => expect(await track()).toHaveTextContent("after your merge"));
  });

  /** A conflict on this chat's pull request, its fix sent to the chat when `fixing`. */
  const conflict = (fixing: boolean) =>
    ({
      id: "conflict:example/policies#625",
      kind: "conflict",
      text: "PR #625 (example/policies) conflicts with main: Tidy the policies",
      choices: [],
      pictures: [],
      session_id: SID,
      session_title: "Policy cleanup",
      asked_at: AE_PROGRESS_MERGING_NOW_MS / 1000 - 600,
      url: "https://github.com/example/policies/pull/625",
      can_fix: true,
      fix_sent_at: fixing ? AE_PROGRESS_MERGING_NOW_MS / 1000 - 60 : null,
      ...(fixing ? { fixing: true, fix_sent_to: SID, fix_chat_busy: true } : {}),
    }) as AeWaitingItem;

  it("never names a conflict whose fix is sent as what the track waits on", async () => {
    const held = { ...AE_PROGRESS_MERGING_SAMPLE, finish_basis: "lower_bound", behind_you: 1 };
    setup(held, null, [conflict(true)]);
    await waitFor(async () => expect(await track()).toHaveTextContent("3 left"));
    expect(await track()).not.toHaveTextContent("after your");
    cleanup();
    setup(held, null, [conflict(false)]);
    await waitFor(async () => expect(await track()).toHaveTextContent("after your merge"));
  });

  it("lists a sent fix in a timeline with no plan", async () => {
    setup(AE_PROGRESS_SAMPLE, null, [conflict(true)]);
    const sheet = await openSheet();
    expect(within(sheet).getByTestId("ae-fixing-row")).toHaveTextContent(
      /^PR #625 conflict: fix sent .+, working$/,
    );
  });

  it("a yes a new push voided counts on the owner as before", async () => {
    setup(AE_PROGRESS_MERGE_ON_YOU_SAMPLE, null, [
      aeMergingItemSample(SID, false) as AeWaitingItem,
    ]);
    const sheet = await openSheet();
    expect(sheet).toHaveTextContent("1 on you · 2 waiting to start");
    expect(screen.queryByTestId("ae-merging-row")).toBeNull();
    expect(screen.getByText("Your move · 1")).toBeInTheDocument();
    expect(screen.getByTestId("ae-merge-for-me-button")).toBeInTheDocument();
  });
});
