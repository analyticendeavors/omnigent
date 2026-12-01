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
