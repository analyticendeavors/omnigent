// Illustrative answers from the progress route, for the story and the tests:
// every name is made up. The clock is 1:55 PM on 2026-11-30, viewer's zone.

const at = (hour: number, minute: number) => new Date(2026, 10, 30, hour, minute).getTime() / 1000;

export const AE_PROGRESS_SAMPLE_NOW_MS = at(13, 55) * 1000;

const step = (id: string, ask: string, name: string, state: string, more: object = {}) => ({
  id,
  ask,
  name,
  state,
  kind: "build",
  owner: "lead",
  owner_label: "Lead",
  started_at: null,
  ended_at: null,
  remaining_min: null,
  over: false,
  count: null,
  after: [],
  ...more,
});

export const AE_PROGRESS_SAMPLE = {
  has_record: true,
  counts: { done: 2, running: 2, total: 7 },
  finish_at: at(14, 30),
  finish_unknown: false,
  unknown_step: null,
  waits_on_user: false,
  moved: { before: at(14, 15), after: at(14, 30), asks: 2 },
  asks: [
    {
      id: "a1",
      title: "Export button on the Orders page",
      message_id: null,
      at: at(13, 5),
      added_min: null,
      checkpoints: [
        step("c1", "a1", "Plan pinned", "done", { ended_at: at(13, 12) }),
        step("c2", "a1", "Export route built", "done", { ended_at: at(13, 31) }),
        step("c3", "a1", "Button and menu built", "running", {
          owner: "session:conv_builder",
          owner_label: "Builder chat",
          started_at: at(13, 46),
          remaining_min: 7,
          count: [2, 4],
        }),
        step("c4", "a1", "Three reviews and fixes", "next", { remaining_min: 17 }),
        step("c5", "a1", "Your Merge click", "needs_you", { owner: "user", owner_label: "You" }),
      ],
    },
    {
      id: "a2",
      title: "Date format setting for the CSV",
      message_id: null,
      at: at(13, 40),
      added_min: 10,
      checkpoints: [
        step("c6", "a2", "Date format setting", "running", {
          owner: "agent:date format",
          started_at: at(13, 51),
          remaining_min: 12,
        }),
      ],
    },
    {
      id: "a3",
      title: "Screenshot for the release notes",
      message_id: null,
      at: at(13, 52),
      added_min: 5,
      checkpoints: [
        step("c7", "a3", "Screenshot of the new menu", "next", {
          owner: "agent:screenshot",
          remaining_min: 4,
          after: ["c3"],
        }),
      ],
    },
  ],
  rows: [],
  hidden: 0,
  unplaced: [
    { id: "u1", at: at(13, 54), text: "Also sort the export by order date", stale: false },
    { id: "u2", at: at(13, 42), text: "Can the file name carry the date range", stale: true },
  ],
};

/** The same chat while two steps have no measured time yet. */
export const AE_PROGRESS_UNKNOWN_SAMPLE = {
  ...AE_PROGRESS_SAMPLE,
  finish_at: null,
  finish_unknown: true,
  unknown_step: "c4",
  moved: null,
  asks: AE_PROGRESS_SAMPLE.asks.map((ask) => ({
    ...ask,
    checkpoints: ask.checkpoints.map((c) =>
      c.id === "c4" || c.id === "c6" ? { ...c, remaining_min: null } : c,
    ),
  })),
};

export const AE_PROGRESS_CHILD_SAMPLE = {
  has_record: false,
  counts: { done: 1, running: 1, total: 4 },
  finish_at: null,
  waits_on_user: false,
  asks: [],
  rows: [
    { name: "Menu markup", state: "done", owner: "lead" },
    { name: "Button states", state: "running", owner: "lead" },
    { name: "Keyboard path", state: "next", owner: "lead" },
  ],
  hidden: 1,
  unplaced: [],
};

export const AE_PROGRESS_NO_RECORD_SAMPLE = {
  has_record: false,
  counts: { done: 2, running: 1, total: 15 },
  finish_at: null,
  waits_on_user: false,
  moved: null,
  asks: [],
  rows: [
    {
      name: "Read the order export code",
      state: "done",
      owner: "lead",
      owner_label: "Lead",
      started_at: at(13, 5),
      ended_at: at(13, 12),
      count: null,
    },
    {
      name: "Builder chat",
      state: "running",
      owner: "session:conv_builder",
      owner_label: "Builder chat",
      started_at: at(13, 46),
      ended_at: null,
      count: [2, 4],
    },
    {
      name: "Pull request checks",
      state: "next",
      owner: "pr:example/orders-app#12",
      owner_label: "Pull request #12",
      started_at: null,
      ended_at: null,
      count: null,
    },
  ],
  hidden: 12,
  unplaced: [],
};

/** Twelve counted steps and a long finish: the most dots the track has to hold. */
export const AE_PROGRESS_TWELVE_SAMPLE = {
  ...AE_PROGRESS_SAMPLE,
  counts: { done: 10, running: 1, total: 12 },
  finish_at: at(12, 30),
  moved: null,
  unplaced: [],
  asks: [
    {
      ...AE_PROGRESS_SAMPLE.asks[0]!,
      checkpoints: Array.from({ length: 12 }, (_, i) =>
        step(`t${i}`, "a1", `Step ${i + 1}`, i < 10 ? "done" : i === 10 ? "running" : "next", {
          remaining_min: i === 10 ? 0.4 : i === 11 ? 0.2 : null,
        }),
      ),
    },
  ],
};

/** The same, finishing after midnight, so the finish carries its weekday. */
export const AE_PROGRESS_TOMORROW_SAMPLE = {
  ...AE_PROGRESS_TWELVE_SAMPLE,
  finish_at: at(36, 30),
};

const withWait = (finishAt: number | null, wait: object) => ({
  ...AE_PROGRESS_SAMPLE,
  finish_at: finishAt,
  waits_on_user: true,
  asks: AE_PROGRESS_SAMPLE.asks.map((ask) => ({
    ...ask,
    checkpoints: ask.checkpoints.map((c) => (c.id === "c5" ? { ...c, kind: "wait", ...wait } : c)),
  })),
});

/** The wait on the user is still ahead: the finish is when the clock stops there. */
export const AE_PROGRESS_WAIT_AHEAD_SAMPLE = withWait(at(14, 30), { state: "next" });

/** The work has reached that wait. */
export const AE_PROGRESS_NEEDS_YOU_SAMPLE = withWait(null, { state: "needs_you" });

// ---------------------------------------------------------------------------
// A long evening's chat, from a newer server: 11 asks (3 of them finished and
// gone from the live record), 21 live steps, 4 waits on the user: 2 reachable
// (on you), 2 still behind open work (counted as waiting).
// Every name is made up. The clock is 10:01 PM on 2026-12-08, viewer's zone.

const pm = (hour: number, minute: number, day = 8) =>
  new Date(2026, 11, day, hour, minute).getTime() / 1000;

export const AE_PROGRESS_PLAN_NOW_MS = pm(22, 1) * 1000;

const REPO = "pr:example/drizzle";
const plan = (id: string, ask: string, name: string, state: string, more: object = {}) =>
  step(id, ask, name, state, { unlocks_at: null, waiting_since: null, ...more });
const done = (id: string, ask: string, name: string, endedAt: number) =>
  plan(id, ask, name, "done", {
    owner: "agent:Builder: " + name,
    owner_label: "Builder: " + name,
    ended_at: endedAt,
  });

export const AE_PROGRESS_PLAN_SAMPLE = {
  has_record: true,
  counts: { done: 6, running: 5, total: 21, left: 15, on_you: 2, on_you_now: 2, waiting: 8 },
  finish_at: pm(1, 55, 9),
  machine_finish_at: pm(1, 10, 9),
  machine_unknown: 0,
  on_you_after: 4,
  finish_unknown: false,
  unknown_step: null,
  waits_on_user: true,
  moved: null,
  asks: [
    {
      id: "r2",
      title: "Regulars 1A",
      message_id: null,
      at: pm(10, 26),
      added_min: null,
      finish_at: pm(23, 30),
      waits_on_you: false,
      checkpoints: [
        done("s1", "r2", "Regulars data model", pm(14, 12)),
        done("s2", "r2", "Regulars page build", pm(16, 40)),
        done("s3", "r2", "Regulars fix round 2", pm(19, 5)),
        done("s4", "r2", "Regulars fix round 3 and merge main", pm(21, 57)),
        plan("s5", "r2", "Regulars fix check 3", "running", {
          owner: "agent:Reviewer: fix check 3",
          owner_label: "Reviewer: fix check 3",
          kind: "review",
          started_at: pm(21, 57),
        }),
        plan("s6", "r2", "Regulars PR 346 CI, merge, deploy", "next", {
          owner: `${REPO}#346`,
          owner_label: "PR example/drizzle#346",
          remaining_min: 40,
          after: ["s5"],
        }),
      ],
    },
    {
      id: "r1",
      title: "Drizzle overnight build and merges",
      message_id: null,
      at: pm(9, 23),
      added_min: null,
      finish_at: pm(22, 43),
      waits_on_you: false,
      checkpoints: [
        done("s7", "r1", "Overnight build", pm(20, 31)),
        plan("s8", "r1", "Cleanup PR 344 CI, merge, deploy", "running", {
          owner: `${REPO}#344`,
          owner_label: "PR example/drizzle#344",
          started_at: pm(21, 30),
          remaining_min: 38,
        }),
      ],
    },
    {
      id: "r3",
      title: "Calendar event pictures",
      message_id: null,
      at: pm(15, 2),
      added_min: 30,
      finish_at: pm(22, 20),
      waits_on_you: false,
      checkpoints: [
        plan("s9", "r3", "Calendar pictures PR 345 CI", "running", {
          owner: `${REPO}#345`,
          owner_label: "PR example/drizzle#345",
          started_at: pm(21, 50),
          remaining_min: 19,
        }),
      ],
    },
    {
      id: "r4",
      title: "Big group; Follow, On-sale, Access",
      message_id: null,
      at: pm(17, 44),
      added_min: 60,
      finish_at: null,
      waits_on_you: true,
      checkpoints: [
        done("s10", "r4", "Follow, On-sale, Access vote page", pm(20, 59)),
        plan("s11", "r4", "Vote on Follow, On-sale, Access", "needs_you", {
          owner: "user",
          owner_label: "You",
          kind: "wait",
          after: ["s10"],
          waiting_since: pm(20, 59),
          unlocks_at: pm(22, 46),
        }),
        plan("s12", "r4", "Build the picked option", "next", {
          owner: "agent:Builder: picked option",
          remaining_min: 35,
          after: ["s11"],
        }),
        plan("s13", "r4", "Review the picked option", "next", {
          owner: "agent:Reviewer: picked option",
          remaining_min: 10,
          after: ["s12"],
        }),
      ],
    },
    {
      id: "r5",
      title: "Polish audit, top nav",
      message_id: null,
      at: pm(12, 4),
      added_min: 25,
      finish_at: pm(23, 10),
      waits_on_you: false,
      checkpoints: [
        plan("s14", "r5", "Polish audit on the live site and vote page", "running", {
          owner: "agent:Auditor: live site and vote page",
          started_at: pm(21, 39),
          remaining_min: 15,
        }),
        plan("s15", "r5", "Vote on the polish changes", "next", {
          owner: "user",
          owner_label: "You",
          kind: "wait",
          after: ["s14"],
          unlocks_at: pm(22, 40),
        }),
        plan("s16", "r5", "Polish fixes", "next", {
          owner: "agent:Builder: polish fixes",
          remaining_min: 30,
          after: ["s15"],
        }),
      ],
    },
    {
      id: "r6",
      title: "Find the Others reply",
      message_id: null,
      at: pm(21, 41),
      added_min: 0,
      finish_at: null,
      waits_on_you: true,
      checkpoints: [
        plan("s17", "r6", "Send the Find the Others reply", "next", {
          owner: "user",
          owner_label: "You",
          kind: "wait",
          waiting_since: pm(21, 41),
          unlocks_at: 0,
        }),
      ],
    },
    {
      id: "r7",
      title: "Sponsor credit vote pages",
      message_id: null,
      at: pm(21, 53),
      added_min: 20,
      finish_at: pm(22, 25),
      waits_on_you: false,
      checkpoints: [
        plan("s18", "r7", "Sponsor credit vote pages", "running", {
          owner: "agent:Builder: sponsor credit vote pages",
          started_at: pm(21, 55),
          remaining_min: 24,
        }),
        plan("s19", "r7", "Vote on sponsor credit", "next", {
          owner: "user",
          owner_label: "You",
          kind: "wait",
          after: ["s18"],
          unlocks_at: 0,
        }),
      ],
    },
    {
      id: "r8",
      title: "Timeline redesign",
      message_id: null,
      at: pm(21, 58),
      added_min: 18,
      finish_at: pm(1, 10, 9),
      waits_on_you: false,
      checkpoints: [
        plan("s20", "r8", "Timeline server build", "next", {
          owner: "agent:Builder: timeline server",
          remaining_min: 90,
          after: ["s5"],
        }),
        plan("s21", "r8", "Timeline web build", "next", {
          owner: "agent:Builder: timeline web",
          remaining_min: 95,
          after: ["s20"],
        }),
      ],
    },
  ],
  rows: [],
  hidden: 0,
  unplaced: [],
  finished: [
    {
      id: "f1",
      ask: "r9",
      ask_title: "Progress timeline chat",
      name: "Progress timeline chat opened",
      owner: "lead",
      owner_label: "Lead",
      kind: "build",
      ended_at: pm(21, 52),
    },
    {
      id: "f2",
      ask: "r10",
      ask_title: "Wall overnight checks",
      name: "Wall checks green",
      owner: "lead",
      owner_label: "Lead",
      kind: "build",
      ended_at: pm(19, 40),
    },
    {
      id: "f3",
      ask: "r10",
      ask_title: "Wall overnight checks",
      name: "Wall deploy",
      owner: "lead",
      owner_label: "Lead",
      kind: "build",
      ended_at: pm(18, 2),
    },
    {
      id: "f4",
      ask: "r11",
      ask_title: "Venue sources sweep",
      name: "Venue sources sweep",
      owner: "agent:Helper sweep",
      owner_label: "Helper sweep",
      kind: "build",
      ended_at: pm(15, 15),
    },
    {
      id: "f0",
      ask: "r12",
      ask_title: "Yesterday's ask",
      name: "Done yesterday",
      owner: "lead",
      owner_label: "Lead",
      kind: "build",
      ended_at: pm(23, 0, 7),
    },
  ],
};

/** What `POST .../progress/seen` answers on the second look of the evening. */
export const AE_PROGRESS_SEEN_SAMPLE = {
  seen_at: AE_PROGRESS_PLAN_NOW_MS / 1000,
  since: {
    from: pm(21, 51),
    done: [
      {
        name: "Regulars fix round 3 merged with main",
        ask_title: "Regulars 1A",
        ended_at: pm(21, 57),
      },
      {
        name: "Progress timeline chat opened",
        ask_title: "Progress timeline chat",
        ended_at: pm(21, 52),
      },
    ],
    done_count: 2,
    asks_added: [
      { title: "Sponsor credit vote pages", at: pm(21, 53) },
      { title: "timeline redesign", at: pm(21, 58) },
    ],
    moved_min: 38,
  },
};

/** The plan sample with one reachable machine step that has no measured time yet. */
export const AE_PROGRESS_PLAN_UNMEASURED_SAMPLE = {
  ...AE_PROGRESS_PLAN_SAMPLE,
  machine_unknown: 1,
};

/** The plan sample with a 60-step first ask, for the mini bar's width bound. */
export const AE_PROGRESS_LONG_ASK_SAMPLE = {
  ...AE_PROGRESS_PLAN_SAMPLE,
  asks: [
    {
      ...AE_PROGRESS_PLAN_SAMPLE.asks[0]!,
      title: "Sixty-step migration",
      checkpoints: Array.from({ length: 60 }, (_, i) =>
        i < 30
          ? done(`l${i}`, "r2", `Migrate table ${i + 1}`, pm(20, i))
          : plan(`l${i}`, "r2", `Migrate table ${i + 1}`, i === 30 ? "running" : "next", {
              owner: "agent:Builder: migration",
              owner_label: "Builder: migration",
              started_at: i === 30 ? pm(21, 30) : null,
            }),
      ),
    },
    ...AE_PROGRESS_PLAN_SAMPLE.asks.slice(1),
  ],
};

/**
 * The closed bar's shape: 14 left (5 running, 2 on you, 7 waiting), machine work done today.
 * The last timeline step is left out, so the sheet lists the same 14.
 */
export const AE_PROGRESS_LEFT_SAMPLE = {
  ...AE_PROGRESS_PLAN_SAMPLE,
  counts: { ...AE_PROGRESS_PLAN_SAMPLE.counts, total: 20, left: 14, waiting: 7 },
  machine_finish_at: pm(23, 24),
  asks: AE_PROGRESS_PLAN_SAMPLE.asks.map((ask) => ({
    ...ask,
    checkpoints: ask.checkpoints.filter((one) => one.id !== "s21"),
  })),
};

// ---------------------------------------------------------------------------
// A merge that merges on its own: the owner's Merge for me yes is in at the head (10:14 AM)
// and 1 of 4 checks passed. 3 left: the merge wait, merging when green, and 2 steps waiting
// to start; 17 done today. The clock is 10:30 AM on 2026-12-14, viewer's zone.

const dec14 = (hour: number, minute: number) => pm(hour, minute, 14);

export const AE_PROGRESS_MERGING_NOW_MS = dec14(10, 30) * 1000;
const MERGE_HEAD = `e7d2667${"0".repeat(33)}`;

export const AE_PROGRESS_MERGING_SAMPLE = {
  has_record: true,
  counts: {
    done: 17,
    running: 0,
    total: 20,
    left: 3,
    on_you: 0,
    on_you_now: 0,
    waiting: 2,
    merging: 1,
  },
  finish_at: null,
  machine_finish_at: null,
  machine_unknown: 0,
  on_you_after: 0,
  finish_unknown: false,
  unknown_step: null,
  waits_on_user: false,
  moved: null,
  asks: [
    {
      id: "p1",
      title: "Policy cleanup",
      message_id: null,
      at: dec14(8, 0),
      added_min: null,
      finish_at: null,
      waits_on_you: false,
      checkpoints: [
        ...Array.from({ length: 17 }, (_, i) =>
          done(`d${i}`, "p1", `Policy step ${i + 1}`, dec14(8, 10 + i * 3)),
        ),
        plan("m", "p1", "Merge policy PR 625", "next", {
          kind: "wait",
          owner: "pr:example/policies#625",
          owner_label: "PR example/policies#625",
          unasked: true,
          merging: true,
        }),
        plan("n1", "p1", "Deploy the policy", "next", { after: ["m"] }),
        plan("n2", "p1", "Check the deploy", "next", { after: ["n1"] }),
      ],
    },
  ],
  rows: [],
  unplaced: [],
  finished: [],
};

/** The same chat once the yes is gone (taken back, or a new push): the merge is on the owner. */
export const AE_PROGRESS_MERGE_ON_YOU_SAMPLE = {
  ...AE_PROGRESS_MERGING_SAMPLE,
  counts: { ...AE_PROGRESS_MERGING_SAMPLE.counts, on_you: 1, on_you_now: 1, merging: 0 },
  on_you_after: 0,
  waits_on_user: true,
  asks: AE_PROGRESS_MERGING_SAMPLE.asks.map((ask) => ({
    ...ask,
    waits_on_you: true,
    checkpoints: ask.checkpoints.map((one) =>
      one.id === "m"
        ? { ...one, unasked: undefined, merging: undefined, waiting_since: dec14(10, 2) }
        : one,
    ),
  })),
};

/** The same chat before any yes, its checks still running (2026-12-22): the merge is on no one. */
export const AE_PROGRESS_GETTING_READY_SAMPLE = {
  ...AE_PROGRESS_MERGING_SAMPLE,
  counts: { ...AE_PROGRESS_MERGING_SAMPLE.counts, waiting: 3, merging: 0 },
  asks: AE_PROGRESS_MERGING_SAMPLE.asks.map((ask) => ({
    ...ask,
    checkpoints: ask.checkpoints.map((one) =>
      one.id === "m" ? { ...one, merging: undefined, getting_ready: true } : one,
    ),
  })),
};

/** The waiting list's item for a merge that is not ready, in chat `sessionId`. */
export function aeGettingReadyItemSample(sessionId: string, pr: Record<string, unknown> = {}) {
  const item = aeMergingItemSample(sessionId, false);
  const facts = { ...item.pr, checks_passed: 6, checks_total: 8, review_recorded: true, ...pr };
  return { ...item, id: `prstep:${sessionId}:${facts.number}`, getting_ready: true, pr: facts };
}

/** The same merge with the owner's press held through GitHub's hourly limit (2026-12-22). */
export function aeKeptItemSample(sessionId: string, pr: Record<string, unknown> = {}) {
  const item = aeMergingItemSample(sessionId);
  const kept = { at: dec14(10, 14), head: MERGE_HEAD, until: dec14(10, 51) };
  const facts = { checks_passed: 4, review_recorded: true, yes: null, kept };
  return { ...item, pr: { ...item.pr, ...facts, ...pr } };
}

/** The waiting list's item for that merge wait, in chat `sessionId`; `yes` false once it is gone. */
export function aeMergingItemSample(sessionId: string, yes = true) {
  return {
    id: `prstep:${sessionId}:m`,
    step_id: "m",
    kind: "task",
    text: "Merge policy PR 625",
    choices: [],
    pictures: [],
    session_id: sessionId,
    session_title: "Policy cleanup",
    asked_at: dec14(10, 2),
    url: `/c/${sessionId}`,
    pr: {
      url: "https://github.com/example/policies/pull/625",
      repo: "example/policies",
      number: 625,
      title: "Tidy the policies",
      head: MERGE_HEAD,
      state: "open",
      draft: false,
      checks_passed: 1,
      checks_total: 4,
      review_recorded: false,
      needs_look: null,
      yes: yes ? { at: dec14(10, 14), head: MERGE_HEAD, covers_look: false } : null,
      look_approved: false,
    },
    ...(yes ? { merging: true } : {}),
  };
}
