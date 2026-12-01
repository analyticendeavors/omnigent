import { describe, expect, it } from "vitest";
import {
  AE_PROGRESS_NO_RECORD_SAMPLE,
  AE_PROGRESS_SAMPLE,
  AE_PROGRESS_SAMPLE_NOW_MS as NOW,
  AE_PROGRESS_UNKNOWN_SAMPLE,
} from "@/components/aeProgress/aeProgressSample";
import {
  aeAboutClock,
  aeAskCounts,
  aeAskHeading,
  aeFinishText,
  aeMovedText,
  aeProgressOwner,
  aeProgressSegments,
  aeProgressShows,
  aeProgressSteps,
  aeShortClock,
  aeStartsAfter,
  aeStepTime,
  aeTrackLabel,
  aeTrackSummary,
  aeUnknownFinishText,
  aeUnplacedText,
  parseAeProgress,
} from "./aeProgress";

const full = parseAeProgress(AE_PROGRESS_SAMPLE)!;
const bare = parseAeProgress(AE_PROGRESS_NO_RECORD_SAMPLE)!;
const unknown = parseAeProgress(AE_PROGRESS_UNKNOWN_SAMPLE)!;
const steps = aeProgressSteps(full);
const byId = (id: string, view = full) => aeProgressSteps(view).find((s) => s.id === id)!;
const epoch = (hour: number, minute: number) =>
  new Date(2026, 10, 30, hour, minute).getTime() / 1000;
/** Newer ICU puts a narrow no-break space before AM/PM. */
const plain = (value: string | null) => value?.replace(/ /g, " ");

describe("parseAeProgress", () => {
  it("reads a full view", () => {
    expect(full.counts).toEqual({ done: 2, running: 2, total: 7 });
    expect(full.asks.map((a) => a.addedMin)).toEqual([null, 10, 5]);
    expect(byId("c3")).toMatchObject({
      remainingMin: 7,
      count: [2, 4],
      ownerLabel: "Builder chat",
    });
    expect(full.unplaced.map((u) => u.stale)).toEqual([false, true]);
  });

  it("reads a no-record view", () => {
    expect(bare).toMatchObject({ hasRecord: false, hidden: 12, finishAt: null });
    expect(bare.rows).toHaveLength(3);
    // No record, no progress, whatever rows the server built.
    expect(aeProgressShows(bare)).toBe(false);
    expect(aeProgressShows(full)).toBe(true);
    expect(aeProgressShows(null)).toBe(false);
  });

  it("takes every missing field", () => {
    const view = parseAeProgress({
      has_record: true,
      asks: [{ checkpoints: [{ name: "A", state: "done" }, { state: "dropped" }, null] }],
    })!;
    expect(view).toMatchObject({
      counts: { done: 1, running: 0, total: 1 },
      hidden: 0,
      finishUnknown: false,
      unknownStep: null,
      moved: null,
      rows: [],
      unplaced: [],
    });
    expect(view.asks[0]).toMatchObject({ addedMin: null, at: null, title: "" });
    expect(aeProgressSteps(view)[0]).toMatchObject({ after: [], over: false, remainingMin: null });
    expect(parseAeProgress({})).toMatchObject({ hasRecord: false, asks: [] });
    expect(aeProgressShows(parseAeProgress({}))).toBe(false);
    expect(parseAeProgress(null)).toBeNull();
    expect(parseAeProgress("nope")).toBeNull();
  });
});

describe("progress words", () => {
  it("tells clock times in the viewer's locale", () => {
    expect(plain(aeAboutClock(epoch(14, 30), "en-US", NOW))).toBe("about 2:30 PM");
    expect(aeShortClock(epoch(13, 12), "en-US", NOW)).toBe("1:12");
    expect(aeAboutClock(epoch(14, 30), "de-DE", NOW)).toBe("about 14:30");
  });

  it("tells each row's time", () => {
    const time = (id: string) => plain(aeStepTime(byId(id), NOW, "en-US"));
    expect(time("c1")).toBe("done 1:12");
    expect(time("c3")).toBe("about 7 min left");
    expect(time("c4")).toBe("about 17 min");
    expect(time("c5")).toBe("your step");
    const running = byId("c3");
    expect(aeStepTime({ ...running, over: true }, NOW)).toBe("running over");
    expect(aeStepTime({ ...running, remainingMin: null }, NOW)).toBe("9 min in");
    expect(aeStepTime({ ...running, state: "parked" }, NOW)).toBe("parked");
  });

  it("says unknown where nothing is measured", () => {
    expect(aeFinishText(unknown)).toBe("finish unknown");
    expect(aeUnknownFinishText(unknown)).toBe(
      "Finish unknown: no measured time yet for Three reviews and fixes",
    );
    expect(aeUnknownFinishText({ ...unknown, unknownStep: "gone" })).toBe("Finish unknown");
    expect(aeUnknownFinishText(full)).toBeNull();
    expect(aeStepTime(byId("c4", unknown), NOW)).toBe("time unknown");
    expect(aeStepTime(byId("c6", unknown), NOW)).toBe("4 min in");
    expect(aeStepTime(byId("c5", unknown), NOW)).toBe("your step");
    expect(aeTrackLabel(unknown)).toBe("Progress: 2 of 7 done, finish unknown. Open the timeline");
  });

  it("reads a figure under a minute as 1, and only a missing one as unknown", () => {
    for (const remainingMin of [0.2, 0.7, 0]) {
      expect(aeStepTime({ ...byId("c3"), remainingMin }, NOW)).toBe("about 1 min left");
      expect(aeStepTime({ ...byId("c4"), remainingMin }, NOW)).toBe("about 1 min");
    }
    expect(aeStepTime({ ...byId("c4"), remainingMin: null }, NOW)).toBe("time unknown");
    expect(aeStepTime({ ...byId("c4"), remainingMin: undefined }, NOW)).toBe("time unknown");
  });

  it("names the weekday of a time that is not today", () => {
    const afterMidnight = { ...full, finishAt: epoch(25, 0) };
    expect(plain(aeFinishText(afterMidnight, "en-US", NOW))).toBe("about 1:00 AM Tue");
    const yesterday = { ...byId("c1"), endedAt: epoch(-1, 12) };
    expect(aeStepTime(yesterday, NOW, "en-US")).toBe("done 11:12 Sun");
  });

  it("tells the finish, or nothing", () => {
    expect(plain(aeFinishText(full, "en-US", NOW))).toBe("about 2:30 PM");
    expect(aeFinishText(bare)).toBeNull();
  });

  it.each([
    ["still ahead", epoch(14, 30), "about 2:30 PM"],
    ["31 seconds ahead", NOW / 1000 + 31, "about 1:55 PM"],
    ["30 seconds ahead", NOW / 1000 + 30, null],
    ["past", epoch(13, 0), null],
    ["with no time", null, null],
  ])("tells the finish of a wait on the user %s", (_what, finishAt, told) => {
    const view = { ...full, waitsOnUser: true, finishAt };
    const finish = aeFinishText(view, "en-US", NOW);
    expect(finish === null ? null : plain(finish)).toBe(told);
    expect(plain(aeTrackLabel(view, "en-US", NOW))).toBe(
      `Progress: ${["2 of 7 done", told].filter(Boolean).join(", ")}. Open the timeline`,
    );
  });

  it.each([
    ["wait", "user", "clock stops here"],
    ["wait", "pr:example/orders-app#12", "clock stops here"],
    ["wait", "session:conv_builder", "time unknown"],
    ["build", "user", "time unknown"],
  ])("times a next %s step of %s as %s", (kind, owner, told) => {
    const row = { ...byId("c4"), remainingMin: null, kind, owner };
    expect(aeStepTime(row, NOW)).toBe(told);
    expect(aeStepTime({ ...row, remainingMin: 5 }, NOW)).toBe("about 5 min");
  });

  it("summarises the track", () => {
    expect(aeTrackSummary(full)).toEqual({ now: "Button and menu built", more: 1 });
    expect(plain(aeTrackLabel(full, "en-US", NOW))).toBe(
      "Progress: 2 of 7 done, about 2:30 PM. Open the timeline",
    );
  });

  it("names the close while the tray is open", () => {
    expect(aeTrackLabel(unknown, undefined, NOW, true)).toBe(
      "Progress: 2 of 7 done, finish unknown. Close the timeline",
    );
  });

  it("says how far the finish moved", () => {
    expect(plain(aeMovedText(full, "en-US", NOW))).toBe(
      "Finish moved from 2:15 PM to 2:30 PM: 2 asks added",
    );
    const moved = { ...full.moved!, asks: 1 };
    expect(aeMovedText({ ...full, moved }, "en-US", NOW)).toMatch(/: 1 ask added$/);
    expect(aeMovedText({ ...full, moved: { ...moved, before: moved.after } })).toBeNull();
    expect(aeMovedText(bare)).toBeNull();
  });

  it("lists one segment per counted step, in ask order", () => {
    expect(aeProgressSegments(full)).toEqual([
      "done",
      "done",
      "running",
      "next",
      "needs_you",
      "running",
      "next",
    ]);
    const ask = full.asks[0]!;
    const dropped = {
      ...ask,
      checkpoints: [...ask.checkpoints, { ...byId("c1"), state: "dropped" as const }],
    };
    expect(aeProgressSegments({ ...full, asks: [dropped] })).toHaveLength(5);
    expect(aeAskCounts(dropped)).toBe("2 of 5");
  });

  it("heads asks, unplaced messages and waiting steps", () => {
    expect(plain(aeAskHeading(0, epoch(13, 5), "en-US", NOW))).toBe("Ask 1 · 1:05 PM");
    expect(plain(aeAskHeading(1, epoch(13, 40), "en-US", NOW))).toBe("Ask 2 · added 1:40 PM");
    expect(aeAskHeading(2, null)).toBe("Ask 3");
    expect(plain(aeUnplacedText(epoch(13, 40), "en-US", NOW))).toBe(
      "New message at 1:40 PM, not placed yet",
    );
    expect(aeStartsAfter(byId("c7"), steps)).toBe("starts when Button and menu built is done");
    expect(aeStartsAfter(byId("c4"), steps)).toBeNull();
  });

  it("reads each owner", () => {
    expect(aeProgressOwner("session:conv_1")).toEqual({ kind: "session", id: "conv_1" });
    expect(aeProgressOwner("agent:a helper")).toEqual({ kind: "agent" });
    expect(aeProgressOwner("pr:o/r#7")).toEqual({
      kind: "pr",
      number: 7,
      url: "https://github.com/o/r/pull/7",
    });
    expect(aeProgressOwner("pr:javascript:alert(1)#1")).toEqual({ kind: "other" });
    expect(aeProgressOwner("session:../x")).toEqual({ kind: "other" });
    expect(aeProgressOwner("lead")).toEqual({ kind: "other" });
  });
});
