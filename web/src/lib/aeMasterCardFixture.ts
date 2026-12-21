// A server-shaped pop-up schema for the question card's tests (2026-11-29).
export const SESSION_ID = "0123456789abcdef0123456789abcdef";

type Obj = Record<string, unknown>;

/** Four choices for the login test question in the design reference. */
export const LOGIN_CHOICES: FixtureChoice[] = [
  {
    label: "Retry twice",
    means: "Call again up to two times, one second apart",
    recommended: true,
  },
  { label: "Poll for it", means: "Check every 200 ms for up to five seconds" },
  { label: "Freeze the clock", means: "Fake the time in the test so the token never expires" },
  { label: "Raise the timeout", means: "Wait once, for up to ten seconds" },
];

export interface FixtureChoice {
  label: string;
  means?: string;
  recommended?: boolean;
}

export function cardSchema(
  choices: FixtureChoice[] = [
    {
      label: "File it",
      means: "Ship the export without refunds; the refunds join goes to the Parking Lot",
      recommended: true,
    },
    { label: "Add it now", means: "About an hour more on this branch before the pull request" },
  ],
  extra: Obj = {},
): Record<string, unknown> {
  const rows = choices.map((c, i) => ({
    value: `${i + 1}. ${c.label}${c.recommended ? " (the session recommends)" : ""}`,
    n: i + 1,
    label: c.label,
    ...(c.means ? { means: c.means } : {}),
    recommended: c.recommended === true,
  }));
  const skip = { value: "Skip this one (ask me again later)", label: "Skip" };
  const stop = { value: "Stop for now (keep the other 1 for later)", label: "Stop, 1 more waits" };
  return {
    type: "object",
    properties: {
      choice: {
        type: "string",
        title: "message",
        enum: [...rows.map((r) => r.value), skip.value, stop.value],
      },
    },
    required: ["choice"],
    "x-ae-card": {
      v: 1,
      kind: "question",
      ref: "7Q2K",
      position: 2,
      total: 3,
      session: { id: SESSION_ID, title: "Add CSV export to orders report" },
      waited: "12 m",
      topic: "Refunds",
      quote:
        "The export works for orders and line items. Refunds need a join on the returns table that this branch does not have yet.",
      question:
        "Export refunds and partial returns in this pull request too, or file them for later?",
      choices: rows,
      skip,
      stop,
      ...extra,
    },
  };
}

/** A deep copy of a fixture with one change applied by `edit`. */
export function changed(
  schema: Record<string, unknown>,
  edit: (card: Obj, schema: Obj) => void,
): Record<string, unknown> {
  const copy = JSON.parse(JSON.stringify(schema)) as Obj;
  edit(copy["x-ae-card"] as Obj, copy);
  return copy;
}

const FINISHED_VALUES = ["Close ticked", "Leave all open", "Stop"];

/** A server-shaped finished-list pop-up schema: `count` rows, the first merged and ticked. */
export function finishedSchema(count = 3, extra: Obj = {}): Record<string, unknown> {
  const rows = Array.from({ length: count }, (_, i) => ({
    key: `s${i + 1}`,
    n: i + 1,
    session: { id: `${i}`.padStart(32, "a"), title: `Session ${i + 1}` },
    status: i === 2 ? "working" : "review",
    age: `${i + 1} h`,
    ticked: i === 0,
    ...(i === 0 ? { pr: { number: 418, more: 0, state: "merged" } } : {}),
    ...(i < 2 ? { line: `Shipped item ${i + 1}` } : {}),
  }));
  const properties: Obj = Object.fromEntries(
    rows.map((r) => [r.key, { type: "boolean", title: r.session.title, default: r.ticked }]),
  );
  properties.choice = { type: "string", title: "message", enum: FINISHED_VALUES };
  const [close, leave, stop] = FINISHED_VALUES.map((value) => ({ value, label: value }));
  return {
    type: "object",
    properties,
    required: ["choice"],
    "x-ae-card": {
      v: 1,
      kind: "finished",
      ref: "7Q2K",
      total: count,
      more: 0,
      rows,
      close,
      leave,
      stop,
      ...extra,
    },
  };
}

export interface AskFixtureChoice {
  label: string;
  means?: string;
  recommended?: boolean;
  relay?: boolean;
}

/** The typed field as `ask_card.typed_property` builds it (2026-12-21). */
export const TYPED_PROP = { type: "string", title: "Or type your own answer", maxLength: 2000 };

/** A tool-shaped ask pop-up schema (2026-11-29): a walk when `walk` is true, else Not now;
 * with `typed`, the typed field beside the choice and nothing required. */
export function askSchema(
  choices: AskFixtureChoice[] = [
    { label: "Hold for the thumbnail", recommended: true, relay: true },
    { label: "Upload now", relay: true },
  ],
  opts: {
    walk?: boolean;
    session?: boolean;
    waited?: string;
    typed?: boolean;
    extra?: Obj;
  } = {},
): Record<string, unknown> {
  const { walk = false, session = false, waited, typed = false, extra = {} } = opts;
  const rows = choices.map((c) => ({
    value: `${c.label}${c.recommended ? " (Recommended)" : ""}`,
    label: c.label,
    recommended: c.recommended === true,
    ...(c.means ? { means: c.means } : {}),
    ...(c.relay ? { relay: true } : {}),
  }));
  const footers = walk
    ? {
        skip: { value: "Skip this one (ask me again later)", label: "Skip" },
        stop: { value: "Stop for now (keep the other 8 for later)", label: "Stop, 8 more wait" },
      }
    : { notnow: { value: "Not now, nothing is sent", label: "Not now, nothing is sent" } };
  const values = [...rows.map((r) => r.value), ...Object.values(footers).map((f) => f.value)];
  return {
    type: "object",
    properties: {
      choice: { type: "string", title: "message", enum: values },
      ...(typed ? { typed_answer: TYPED_PROP } : {}),
    },
    ...(typed ? {} : { required: ["choice"] }),
    "x-ae-card": {
      v: 1,
      kind: "ask",
      question: "It asked in plain text: upload both cuts now, or hold for the thumbnail?",
      choices: rows,
      ...(session ? { session: { id: SESSION_ID, title: "Episode 4 redraw" } } : {}),
      ...(waited ? { waited } : {}),
      ...footers,
      ...extra,
    },
  };
}

const QUEUE_ID = (n: number) => n.toString(16).padStart(32, "0");

/** A tool-shaped queue pop-up schema (2026-11-30, patch 0478); `extra` is merged into the card. */
export function queueSchema(
  opts: {
    questions?: number;
    finished?: number;
    there?: number;
    titles?: string;
    extra?: Obj;
  } = {},
): Record<string, unknown> {
  const { questions = 4, finished = 2, there = 1, titles = "Session", extra = {} } = opts;
  const names = (n: number, base: number, reasons: boolean) =>
    Array.from({ length: Math.min(n, 3) }, (_, i) => ({
      id: QUEUE_ID(base + i + 1),
      title: `${titles} ${base + i + 1}`,
      ...(reasons ? { reason: "an MCP form" } : {}),
    }));
  const starts = [
    ...(questions
      ? [
          {
            value: "Start with the questions",
            label: "Start with the questions",
            first: "questions",
          },
        ]
      : []),
    ...(finished
      ? [
          {
            value: "Start with the finished ones",
            label: "Start with the finished ones",
            first: "finished",
          },
        ]
      : []),
  ];
  const values = [...starts.map((s) => s.value), "Not now"];
  return {
    type: "object",
    properties: { choice: { type: "string", title: "message", enum: values } },
    required: ["choice"],
    "x-ae-card": {
      v: 1,
      kind: "queue",
      total: questions + finished + there,
      questions: {
        count: questions,
        names: names(questions, 0, false),
        more: Math.max(questions - 3, 0),
        ...(questions ? { oldest: "2d 4h" } : {}),
      },
      finished: {
        count: finished,
        merged: Math.min(1, finished),
        names: names(finished, 10, false),
        more: Math.max(finished - 3, 0),
      },
      there: { count: there, names: names(there, 20, true), more: Math.max(there - 3, 0) },
      starts,
      notnow: { value: "Not now", label: "Not now" },
      ...extra,
    },
  };
}

const FIX_VALUES = ["Fix ticked", "Leave all", "Stop"];

/** A server-shaped fix-list pop-up schema: a ticked side chat, an unticked box fix, and a box
 * finding with no fix. */
export function fixSchema(extra: Obj = {}): Record<string, unknown> {
  const box = { topic: "box", family: null, what: "box" };
  const rows = [
    {
      key: "f1",
      n: 1,
      topic: "sessions",
      family: { id: "a".repeat(32), title: "Lead one" },
      what: "side_chat",
      subject: "Side talk",
      fix: "close_side",
      label: "Close side chat",
      ticked: true,
    },
    {
      key: "f2",
      n: 2,
      ...box,
      subject: "sample: folder of topic/two",
      fix: "host",
      label: "Remove it",
      ticked: false,
    },
    {
      key: "f3",
      n: 3,
      ...box,
      subject: "sample: unsent work on topic/three",
      fix: null,
      label: "",
      ticked: false,
    },
  ];
  const properties: Obj = {
    f1: { type: "boolean", title: "Side talk", default: true },
    f2: { type: "boolean", title: "sample", default: false },
    choice: { type: "string", title: "message", enum: FIX_VALUES },
  };
  const [fix, leave, stop] = FIX_VALUES.map((value) => ({ value, label: value }));
  return {
    type: "object",
    properties,
    required: ["choice"],
    "x-ae-card": {
      v: 1,
      kind: "fixes",
      ref: "7Q2K",
      total: 3,
      more: 0,
      rows,
      fix,
      leave,
      stop,
      ...extra,
    },
  };
}
