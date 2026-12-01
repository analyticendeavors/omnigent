// A chat's progress, as `GET /v1/ae/sessions/{id}/progress` tells it: the
// types, a tolerant parser (every field is optional on the wire) and the words
// the track and its timeline sheet show. Times are epoch seconds.

export type AeProgressState = "next" | "running" | "done" | "needs_you" | "dropped" | "parked";

export const AE_PROGRESS_STATE_LABEL: Record<AeProgressState, string> = {
  next: "Next",
  running: "Running",
  done: "Done",
  needs_you: "Needs you",
  dropped: "Dropped",
  parked: "Parked",
};

/** Past this many steps the track draws a segmented bar instead of dots. */
export const AE_PROGRESS_MAX_DOTS = 12;

/** Amber for words: the `warning` token is too pale to read on a light card. */
export const AE_PROGRESS_WARN_TEXT = "text-amber-700 dark:text-amber-400";

export interface AeProgressRow {
  name: string;
  /** "build", "review", "wait" and so on; empty when the server names none. */
  kind: string;
  state: AeProgressState;
  owner: string;
  ownerLabel: string | null;
  startedAt: number | null;
  endedAt: number | null;
  count: [number, number] | null;
}

export interface AeProgressCheckpoint extends AeProgressRow {
  id: string;
  remainingMin: number | null;
  over: boolean;
  after: string[];
}

export interface AeProgressAsk {
  id: string;
  title: string;
  at: number | null;
  addedMin: number | null;
  checkpoints: AeProgressCheckpoint[];
}

export interface AeProgressUnplaced {
  id: string;
  at: number | null;
  text: string;
  stale: boolean;
}

export interface AeProgressView {
  hasRecord: boolean;
  counts: { done: number; running: number; total: number };
  finishAt: number | null;
  /** Some step has no measured time, so no finish can be told. */
  finishUnknown: boolean;
  unknownStep: string | null;
  waitsOnUser: boolean;
  moved: { before: number; after: number; asks: number } | null;
  asks: AeProgressAsk[];
  rows: AeProgressRow[];
  hidden: number;
  unplaced: AeProgressUnplaced[];
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null;
const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function parseState(v: unknown): AeProgressState {
  return typeof v === "string" && Object.hasOwn(AE_PROGRESS_STATE_LABEL, v)
    ? (v as AeProgressState)
    : "next";
}

function parseRow(raw: Json): AeProgressRow {
  const pair = Array.isArray(raw.count) ? raw.count.map(num) : [];
  const [at, of] = pair;
  return {
    name: text(raw.name),
    kind: text(raw.kind),
    state: parseState(raw.state),
    owner: text(raw.owner),
    ownerLabel: text(raw.owner_label) || null,
    startedAt: num(raw.started_at),
    endedAt: num(raw.ended_at),
    count: at != null && of != null ? [at, of] : null,
  };
}

function parseCheckpoint(raw: Json): AeProgressCheckpoint {
  return {
    ...parseRow(raw),
    id: text(raw.id),
    remainingMin: num(raw.remaining_min),
    over: raw.over === true,
    after: Array.isArray(raw.after) ? raw.after.filter((v) => typeof v === "string") : [],
  };
}

/** The steps the counts, the dots and the bar cover: all but dropped and parked. */
const isCounted = (step: AeProgressRow) => step.state !== "dropped" && step.state !== "parked";

export function parseAeProgress(raw: unknown): AeProgressView | null {
  if (!isObject(raw)) return null;
  const asks = objects(raw.asks).map((ask) => ({
    id: text(ask.id),
    title: text(ask.title),
    at: num(ask.at),
    addedMin: num(ask.added_min),
    checkpoints: objects(ask.checkpoints).map(parseCheckpoint),
  }));
  const rows = objects(raw.rows).map(parseRow);
  const hidden = num(raw.hidden) ?? 0;
  const hasRecord = raw.has_record === true;
  const counted = (hasRecord ? asks.flatMap((ask) => ask.checkpoints) : rows).filter(isCounted);
  const counts = isObject(raw.counts) ? raw.counts : {};
  const moved = isObject(raw.moved) ? raw.moved : null;
  const before = num(moved?.before);
  const after = num(moved?.after);
  return {
    hasRecord,
    counts: {
      done: num(counts.done) ?? counted.filter((s) => s.state === "done").length,
      running: num(counts.running) ?? counted.filter((s) => s.state === "running").length,
      total: num(counts.total) ?? counted.length + (hasRecord ? 0 : hidden),
    },
    finishAt: num(raw.finish_at),
    finishUnknown: raw.finish_unknown === true,
    unknownStep: text(raw.unknown_step) || null,
    waitsOnUser: raw.waits_on_user === true,
    moved:
      before !== null && after !== null ? { before, after, asks: num(moved?.asks) ?? 0 } : null,
    asks,
    rows,
    hidden,
    unplaced: objects(raw.unplaced).map((message) => ({
      id: text(message.id),
      at: num(message.at),
      text: text(message.text),
      stale: message.stale === true,
    })),
  };
}

/** The view has something to draw: a record, or at least one server-built row. */
export const aeProgressShows = (view: AeProgressView | null | undefined): view is AeProgressView =>
  !!view && (view.hasRecord || view.rows.length > 0);

export function aeProgressSteps(view: AeProgressView): AeProgressCheckpoint[] {
  return view.asks.flatMap((ask) => ask.checkpoints);
}

/** One state per counted step, in ask order: the track's dots and the sheet's bar. */
export function aeProgressSegments(view: AeProgressView): AeProgressState[] {
  return aeProgressSteps(view)
    .filter(isCounted)
    .map((step) => step.state);
}

export function aeAskCounts(ask: AeProgressAsk): string {
  const counted = ask.checkpoints.filter(isCounted);
  return `${counted.filter((s) => s.state === "done").length} of ${counted.length}`;
}

function clockFormat(locale?: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
}

/** A time on another local day than today is followed by its short weekday. */
function onItsDay(clock: string, epochS: number, nowMs: number, locale?: string): string {
  const when = new Date(epochS * 1000);
  if (when.toDateString() === new Date(nowMs).toDateString()) return clock;
  return `${clock} ${new Intl.DateTimeFormat(locale, { weekday: "short" }).format(when)}`;
}

export function aeClock(epochS: number, locale?: string, nowMs = Date.now()): string {
  return onItsDay(clockFormat(locale).format(epochS * 1000), epochS, nowMs, locale);
}

/** The clock without its AM/PM, for a time already past ("done 1:12"). */
export function aeShortClock(epochS: number, locale?: string, nowMs = Date.now()): string {
  const clock = clockFormat(locale)
    .formatToParts(epochS * 1000)
    .filter((part) => part.type !== "dayPeriod")
    .map((part) => part.value)
    .join("")
    .trim();
  return onItsDay(clock, epochS, nowMs, locale);
}

export const aeAboutClock = (epochS: number, locale?: string, nowMs?: number) =>
  `about ${aeClock(epochS, locale, nowMs)}`;

/**
 * The work has reached the step that waits on the user. While that step is still
 * ahead, the finish is the time the clock will stop there.
 */
export const aeNeedsYou = (view: AeProgressView, nowMs = Date.now()) =>
  view.waitsOnUser && (view.finishAt === null || view.finishAt * 1000 - nowMs <= 30_000);

/** The one finish the track and the sheet header tell; null when there is none to tell. */
export function aeFinishText(view: AeProgressView, locale?: string, nowMs?: number): string | null {
  if (aeNeedsYou(view, nowMs)) return "needs you";
  if (view.finishUnknown) return "finish unknown";
  return view.finishAt === null ? null : aeAboutClock(view.finishAt, locale, nowMs);
}

const minutesIn = (startedAt: number, nowMs: number) =>
  `${Math.max(0, Math.floor((nowMs / 1000 - startedAt) / 60))} min in`;

/** Why there is no finish, naming the step with no measured time when it is on the page. */
export function aeUnknownFinishText(view: AeProgressView, nowMs?: number): string | null {
  if (!view.finishUnknown || aeNeedsYou(view, nowMs)) return null;
  const step = aeProgressSteps(view).find((other) => other.id === view.unknownStep);
  return step ? `Finish unknown: no measured time yet for ${step.name}` : "Finish unknown";
}

/** The time text on the right of a row. */
export function aeStepTime(
  step: AeProgressRow & { remainingMin?: number | null; over?: boolean },
  view: AeProgressView,
  nowMs: number,
  locale?: string,
): string {
  // Only a missing figure is unknown; a small one reads as 1, never "about 0 min".
  const figure = step.remainingMin ?? null;
  const left = figure === null ? null : Math.max(1, Math.round(figure));
  switch (step.state) {
    case "done":
      return step.endedAt === null ? "done" : `done ${aeShortClock(step.endedAt, locale, nowMs)}`;
    case "running":
      if (step.over) return "running over";
      if (left !== null) return `about ${left} min left`;
      // With no figure, how long it has run is the intended wording, not "unknown".
      return step.startedAt === null ? "running" : minutesIn(step.startedAt, nowMs);
    case "needs_you":
      if (view.waitsOnUser) return "clock stops here";
      return view.finishAt === null ? "needs you" : aeAboutClock(view.finishAt, locale, nowMs);
    case "next":
      if (left !== null) return `about ${left} min`;
      // A wait on the user or a pull request has no length: the finish stops there.
      return step.kind === "wait" && (step.owner === "user" || step.owner.startsWith("pr:"))
        ? "clock stops here"
        : "time unknown";
    default:
      return step.state;
  }
}

/** A running helper's "4 min in". */
export function aeRunningFor(step: AeProgressRow, nowMs: number): string | null {
  return step.state === "running" && step.startedAt !== null
    ? minutesIn(step.startedAt, nowMs)
    : null;
}

/** "starts when <step> is done", for a waiting step that names what it follows. */
export function aeStartsAfter(
  step: AeProgressCheckpoint,
  steps: AeProgressCheckpoint[],
): string | null {
  if (step.state !== "next") return null;
  const names = step.after
    .map((id) => steps.find((other) => other.id === id))
    .filter((other) => other !== undefined && other.state !== "done")
    .map((other) => other!.name);
  if (names.length === 0) return null;
  return `starts when ${names.join(" and ")} ${names.length === 1 ? "is" : "are"} done`;
}

export type AeProgressOwner =
  | { kind: "session"; id: string }
  | { kind: "agent" }
  | { kind: "pr"; number: number; url: string }
  | { kind: "other" };

export function aeProgressOwner(owner: string): AeProgressOwner {
  const session = /^session:([\w-]+)$/.exec(owner);
  if (session) return { kind: "session", id: session[1]! };
  if (owner.startsWith("agent:")) return { kind: "agent" };
  const pr = /^pr:([\w.-]+\/[\w.-]+)#(\d+)$/.exec(owner);
  if (pr) {
    return {
      kind: "pr",
      number: Number(pr[2]),
      url: `https://github.com/${pr[1]}/pull/${pr[2]}`,
    };
  }
  return { kind: "other" };
}

export const aeCountText = (view: AeProgressView) => `${view.counts.done} of ${view.counts.total}`;

/** The middle of the track: the running step, and how many more run beside it. */
export function aeTrackSummary(view: AeProgressView): { now: string | null; more: number } {
  const steps: AeProgressRow[] = view.hasRecord ? aeProgressSteps(view) : view.rows;
  const running = steps.filter((step) => step.state === "running");
  const more = Math.max(view.counts.running, running.length) - 1;
  return { now: running[0]?.name ?? null, more: running[0] ? more : 0 };
}

export function aeTrackLabel(view: AeProgressView, locale?: string, nowMs?: number): string {
  const count = `${aeCountText(view)} done`;
  const finish = aeFinishText(view, locale, nowMs);
  const told = view.hasRecord
    ? [count, finish].filter(Boolean).join(", ")
    : `no plan yet, ${count}`;
  return `Progress: ${told}. Open the timeline`;
}

export function aeMovedText(view: AeProgressView, locale?: string, nowMs?: number): string | null {
  if (!view.moved) return null;
  const { before, after, asks } = view.moved;
  const from = aeClock(before, locale, nowMs);
  const to = aeClock(after, locale, nowMs);
  if (from === to) return null;
  const why = asks > 0 ? `: ${asks} ${asks === 1 ? "ask" : "asks"} added` : "";
  return `Finish moved from ${from} to ${to}${why}`;
}

/** "Ask 1 · 1:05 PM"; every later one reads "Ask 2 · added 1:40 PM". */
export function aeAskHeading(
  index: number,
  at: number | null,
  locale?: string,
  nowMs?: number,
): string {
  const name = `Ask ${index + 1}`;
  if (at === null) return name;
  return `${name} · ${index > 0 ? "added " : ""}${aeClock(at, locale, nowMs)}`;
}

export function aeUnplacedText(at: number | null, locale?: string, nowMs?: number): string {
  const when = at === null ? "" : ` at ${aeClock(at, locale, nowMs)}`;
  return `New message${when}, not placed yet`;
}
