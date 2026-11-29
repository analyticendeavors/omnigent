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
