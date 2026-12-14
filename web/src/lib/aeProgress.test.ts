import { describe, expect, it } from "vitest";
import {
  AE_PROGRESS_MERGING_SAMPLE,
  AE_PROGRESS_NO_RECORD_SAMPLE,
  AE_PROGRESS_PLAN_NOW_MS as EVENING,
  AE_PROGRESS_PLAN_SAMPLE,
  AE_PROGRESS_SAMPLE,
  AE_PROGRESS_SAMPLE_NOW_MS as NOW,
  AE_PROGRESS_SEEN_SAMPLE,
  AE_PROGRESS_UNKNOWN_SAMPLE,
} from "@/components/aeProgress/aeProgressSample";
import {
  aeAboutClock,
  aeAnswerStarts,
  aeAskFinish,
  aeAskLine,
  aeBucketCounts,
  aeDoneToday,
  aeFinishedAsks,
  aeFinishText,
  aeLeft,
  aeLeftText,
  aeMachineFinishText,
  aeMachineUnknownText,
  aeMovedSince,
  aeMovedText,
  aeOwnerRole,
  aeProgressOwner,
  aeOnYou,
  aeLeftSegments,
  aeCapSegments,
  AE_SEGMENT_CAP,
  aeProgressSegments,
  aeProgressShows,
  aeProgressSteps,
  aeShortStepName,
  aeStartsAfter,
  aeSinceLines,
  aeStepTime,
  aeTrackFinish,
  aeTrackLabel,
  aeUnknownFinishText,
  aeUnplacedText,
  aeYourMoves,
  aeYourMoveTitle,
  parseAeProgress,
  parseAeProgressSeen,
} from "./aeProgress";

const full = parseAeProgress(AE_PROGRESS_SAMPLE)!;
const bare = parseAeProgress(AE_PROGRESS_NO_RECORD_SAMPLE)!;
const unknown = parseAeProgress(AE_PROGRESS_UNKNOWN_SAMPLE)!;
const steps = aeProgressSteps(full);
const byId = (id: string, view = full) => aeProgressSteps(view).find((s) => s.id === id)!;
const epoch = (hour: number, minute: number) =>
  new Date(2026, 10, 30, hour, minute).getTime() / 1000;
/** Newer ICU puts a narrow no-break space before AM/PM. */
const plain = (value: string | null | undefined) => value?.replace(/ /g, " ");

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
    expect(aeAboutClock(epoch(14, 30), "de-DE", NOW)).toBe("about 14:30");
  });

  it("tells each row's time", () => {
    const time = (id: string) => plain(aeStepTime(byId(id), NOW, "en-US"));
    expect(time("c1")).toBe("1:12 PM");
    expect(time("c3")).toBe("7 min left");
    expect(time("c4")).toBe("~17 min");
    expect(time("c5")).toBe("yours");
    expect(aeStepTime({ ...byId("c1"), endedAt: null }, NOW)).toBe("");
    expect(aeStepTime({ ...byId("c1"), state: "dropped" }, NOW)).toBe("dropped");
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
    expect(aeStepTime(byId("c4", unknown), NOW)).toBe("unknown");
    expect(aeStepTime(byId("c6", unknown), NOW)).toBe("4 min in");
    expect(aeStepTime(byId("c5", unknown), NOW)).toBe("yours");
    expect(aeTrackLabel(unknown)).toBe("Progress: 5 left, finish unknown. Open the timeline");
  });

  it("reads a figure under a minute as 1, and only a missing one as unknown", () => {
    for (const remainingMin of [0.2, 0.7, 0]) {
      expect(aeStepTime({ ...byId("c3"), remainingMin }, NOW)).toBe("1 min left");
      expect(aeStepTime({ ...byId("c4"), remainingMin }, NOW)).toBe("~1 min");
    }
    expect(aeStepTime({ ...byId("c4"), remainingMin: null }, NOW)).toBe("unknown");
    expect(aeStepTime({ ...byId("c4"), remainingMin: undefined }, NOW)).toBe("unknown");
  });

  it("names the weekday of a time that is not today", () => {
    const afterMidnight = { ...full, finishAt: epoch(25, 0) };
    expect(plain(aeFinishText(afterMidnight, "en-US", NOW))).toBe("about 1:00 AM Tue");
    expect(plain(aeTrackFinish(afterMidnight, "en-US", NOW))).toBe("~1:00 AM Tue");
    const yesterday = { ...byId("c1"), endedAt: epoch(-1, 12) };
    expect(plain(aeStepTime(yesterday, NOW, "en-US"))).toBe("11:12 PM Sun");
  });

  it("tells the finish, or nothing", () => {
    expect(plain(aeFinishText(full, "en-US", NOW))).toBe("about 2:30 PM");
    // The track's short finish carries no weekday today.
    expect(plain(aeTrackFinish(full, "en-US", NOW))).toBe("~2:30 PM");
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
      `Progress: ${["5 left", told].filter(Boolean).join(", ")}. Open the timeline`,
    );
  });

  it.each([
    ["wait", "user", "yours"],
    ["wait", "pr:example/orders-app#12", "on merge"],
    ["wait", "session:conv_builder", "unknown"],
    ["build", "user", "unknown"],
  ])("times a next %s step of %s as %s", (kind, owner, told) => {
    const row = { ...byId("c4"), remainingMin: null, kind, owner };
    expect(aeStepTime(row, NOW)).toBe(told);
    expect(aeStepTime({ ...row, remainingMin: 5 }, NOW)).toBe("~5 min");
  });

  it("labels the track from an older server's view", () => {
    expect(aeLeft(full)).toBe(5);
    expect(plain(aeTrackLabel(full, "en-US", NOW))).toBe(
      "Progress: 5 left, about 2:30 PM. Open the timeline",
    );
  });

  it("names the close while the tray is open", () => {
    expect(aeTrackLabel(unknown, undefined, NOW, true)).toBe(
      "Progress: 5 left, finish unknown. Close the timeline",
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

  it("colours an older server's user step amber only when it can be done now", () => {
    const view = parseAeProgress({
      has_record: true,
      asks: [
        {
          checkpoints: [
            { id: "a", name: "Build", state: "running", owner: "agent:Builder" },
            { id: "b", name: "Review", state: "next", owner: "user", after: ["a"] },
            { id: "c", name: "Sign off", state: "next", owner: "user" },
          ],
        },
      ],
    })!;
    expect(aeLeftSegments(view)).toEqual(["running", "you", "waiting"]);
  });

  it("scales a long chat's segments to the cap, every kind kept", () => {
    const long = [
      ...Array<"running">(3).fill("running"),
      ...Array<"you">(1).fill("you"),
      ...Array<"waiting">(116).fill("waiting"),
    ];
    const capped = aeCapSegments(long, AE_SEGMENT_CAP.blocks);
    expect(capped).toHaveLength(AE_SEGMENT_CAP.blocks);
    expect(capped.filter((s) => s === "you")).toHaveLength(1);
    expect(capped.filter((s) => s === "running")).toHaveLength(1);
    expect(capped.at(-1)).toBe("waiting");
    expect(aeCapSegments(long.slice(0, 10), AE_SEGMENT_CAP.blocks)).toEqual(long.slice(0, 10));
    const even = aeCapSegments([...Array(60).fill("running"), ...Array(60).fill("waiting")], 30);
    expect(even.filter((s) => s === "running")).toHaveLength(15);
  });

  it("sorts an older server's segments: done, running, on you, waiting", () => {
    expect(aeProgressSegments(full, NOW)).toEqual([
      "done",
      "done",
      "running",
      "running",
      "you",
      "waiting",
      "waiting",
    ]);
    const ask = full.asks[0]!;
    const dropped = {
      ...ask,
      checkpoints: [...ask.checkpoints, { ...byId("c1"), state: "dropped" as const }],
    };
    expect(aeProgressSegments({ ...full, asks: [dropped] }, NOW)).toHaveLength(5);
    // What is left: the open steps alone, a dropped one not among them.
    expect(aeLeftSegments({ ...full, asks: [dropped] })).not.toContain("done");
    expect(aeLeftSegments(full)).toEqual(["running", "running", "you", "waiting", "waiting"]);
    expect(aeAskLine(dropped, steps)).toMatchObject({ done: 2, total: 5, open: true });
  });

  it("heads unplaced messages and waiting steps", () => {
    expect(plain(aeUnplacedText(epoch(13, 40), "en-US", NOW))).toBe(
      "Not in the plan yet at 1:40 PM",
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

describe("the plan from a newer server", () => {
  const view = parseAeProgress(AE_PROGRESS_PLAN_SAMPLE)!;
  const live = aeProgressSteps(view);
  const ask = (id: string) => view.asks.find((one) => one.id === id)!;

  it("reads the buckets, the machine finish and the finished list", () => {
    expect(view.plan).toEqual({
      left: 15,
      onYou: 2,
      waiting: 8,
      merging: 0,
      machineFinishAt: AE_PROGRESS_PLAN_SAMPLE.machine_finish_at,
      machineUnknown: 0,
      onYouAfter: 4,
      finishBasis: null,
      behindYou: 0,
      overdue: 0,
      idle: 0,
    });
    expect(aeBucketCounts(view.plan!)).toEqual({ running: 5, merging: 0, onYou: 2, waiting: 8 });
    // An older server counted later waits in on_you: only on_you_now is on the user.
    const counts = { ...AE_PROGRESS_PLAN_SAMPLE.counts, on_you: 4, waiting: 6 };
    const old = {
      ...AE_PROGRESS_PLAN_SAMPLE,
      machine_unknown: undefined,
      on_you_after: undefined,
      counts,
    };
    expect(parseAeProgress(old)!.plan).toMatchObject({
      onYou: 2,
      waiting: 8,
      machineUnknown: null,
      onYouAfter: 4,
    });
    expect(aeLeftText(15)).toBe("15 left");
    expect(aeLeftText(0)).toBe("All done");
    expect(view.finished).toHaveLength(5);
    expect(ask("r4")).toMatchObject({ waitsOnYou: true, finishAt: null });
    expect(live.find((s) => s.id === "s11")).toMatchObject({
      unlocksAt: expect.any(Number),
      waitingSince: expect.any(Number),
    });
    // An older server's view has no plan, so the card draws its older header.
    expect(full.plan).toBeNull();
    expect(full.finished).toEqual([]);
  });

  it("counts done today from live steps and the finished list, once per id", () => {
    const done = aeDoneToday(view, EVENING);
    // Six live, four archived today; the one from yesterday is left out.
    expect(done).toHaveLength(10);
    expect(done[0]!.name).toBe("Regulars fix round 3 and merge main");
    expect(aeFinishedAsks(view, done)).toBe(3);
    const again = { ...view, finished: [...view.finished, { ...view.finished[0]!, id: "s4" }] };
    expect(aeDoneToday(again, EVENING)).toHaveLength(10);
    // A live ask that finished on an earlier day is not one finished today.
    const old = (EVENING - 86_400_000) / 1000;
    const stale = {
      ...view.asks[0]!,
      id: "old",
      checkpoints: view.asks[0]!.checkpoints.map((step) => ({
        ...step,
        id: `old-${step.id}`,
        state: "done" as const,
        endedAt: old,
      })),
    };
    const withStale = { ...view, asks: [...view.asks, stale] };
    expect(aeFinishedAsks(withStale, aeDoneToday(withStale, EVENING))).toBe(3);
    const fresh = {
      ...stale,
      checkpoints: stale.checkpoints.map((step, i) =>
        i === 0 ? { ...step, endedAt: null } : step,
      ),
    };
    const withFresh = { ...view, asks: [...view.asks, fresh] };
    expect(aeFinishedAsks(withFresh, aeDoneToday(withFresh, EVENING))).toBe(4);
  });

  it("draws what is left as one block per open step, with no done block", () => {
    expect(aeLeftSegments(view)).toEqual([
      ...Array(5).fill("running"),
      ...Array(2).fill("you"),
      ...Array(8).fill("waiting"),
    ]);
    expect(aeLeftSegments(view)).toEqual(aeProgressSegments(view, EVENING).slice(10));
  });

  it("sorts the bar: done today, running, on you, waiting", () => {
    const segments = aeProgressSegments(view, EVENING);
    expect(segments).toHaveLength(25);
    expect(segments.filter((s) => s === "done")).toHaveLength(10);
    expect(segments.slice(10, 15)).toEqual(Array(5).fill("running"));
    expect(segments.slice(15, 17)).toEqual(Array(2).fill("you"));
    expect(segments.slice(17)).toEqual(Array(8).fill("waiting"));
  });

  it("lists the reachable waits on the user, longest waiting first", () => {
    expect(aeYourMoves(view).map((s) => s.name)).toEqual([
      "Vote on Follow, On-sale, Access",
      "Send the Find the Others reply",
    ]);
    expect(aeYourMoveTitle(2)).toBe("Your move · 2");
  });

  it("tells the machine finish and what each answer starts", () => {
    expect(plain(aeMachineFinishText(view, "en-US", EVENING))).toBe("about 1:10 AM Wed");
    // The track's short finish: the weekday only because 1:10 AM is tomorrow.
    expect(plain(aeTrackFinish(view, "en-US", EVENING))).toBe("~1:10 AM Wed");
    expect(aeAnswerStarts(view, EVENING)).toBe("~45 min more");
    const none = live.map((s) => ({ ...s, unlocksAt: s.unlocksAt === null ? null : 0 }));
    const flat = { ...view, asks: [{ ...view.asks[0]!, checkpoints: none }] };
    expect(aeAnswerStarts(flat, EVENING)).toBeNull();
    const unmeasured = {
      ...view,
      plan: { ...view.plan!, machineFinishAt: null, machineUnknown: 1 },
      finishUnknown: true,
    };
    expect(aeMachineFinishText(unmeasured)).toBe("unknown");
    expect(aeTrackFinish(unmeasured)).toBe("finish unknown");
    const more = { ...view, plan: { ...view.plan!, machineUnknown: 2 } };
    expect(plain(aeTrackFinish(more, "en-US", EVENING))).toBe("~1:10 AM Wed+");
    expect(plain(aeTrackLabel(more, "en-US", EVENING))).toBe(
      "Progress: 15 left, 2 on you, machine work done about 1:10 AM Wed, plus 2 steps with no time yet. Open the timeline",
    );
    // A newer server with nothing unmeasured and no finish has none to tell.
    const nothing = { ...unmeasured, plan: { ...unmeasured.plan, machineUnknown: 0 } };
    expect(aeMachineFinishText(nothing)).toBeNull();
    // An older server sends no count: finish_unknown decides, as before.
    const older = { ...unmeasured, plan: { ...unmeasured.plan, machineUnknown: null } };
    expect(aeMachineFinishText(older)).toBe("unknown");
    expect(plain(aeTrackLabel(view, "en-US", EVENING))).toBe(
      "Progress: 15 left, 2 on you, machine work done about 1:10 AM Wed. Open the timeline",
    );
  });

  it("counts the machine steps with no time yet beside the finish", () => {
    expect(aeMachineUnknownText(view.plan!)).toBeNull();
    expect(aeMachineUnknownText({ ...view.plan!, machineUnknown: 1 })).toBe(
      "+1 step with no time yet",
    );
    expect(aeMachineUnknownText({ ...view.plan!, machineUnknown: 3 })).toBe(
      "+3 steps with no time yet",
    );
    expect(aeMachineUnknownText({ ...view.plan!, machineUnknown: null })).toBeNull();
  });

  it("writes one line per ask", () => {
    const regulars = aeAskLine(ask("r2"), live);
    expect(regulars).toMatchObject({ done: 4, total: 6, running: true });
    expect(regulars.doing).toBe("Reviewer on Regulars fix check 3");
    expect(regulars.segments).toEqual(["done", "done", "done", "done", "running", "waiting"]);
    expect(aeAskLine(ask("r1"), live).doing).toBe("PR #344 checks");
    const vote = aeAskLine(ask("r4"), live);
    expect(vote.doing).toBe("waits on you");
    expect(aeAskFinish(ask("r4"), vote)).toEqual({ text: "on you", yours: true });
    expect(plain(aeAskFinish(ask("r2"), regulars, "en-US", EVENING)?.text)).toBe("~11:30 PM");
    expect(aeAskLine(ask("r8"), live).doing).toBe("next: Timeline server build");
    // A reachable vote is amber; one behind the running audit waits like any other step.
    expect(vote.segments).toEqual(["done", "you", "waiting", "waiting"]);
    expect(aeAskLine(ask("r5"), live).segments).toEqual(["running", "waiting", "waiting"]);
  });

  it("names an agent's role, or Helper", () => {
    expect(aeOwnerRole("agent:Reviewer: fix check 3")).toBe("Reviewer");
    expect(aeOwnerRole("agent:date format")).toBe("Helper");
    expect(aeOwnerRole("agent:fix the thing: now")).toBe("Helper");
    expect(aeOwnerRole("lead")).toBe("Helper");
  });
});

describe("since the user looked", () => {
  const seen = parseAeProgressSeen(AE_PROGRESS_SEEN_SAMPLE)!;

  it("reads the seen answer, and a first look", () => {
    expect(seen.since).toMatchObject({ doneCount: 2, movedMin: 38 });
    // seen_at is this look; the previous one comes as since.from.
    expect(seen.seenAt).toBe(EVENING / 1000);
    expect(seen.since?.from).toBe(AE_PROGRESS_SEEN_SAMPLE.since.from);
    expect(parseAeProgressSeen({ seen_at: null, since: null })).toEqual({
      seenAt: null,
      since: null,
    });
    expect(parseAeProgressSeen("nope")).toBeNull();
  });

  it("writes four band lines at most", () => {
    expect(aeSinceLines(seen.since).map((line) => line.text)).toEqual([
      "Regulars fix round 3 merged with main",
      "Progress timeline chat opened",
      "2 asks: Sponsor credit vote pages, timeline redesign",
      "Finish moved +38 min",
    ]);
    const many = { ...seen.since!, doneCount: 7 };
    expect(aeSinceLines(many).map((line) => line.text)).toEqual([
      "Regulars fix round 3 merged with main",
      "+6 more done",
      "2 asks: Sponsor credit vote pages, timeline redesign",
      "Finish moved +38 min",
    ]);
    const quiet = { ...many, asksAdded: [], movedMin: 0 };
    expect(aeSinceLines(quiet).map((line) => line.kind)).toEqual(["done", "done", "more"]);
    expect(aeSinceLines({ ...quiet, done: [], doneCount: 0 })).toEqual([]);
    expect(aeSinceLines(null)).toEqual([]);
  });

  it("tells how far the machine finish moved", () => {
    expect(plain(aeMovedSince(seen, "en-US", EVENING)?.label)).toBe("Moved since 9:51 PM");
    expect(aeMovedSince(seen)?.by).toBe("+38 min (2 asks)");
    const noFrom = { ...seen, since: { ...seen.since!, from: null } };
    expect(aeMovedSince(noFrom)?.label).toBe("Moved since you looked");
    expect(aeMovedSince({ ...seen, since: { ...seen.since!, movedMin: 0 } })).toBeNull();
    expect(aeMovedSince(null)).toBeNull();
  });
});

describe("the questions-first pane's words", () => {
  const plan = parseAeProgress(AE_PROGRESS_PLAN_SAMPLE)!;

  it("reads a step's card and an ask's message, null when absent", () => {
    const raw = {
      ...AE_PROGRESS_PLAN_SAMPLE,
      asks: AE_PROGRESS_PLAN_SAMPLE.asks.map((ask) => ({
        ...ask,
        message_id: ask.id === "r6" ? "item_reply" : ask.message_id,
        checkpoints: ask.checkpoints.map((step) =>
          step.id === "s17" ? { ...step, card_id: "card_reply" } : step,
        ),
      })),
    };
    const view = parseAeProgress(raw)!;
    expect(view.asks.find((ask) => ask.id === "r6")!.messageId).toBe("item_reply");
    expect(byId("s17", view).cardId).toBe("card_reply");
    expect(plan.asks.find((ask) => ask.id === "r6")!.messageId).toBeNull();
    expect(byId("s17", plan).cardId).toBeNull();
  });

  it("cuts a long step name to 24 characters with an ellipsis", () => {
    expect(aeShortStepName("Button and menu built")).toBe("Button and menu built");
    expect(aeShortStepName("Polish audit on the live site and vote page")).toBe(
      "Polish audit on the live…",
    );
    expect(aeShortStepName("A".repeat(24))).toBe("A".repeat(24));
  });

  it("names the steps a wait follows by short labels when asked", () => {
    expect(aeStartsAfter(byId("s15", plan), aeProgressSteps(plan), 24)).toBe(
      "starts when Polish audit on the live… is done",
    );
    expect(aeStartsAfter(byId("s15", plan), aeProgressSteps(plan))).toBe(
      "starts when Polish audit on the live site and vote page is done",
    );
  });

  it("names the track by its pill's count, and the pill alone with no record", () => {
    expect(aeTrackLabel(plan, undefined, EVENING, false, 3)).toMatch(
      /^Progress: 15 left, 3 on you,/,
    );
    expect(aeTrackLabel(null, undefined, EVENING, false, 2)).toBe(
      "Waiting on you: 2. Open your questions",
    );
    expect(aeTrackLabel(null, undefined, EVENING, true, 1)).toBe(
      "Waiting on you: 1. Close your questions",
    );
  });
});

describe("a step with no question behind it", () => {
  const raw = (id: string, state: string, more: Record<string, unknown> = {}) => ({
    id,
    name: `Step ${id}`,
    kind: "wait",
    owner: "user",
    state,
    ...more,
  });
  const view = parseAeProgress({
    has_record: true,
    counts: { done: 0, total: 2, left: 2, on_you: 1, waiting: 1, running: 0 },
    machine_unknown: 0,
    asks: [
      {
        id: "a1",
        title: "T",
        checkpoints: [raw("asked", "needs_you"), raw("quiet", "next", { unasked: true })],
      },
    ],
  })!;
  const [asked, quiet] = aeProgressSteps(view);

  it("is not the user's, though the user owns it", () => {
    expect(aeOnYou(asked!)).toBe(true);
    expect(aeOnYou(quiet!)).toBe(false);
    expect(aeYourMoves(view).map((step) => step.id)).toEqual(["asked"]);
    expect(aeLeftSegments(view)).toEqual(["you", "waiting"]);
  });

  it("reads as waiting where a user's step reads as yours", () => {
    expect(aeStepTime(asked!, EVENING)).toBe("yours");
    expect(aeStepTime(quiet!, EVENING)).toBe("waiting");
  });
});

describe("a merge wait with the owner's yes at its head", () => {
  const view = parseAeProgress(AE_PROGRESS_MERGING_SAMPLE)!;
  const merge = aeProgressSteps(view).find((one) => one.id === "m")!;

  it("is its own bucket, merging when green, never on the owner", () => {
    expect(view.plan).toMatchObject({ left: 3, onYou: 0, waiting: 2, merging: 1 });
    expect(aeBucketCounts(view.plan!)).toEqual({ running: 0, merging: 1, onYou: 0, waiting: 2 });
    expect(merge.merging).toBe(true);
    expect(aeOnYou(merge)).toBe(false);
    expect(aeLeftSegments(view)).toEqual(["merging", "waiting", "waiting"]);
  });

  it("reads 0 merging from a server that does not send the count", () => {
    const { merging: _merging, ...counts } = AE_PROGRESS_MERGING_SAMPLE.counts;
    const old = parseAeProgress({ ...AE_PROGRESS_MERGING_SAMPLE, counts })!;
    expect(old.plan!.merging).toBe(0);
  });
});
