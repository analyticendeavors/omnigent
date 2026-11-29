// A server-shaped pop-up schema for the question card's tests (2026-11-29).
export const SESSION_ID = "0123456789abcdef0123456789abcdef";

type Obj = Record<string, unknown>;

export interface FixtureChoice {
  label: string;
  means?: string;
  recommended?: boolean;
}

export function cardSchema(
  choices: FixtureChoice[] = [
    { label: "File it", means: "Ship without refunds", recommended: true },
    { label: "Add it now", means: "About an hour more" },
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
      session: { id: SESSION_ID, title: "Add CSV export" },
      waited: "12 m",
      topic: "Refunds",
      quote: "The export works for orders.",
      question: "Export refunds too?",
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
