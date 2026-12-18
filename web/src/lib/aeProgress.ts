// A chat's progress, as `GET /v1/ae/sessions/{id}/progress` tells it: the
// types, a tolerant parser (every field is optional on the wire) and the words
// the track and its timeline sheet show. Times are epoch seconds.

export type AeProgressState = "next" | "running" | "done" | "needs_you" | "dropped" | "parked";

export const AE_PROGRESS_STATE_LABEL: Record<AeProgressState, string> = {
  next: "Next",
  running: "Running",
  done: "Done",
  needs_you: "Your step",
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
  /** Held for the user with no question behind it (the server's mark): it only waits. */
  unasked?: boolean;
  /** A merge wait whose one-time Merge for me yes is in at the head: it merges on its own. */
  merging?: boolean;
}

export interface AeProgressCheckpoint extends AeProgressRow {
  id: string;
  remainingMin: number | null;
  over: boolean;
  after: string[];
  /** A wait on the user: the machine finish of the work behind it if answered now; 0 when none. */
  unlocksAt: number | null;
  /** A wait on the user: when it became reachable. */
  waitingSince: number | null;
  /** The question card this user step waits on; null when it names none. */
  cardId: string | null;
}

export interface AeProgressAsk {
  id: string;
  title: string;
  at: number | null;
  addedMin: number | null;
  /** When this ask's machine steps are done; null when unknown or none are left. */
  finishAt: number | null;
  /** An open step of the user's in this ask is reachable now. */
  waitsOnYou: boolean;
  /** The chat message that set this ask; null when the server names none. */
  messageId: string | null;
  checkpoints: AeProgressCheckpoint[];
}

/** A step that finished in the last 48 h and left the live record. */
export interface AeProgressFinished {
  id: string;
  ask: string;
  askTitle: string;
  name: string;
  owner: string;
  ownerLabel: string | null;
  kind: string;
  endedAt: number | null;
}

/** The open steps by bucket, which sum to `left`, and the machine finish. Newer servers only. */
export interface AeProgressPlan {
  left: number;
  /** The user's steps they can act on now; one still behind open work counts as waiting. */
  onYou: number;
  waiting: number;
  /** Merge waits the owner said yes to at the head: they merge when checks are green. */
  merging?: number;
  /** When the measured open machine work not behind a wait on the user is done. */
  machineFinishAt: number | null;
  /** Reachable machine steps with no measured time, which the finish leaves out; null when old. */
  machineUnknown: number | null;
  /** The user's steps the machine work reaches, now or later: the forecast after its finish. */
  onYouAfter: number;
  /** "measured" when the machine finish covers all the work left; "lower_bound" otherwise. */
  finishBasis?: "measured" | "lower_bound" | null;
  /** Open machine steps behind a wait on the user or a merge. */
  behindYou?: number;
  /** Machine steps past their guessed time. */
  overdue?: number;
  /** Machine steps nobody is working on. */
  idle?: number;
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
  /** Null from a server that sends no `counts.left`: the card then draws its older header. */
  plan: AeProgressPlan | null;
  finished: AeProgressFinished[];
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
    // `queued`: its card is answered, or the yes on its look card is in; nothing left to do.
    ...(raw.unasked === true || raw.queued === true ? { unasked: true } : {}),
    ...(raw.merging === true ? { merging: true } : {}),
  };
}

function parseCheckpoint(raw: Json): AeProgressCheckpoint {
  return {
    ...parseRow(raw),
    id: text(raw.id),
    remainingMin: num(raw.remaining_min),
    over: raw.over === true,
    after: Array.isArray(raw.after) ? raw.after.filter((v) => typeof v === "string") : [],
    unlocksAt: num(raw.unlocks_at),
    waitingSince: num(raw.waiting_since),
    cardId: text(raw.card_id) || null,
  };
}

function parsePlan(counts: Json, raw: Json): AeProgressPlan | null {
  const left = num(counts.left);
  if (left === null) return null;
  const sent = num(counts.on_you) ?? 0;
  const machineUnknown = num(raw.machine_unknown);
  // An older server also counted the user's later steps in on_you; on_you_now is the reachable part.
  const onYou = machineUnknown === null ? Math.min(sent, num(counts.on_you_now) ?? 0) : sent;
  return {
    left,
    onYou,
    waiting: (num(counts.waiting) ?? 0) + sent - onYou,
    merging: num(counts.merging) ?? 0,
    machineFinishAt: num(raw.machine_finish_at),
    machineUnknown,
    // An older server's on_you counted every open user step, the nearest forecast it sends.
    onYouAfter: num(raw.on_you_after) ?? sent,
    finishBasis:
      raw.finish_basis === "measured" || raw.finish_basis === "lower_bound"
        ? raw.finish_basis
        : null,
    behindYou: num(raw.behind_you) ?? 0,
    overdue: num(raw.overdue) ?? 0,
    idle: num(raw.idle) ?? 0,
  };
}

/** What the owner's wait is, by the waiting item's kind: "vote", "merge", "answer". */
export function aeWaitWord(kind: string | null | undefined): string {
  switch (kind) {
    case "vote":
      return "vote";
    case "merge":
    case "conflict":
      return "merge";
    case "look":
      return "look";
    case "run":
      return "desktop run";
    case "task":
      return "step";
    case "stopped":
    case "stuck":
      return "restart";
    case "secret":
      return "key";
    case "rabbit":
      return "check";
    case "start":
      return "start";
    default:
      return "answer";
  }
}

/**
 * The track's line when no finish can be told (vote 3A): the counts and what holds the work up,
 * "1 overdue · after your vote". `wait` names the first thing on the owner; null when the finish
 * is measured or nothing late or held is known.
 */
export function aeTrackWaitLine(plan: AeProgressPlan | null, wait?: string | null): string | null {
  if (!plan || plan.finishBasis !== "lower_bound") return null;
  const parts: string[] = [];
  if (plan.overdue) parts.push(`${plan.overdue} overdue`);
  if (plan.idle) parts.push(`${plan.idle} idle`);
  if (plan.behindYou && wait) parts.push(`after your ${wait}`);
  return parts.length ? parts.join(" · ") : null;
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
    finishAt: num(ask.finish_at),
    waitsOnYou: ask.waits_on_you === true,
    messageId: text(ask.message_id) || null,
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
    plan: parsePlan(counts, raw),
    finished: objects(raw.finished).map((step) => ({
      id: text(step.id),
      ask: text(step.ask),
      askTitle: text(step.ask_title),
      name: text(step.name),
      owner: text(step.owner),
      ownerLabel: text(step.owner_label) || null,
      kind: text(step.kind),
      endedAt: num(step.ended_at),
    })),
  };
}

/** Progress is drawn only for a chat with a record: no list, no progress. */
export const aeProgressShows = (view: AeProgressView | null | undefined): view is AeProgressView =>
  !!view && view.hasRecord;

export function aeProgressSteps(view: AeProgressView): AeProgressCheckpoint[] {
  return view.asks.flatMap((ask) => ask.checkpoints);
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
  // A wait on the user is a plan entry, not a request: only the dock's own items ask.
  if (aeNeedsYou(view, nowMs)) return null;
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
  nowMs: number,
  locale?: string,
): string {
  // Only a missing figure is unknown; a small one reads as 1, never "about 0 min".
  const figure = step.remainingMin ?? null;
  const left = figure === null ? null : Math.max(1, Math.round(figure));
  switch (step.state) {
    case "done":
      // The row's check mark already says done; with no end time there is nothing to add.
      return step.endedAt === null ? "" : aeClock(step.endedAt, locale, nowMs);
    case "running":
      if (step.over) return "running over";
      if (left !== null) return `${left} min left`;
      // With no figure, how long it has run is the intended wording, not "unknown".
      return step.startedAt === null ? "running" : minutesIn(step.startedAt, nowMs);
    case "needs_you":
      return "yours";
    case "next":
      if (step.unasked) return "waiting";
      if (left !== null) return `~${left} min`;
      // A wait on the user or a pull request has no length: name what ends it.
      if (step.kind === "wait" && step.owner === "user") return "yours";
      return step.kind === "wait" && step.owner.startsWith("pr:") ? "on merge" : "unknown";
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

/** A step's name cut to `max` characters with an ellipsis, for a line that names it again. */
export function aeShortStepName(name: string, max = 24): string {
  const clean = name.trim();
  return clean.length > max ? `${clean.slice(0, max).trimEnd()}…` : clean;
}

/**
 * "starts when <step> is done", for a waiting step that names what it follows; with `max`,
 * each name is cut to that many characters (`aeShortStepName`).
 */
export function aeStartsAfter(
  step: AeProgressCheckpoint,
  steps: AeProgressCheckpoint[],
  max?: number,
): string | null {
  if (step.state !== "next") return null;
  const names = step.after
    .map((id) => steps.find((other) => other.id === id))
    .filter((other) => other !== undefined && other.state !== "done")
    .map((other) => (max === undefined ? other!.name : aeShortStepName(other!.name, max)));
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

/**
 * The track's short finish, "~3:24 PM" (the weekday only on another day): the
 * machine finish on a newer server, else the one finish. The label says it in full.
 */
export function aeTrackFinish(
  view: AeProgressView,
  locale?: string,
  nowMs?: number,
): string | null {
  if (!view.plan) {
    if (aeNeedsYou(view, nowMs)) return null;
    if (view.finishUnknown) return "finish unknown";
    return view.finishAt === null ? null : `~${aeClock(view.finishAt, locale, nowMs)}`;
  }
  const at = view.plan.machineFinishAt;
  // "+": steps with no measured time come on top of the measured finish.
  const more = (view.plan.machineUnknown ?? 0) > 0 ? "+" : "";
  if (at !== null) return `~${aeClock(at, locale, nowMs)}${more}`;
  return view.finishUnknown && view.plan.left > 0 ? "finish unknown" : null;
}

/**
 * The track button's name. `onYou` is what its pill counts (`aeOnYouCount`: this chat's open
 * questions and the steps on the user no question covers); with no view, the pill is alone.
 */
export function aeTrackLabel(
  view: AeProgressView | null,
  locale?: string,
  nowMs?: number,
  open = false,
  onYou = view?.plan?.onYou ?? 0,
  paused = 0,
): string {
  const held = paused > 0 ? `${paused} paused` : null;
  if (!view) {
    const waits = [held, onYou > 0 || !held ? String(onYou) : null].filter(Boolean).join(", ");
    return `Waiting on you: ${waits}. ${open ? "Close" : "Open"} your questions`;
  }
  const at = view.plan?.machineFinishAt ?? null;
  const finish = view.plan
    ? at === null
      ? aeTrackFinish(view, locale, nowMs)
      : `machine work done ${aeAboutClock(at, locale, nowMs)}`
    : aeFinishText(view, locale, nowMs);
  const unmeasured = at !== null && view.plan ? aeMachineUnknownText(view.plan) : null;
  const plus = unmeasured && `plus ${unmeasured.slice(1)}`;
  const parts = [
    aeLeftText(aeLeft(view)),
    held,
    onYou > 0 ? `${onYou} on you` : null,
    finish,
    plus,
  ];
  return `Progress: ${parts.filter(Boolean).join(", ")}. ${open ? "Close" : "Open"} the timeline`;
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

export function aeUnplacedText(at: number | null, locale?: string, nowMs?: number): string {
  const when = at === null ? "" : ` at ${aeClock(at, locale, nowMs)}`;
  return `Not in the plan yet${when}`;
}

// ---------------------------------------------------------------------------
// The plan: buckets, the machine finish, the user's moves and what finished.

/** A bar segment, sorted: done, running, merging when green, on the user, waiting to start. */
export type AeProgressSegment = "done" | "running" | "merging" | "you" | "waiting";

const SEGMENT_ORDER: AeProgressSegment[] = ["done", "running", "merging", "you", "waiting"];

/**
 * A step the user ends: theirs, marked as theirs, or a wait on a pull request's merge. One
 * the server marks `unasked` has no question behind it, so there is nothing to end yet; one
 * marked `merging` has the owner's yes and merges on its own.
 */
export const aeOnYou = (step: AeProgressRow) =>
  !step.unasked &&
  !step.merging &&
  (step.owner === "user" ||
    step.state === "needs_you" ||
    (step.kind === "wait" && step.owner.startsWith("pr:")));

const isOpen = (step: AeProgressRow) => isCounted(step) && step.state !== "done";

function bucket(step: AeProgressRow): AeProgressSegment {
  if (step.state === "done") return "done";
  if (step.merging) return "merging";
  if (aeOnYou(step)) return "you";
  return step.state === "running" ? "running" : "waiting";
}

const repeat = (segment: AeProgressSegment, times: number): AeProgressSegment[] =>
  Array.from({ length: Math.max(0, times) }, () => segment);

const sortSegments = (segments: AeProgressSegment[]) =>
  SEGMENT_ORDER.flatMap((one) => segments.filter((other) => other === one));

/**
 * Every step a step waits on is settled: done, dropped, parked, or gone from
 * the live record (the server keeps finished ones apart).
 */
export function aeReachable(step: AeProgressCheckpoint, steps: AeProgressCheckpoint[]): boolean {
  return step.after.every((id) => {
    const other = steps.find((one) => one.id === id);
    return !other || !isOpen(other);
  });
}

/**
 * The view as the server will draw it once the owner's yes is in for the pull request named by
 * *owner* (`pr:owner/repo#n`): each open, not yet merging wait on it is marked merging and moves
 * out of the bucket it was counted in (on you when reachable, else waiting). Anything else is
 * left as it is; the next read from the server replaces the guess.
 */
export function aeWithMerging(view: AeProgressView, owner: string): AeProgressView {
  const steps = aeProgressSteps(view);
  const want = owner.toLowerCase();
  const moved = steps.filter(
    (step) =>
      isOpen(step) && step.kind === "wait" && !step.merging && step.owner.toLowerCase() === want,
  );
  if (moved.length === 0) return view;
  const ids = new Set(moved.map((step) => step.id));
  let onYou = 0;
  let waiting = 0;
  let after = 0;
  for (const step of moved) {
    const where = bucket(step);
    if (where === "you") {
      after += 1;
      if (aeReachable(step, steps)) onYou += 1;
      else waiting += 1;
    } else if (where === "waiting") waiting += 1;
  }
  const asks = view.asks.map((ask) => ({
    ...ask,
    checkpoints: ask.checkpoints.map((cp) => (ids.has(cp.id) ? { ...cp, merging: true } : cp)),
  }));
  const plan = view.plan && {
    ...view.plan,
    onYou: Math.max(0, view.plan.onYou - onYou),
    waiting: Math.max(0, view.plan.waiting - waiting),
    merging: (view.plan.merging ?? 0) + moved.length,
    onYouAfter: Math.max(0, view.plan.onYouAfter - after),
  };
  return { ...view, asks, plan };
}

/**
 * The view once the owner has acted on the cards *cardIds* (2026-12-16): each open step linked to
 * one is on no one and counts as waiting, as the server draws it. The next read replaces the guess.
 */
export function aeWithActedCards(
  view: AeProgressView,
  cardIds: ReadonlySet<string>,
): AeProgressView {
  const steps = aeProgressSteps(view);
  const moved = steps.filter(
    (step) => isOpen(step) && aeOnYou(step) && step.cardId !== null && cardIds.has(step.cardId),
  );
  if (moved.length === 0) return view;
  const ids = new Set(moved.map((step) => step.id));
  const onYou = moved.filter((step) => aeReachable(step, steps)).length;
  return {
    ...view,
    asks: view.asks.map((ask) => ({
      ...ask,
      checkpoints: ask.checkpoints.map((cp) => (ids.has(cp.id) ? { ...cp, unasked: true } : cp)),
    })),
    plan: view.plan && {
      ...view.plan,
      onYou: Math.max(0, view.plan.onYou - onYou),
      waiting: view.plan.waiting + Math.min(onYou, view.plan.onYou),
      onYouAfter: Math.max(0, view.plan.onYouAfter - moved.length),
    },
  };
}

const sameDay = (epochS: number, nowMs: number) =>
  new Date(epochS * 1000).toDateString() === new Date(nowMs).toDateString();

export interface AeDoneStep {
  id: string;
  ask: string;
  askTitle: string;
  name: string;
  endedAt: number | null;
}

/**
 * The steps done today in the viewer's zone, newest first: live done steps
 * (one with no end time counts) and the server's finished list, once per id.
 */
export function aeDoneToday(view: AeProgressView, nowMs: number): AeDoneStep[] {
  const live: AeDoneStep[] = view.asks.flatMap((ask) =>
    ask.checkpoints
      .filter((step) => step.state === "done")
      .map((step) => ({
        id: step.id,
        ask: ask.id,
        askTitle: ask.title,
        name: step.name,
        endedAt: step.endedAt,
      })),
  );
  const ids = new Set(live.map((step) => step.id).filter(Boolean));
  const archived = view.finished.filter((step) => !step.id || !ids.has(step.id));
  return [...live, ...archived]
    .filter((step) => step.endedAt === null || sameDay(step.endedAt, nowMs))
    .sort((a, b) => (b.endedAt ?? Infinity) - (a.endedAt ?? Infinity));
}

/** Asks with every counted step done, live or only in the finished list. */
export function aeFinishedAsks(view: AeProgressView, done: AeDoneStep[]): number {
  const live = new Set(view.asks.map((ask) => ask.id));
  const today = new Set(done.map((step) => step.ask));
  // A live ask with nothing open counts only when one of its steps finished today.
  const whole = view.asks.filter(
    (ask) => ask.checkpoints.some(isCounted) && !ask.checkpoints.some(isOpen) && today.has(ask.id),
  ).length;
  const gone = new Set(done.map((step) => step.ask).filter((ask) => ask && !live.has(ask)));
  return whole + gone.size;
}

/** The track's and the sheet's bar: done today, then the open steps by bucket. */
export function aeProgressSegments(view: AeProgressView, nowMs: number): AeProgressSegment[] {
  const { plan } = view;
  if (!plan) return sortSegments(aeProgressSteps(view).filter(isCounted).map(bucket));
  const { running, merging, onYou, waiting } = aeBucketCounts(plan);
  return [
    ...repeat("done", aeDoneToday(view, nowMs).length),
    ...repeat("running", running),
    ...repeat("merging", merging),
    ...repeat("you", onYou),
    ...repeat("waiting", waiting),
  ];
}

/**
 * What is left, one block per open step: running, on the user, then waiting.
 * The closed track and the sheet's plan header both draw it; done steps stay words.
 */
export function aeLeftSegments(view: AeProgressView): AeProgressSegment[] {
  const { plan } = view;
  if (!plan) {
    const steps = aeProgressSteps(view);
    // Only a user step that can be acted on now is amber; a later one waits like any other.
    const open = steps.filter(isOpen);
    return sortSegments(
      open.map((s) => (aeOnYou(s) && !aeReachable(s, steps) ? "waiting" : bucket(s))),
    );
  }
  const { running, merging, onYou, waiting } = aeBucketCounts(plan);
  return [
    ...repeat("running", running),
    ...repeat("merging", merging),
    ...repeat("you", onYou),
    ...repeat("waiting", waiting),
  ];
}

/** Most segments each bar draws, so a long chat's blocks stay at least about 1 px wide. */
export const AE_SEGMENT_CAP = { blocks: 24, line: 30, sheet: 40 } as const;

/**
 * Sorted segments scaled down to `cap`, each kind in proportion, and every kind
 * present keeps at least one segment.
 */
export function aeCapSegments(segments: AeProgressSegment[], cap: number): AeProgressSegment[] {
  if (segments.length <= cap) return segments;
  const kinds = SEGMENT_ORDER.filter((kind) => segments.includes(kind));
  const exact = kinds.map(
    (kind) => (segments.filter((s) => s === kind).length * cap) / segments.length,
  );
  const shares = exact.map((n) => Math.max(1, Math.floor(n)));
  let spare = cap - shares.reduce((a, b) => a + b, 0);
  while (spare > 0) {
    const i = exact.reduce(
      (best, n, j) => (n - shares[j] > exact[best] - shares[best] ? j : best),
      0,
    );
    shares[i] += 1;
    spare -= 1;
  }
  while (spare < 0) {
    const i = shares.reduce((best, n, j) => (n > shares[best] ? j : best), 0);
    shares[i] -= 1;
    spare += 1;
  }
  return kinds.flatMap((kind, i) => repeat(kind, shares[i]));
}

/** Open steps, from the server's count when it sends one. */
export const aeLeft = (view: AeProgressView) =>
  view.plan?.left ?? aeProgressSteps(view).filter(isOpen).length;

/** "15 left", or "All done" once nothing is left. */
export function aeLeftText(left: number): string {
  return left === 0 ? "All done" : `${left} left`;
}

/**
 * "5 running", "1 merging when green", "4 on you", "6 waiting to start": the header's
 * second line.
 */
export function aeBucketCounts(plan: AeProgressPlan) {
  const merging = plan.merging ?? 0;
  return {
    running: Math.max(0, plan.left - plan.onYou - plan.waiting - merging),
    merging,
    onYou: plan.onYou,
    waiting: plan.waiting,
  };
}

/** The open waits on the user that can be answered now, longest waiting first. */
export function aeYourMoves(view: AeProgressView): AeProgressCheckpoint[] {
  const steps = aeProgressSteps(view);
  return steps
    .filter((step) => isOpen(step) && aeOnYou(step) && aeReachable(step, steps))
    .sort((a, b) => (a.waitingSince ?? Infinity) - (b.waitingSince ?? Infinity));
}

/** "Your move · 2". */
export const aeYourMoveTitle = (count: number) => `Your move · ${count}`;

/** The machine finish; "unknown" when only steps with no measured time are left. */
export function aeMachineFinishText(
  view: AeProgressView,
  locale?: string,
  nowMs?: number,
): string | null {
  const at = view.plan?.machineFinishAt ?? null;
  if (at !== null) return aeAboutClock(at, locale, nowMs);
  const unmeasured = view.plan?.machineUnknown ?? null;
  if (unmeasured !== null) return unmeasured > 0 ? "unknown" : null;
  return view.finishUnknown ? "unknown" : null;
}

/** "+2 steps with no time yet": the reachable machine steps the finish leaves out. */
export function aeMachineUnknownText(plan: AeProgressPlan): string | null {
  const count = plan.machineUnknown ?? 0;
  return count > 0 ? `+${count} ${count === 1 ? "step" : "steps"} with no time yet` : null;
}

/** "~45 min more": the most any one answer starts now; null when none starts anything measured. */
export function aeAnswerStarts(view: AeProgressView, nowMs: number): string | null {
  const most = Math.max(
    0,
    ...aeProgressSteps(view)
      .filter((step) => isOpen(step) && aeOnYou(step) && (step.unlocksAt ?? 0) > 0)
      .map((step) => (step.unlocksAt! * 1000 - nowMs) / 60_000),
  );
  return most > 0 ? `~${Math.max(1, Math.round(most))} min more` : null;
}

/** An agent's role, the word before the first colon of its description; else "Helper". */
export function aeOwnerRole(owner: string): string {
  const description = owner.startsWith("agent:") ? owner.slice("agent:".length) : "";
  const colon = description.indexOf(":");
  const role = colon > 0 ? description.slice(0, colon).trim() : "";
  return role && !/\s/.test(role) ? role : "Helper";
}

export interface AeAskLine {
  open: boolean;
  done: number;
  total: number;
  segments: AeProgressSegment[];
  /** What runs: "Reviewer on fix check 3", "PR #344 checks", "waits on you". */
  doing: string;
  running: boolean;
}

function whoRuns(step: AeProgressCheckpoint): string {
  const owner = aeProgressOwner(step.owner);
  if (owner.kind === "pr") return `PR #${owner.number} checks`;
  if (owner.kind === "agent") return `${aeOwnerRole(step.owner)} on ${step.name}`;
  if (owner.kind === "session") return `${step.ownerLabel ?? "Child chat"} on ${step.name}`;
  return step.name;
}

/** One ask's line: its count, its mini bar and what runs in it. */
export function aeAskLine(ask: AeProgressAsk, steps: AeProgressCheckpoint[]): AeAskLine {
  const counted = ask.checkpoints.filter(isCounted);
  const open = counted.filter(isOpen);
  const running = open.filter((step) => step.state === "running" && !aeOnYou(step));
  const waits = ask.waitsOnYou || open.some((s) => aeOnYou(s) && aeReachable(s, steps));
  const first = running[0];
  const doing = first
    ? `${whoRuns(first)}${running.length > 1 ? ` +${running.length - 1}` : ""}`
    : waits
      ? "waits on you"
      : open[0]
        ? `next: ${open[0].name}`
        : "";
  return {
    open: open.length > 0,
    done: counted.length - open.length,
    total: counted.length,
    // Only a user step that can be acted on now is amber; a later one waits like any other.
    segments: sortSegments(
      counted.map((s) =>
        isOpen(s) && aeOnYou(s) && !aeReachable(s, steps) ? "waiting" : bucket(s),
      ),
    ),
    doing,
    running: !!first,
  };
}

/** The ask row's right side: "on you" when the user can act now, else its machine finish. */
export function aeAskFinish(
  ask: AeProgressAsk,
  line: AeAskLine,
  locale?: string,
  nowMs?: number,
): { text: string; yours: boolean } | null {
  if (ask.waitsOnYou || (line.doing === "waits on you" && !line.running)) {
    return { text: "on you", yours: true };
  }
  return ask.finishAt === null
    ? null
    : { text: `~${aeClock(ask.finishAt, locale, nowMs)}`, yours: false };
}

// ---------------------------------------------------------------------------
// Since the user last looked: the answer of `POST .../progress/seen`.

export interface AeProgressSince {
  /** The previous look, when the server sends it as `since.from`. */
  from: number | null;
  done: { name: string; askTitle: string; endedAt: number | null }[];
  doneCount: number;
  asksAdded: { title: string; at: number | null }[];
  movedMin: number;
}

export interface AeProgressSeen {
  /** This look: the server's new stamp. */
  seenAt: number | null;
  /** Null on a first look. */
  since: AeProgressSince | null;
}

export function parseAeProgressSeen(raw: unknown): AeProgressSeen | null {
  if (!isObject(raw)) return null;
  const since = isObject(raw.since) ? raw.since : null;
  const done = objects(since?.done).map((step) => ({
    name: text(step.name),
    askTitle: text(step.ask_title),
    endedAt: num(step.ended_at),
  }));
  return {
    seenAt: num(raw.seen_at),
    since: since && {
      from: num(since.from),
      done,
      doneCount: Math.max(done.length, num(since.done_count) ?? 0),
      asksAdded: objects(since.asks_added).map((ask) => ({
        title: text(ask.title),
        at: num(ask.at),
      })),
      movedMin: Math.max(0, num(since.moved_min) ?? 0),
    },
  };
}

export type AeSinceLine =
  | { kind: "done"; text: string }
  | { kind: "more"; text: string }
  | { kind: "asks"; text: string }
  | { kind: "moved"; text: string };

/** The band's lines, four at most: done steps (two at most, then "+N more"), asks added, finish moved. */
export function aeSinceLines(since: AeProgressSince | null): AeSinceLine[] {
  if (!since) return [];
  const tail: AeSinceLine[] = [];
  const added = since.asksAdded.length;
  if (added > 0) {
    const titles = since.asksAdded
      .map((ask) => ask.title)
      .filter(Boolean)
      .join(", ");
    tail.push({
      kind: "asks",
      text: `${added} ${added === 1 ? "ask" : "asks"}${titles ? `: ${titles}` : ""}`,
    });
  }
  const moved = Math.round(since.movedMin);
  if (moved > 0) tail.push({ kind: "moved", text: `Finish moved +${moved} min` });
  const room = 4 - tail.length;
  const named = since.done.filter((step) => step.name);
  const extra = since.doneCount > Math.min(2, room, named.length);
  const shown = named.slice(0, extra ? Math.min(2, room - 1) : Math.min(2, room));
  const more = since.doneCount - shown.length;
  return [
    ...shown.map((step): AeSinceLine => ({ kind: "done", text: step.name })),
    ...(more > 0
      ? [
          {
            kind: "more",
            text: `+${more} more ${shown.length > 0 ? "done" : "steps done"}`,
          } as const,
        ]
      : []),
    ...tail,
  ];
}

/** "Moved since 9:51 PM" and "+38 min (2 asks)"; null when the finish did not move. */
export function aeMovedSince(
  seen: AeProgressSeen | null,
  locale?: string,
  nowMs?: number,
): { label: string; by: string } | null {
  const moved = Math.round(seen?.since?.movedMin ?? 0);
  if (!seen?.since || moved <= 0) return null;
  const asks = seen.since.asksAdded.length;
  return {
    label:
      seen.since.from === null
        ? "Moved since you looked"
        : `Moved since ${aeClock(seen.since.from, locale, nowMs)}`,
    by: `+${moved} min${asks > 0 ? ` (${asks} ${asks === 1 ? "ask" : "asks"})` : ""}`,
  };
}
