// The access card in the chat (omnigent-ae, 2026-12-24): an agent asks for one job outside the
// box, and the owner's yes on this ticket lets the server do it once, or opens a timed window for
// restarts. The agent's reason is drawn as plain text, never markdown. Rules in AeAccess.css.

import { QueryClientContext, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import { aeAgentLabel } from "@/components/aeSessionContext";
import {
  AE_ICON_BOX,
  AE_ICON_CLOCK,
  AE_ICON_SHIELD_LOCK,
  AE_ICON_SLIDERS,
  type AeAccessJob,
  type AeAccessPress,
  type AeAccessRequest,
  aeAccessCardMounted,
  aeAccessJustEnded,
  aeAccessOpen,
  pressAeAccess,
  reloadAeAccessRequests,
  useAeAccessRequests,
} from "@/lib/aeAccessRequest";
import { aeClock } from "@/lib/aeProgress";
import { AE_ICON_INFO, AE_ICON_KEY, aeSecretDay } from "@/lib/aeSecretRequest";
import { AeTablerSvg } from "@/lib/aeTablerIcon";
import type { AeTablerIconNode } from "@/lib/aeTablerIconData";
import { ApiError } from "@/lib/sessionsApi";
import { useChatStore } from "@/store/chatStore";
import "./AeAccess.css";

/** The longest reason drawn without a press on "Show all". */
export const AE_ACCESS_REASON_MAX = 280;

const RING = 2 * Math.PI * 28;
const LOST = "The connection was lost, so it is not sure your answer arrived. Reload the page.";
const LOST_STILL = "The connection was lost and nothing changed. Press again.";

const JOB_ICON: Record<AeAccessJob, AeTablerIconNode> = {
  store_key: AE_ICON_KEY,
  set_limit: AE_ICON_SLIDERS,
  restart: AE_ICON_SHIELD_LOCK,
};
const GO: Record<AeAccessJob, string> = {
  store_key: "Store it once",
  set_limit: "Change it once",
  restart: "Allow restarts",
};
const STUB: Record<AeAccessJob, [string, string]> = {
  store_key: ["Key", "job"],
  set_limit: ["One", "change"],
  restart: ["Timed", "pass"],
};

/** "Claude" for every Claude harness, else the agent's own name. */
function agentName(harness: string | null): string {
  const label = aeAgentLabel(harness);
  return label?.startsWith("Claude ") ? "Claude" : (label ?? "The agent");
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const count = (n: number, one: string) => `${n || "No"} ${one}${n === 1 ? "" : "s"}`;

/** Whole days from `now` to the day of `epochS`: 0 today, 1 tomorrow, -1 yesterday. */
function daysAway(epochS: number, now = new Date()): number {
  const day = new Date(epochS * 1000);
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((midnight(day) - midnight(now)) / 86_400_000);
}

const hour = (epochS: number) =>
  new Date(epochS * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

function closesText(epochS: number): string {
  const away = daysAway(epochS);
  const day = away === 0 ? "today" : away === 1 ? "tomorrow" : aeSecretDay(epochS);
  return `Closes ${day}, ${hour(epochS)}`;
}

function savedText(epochS: number): string {
  const away = daysAway(epochS);
  return `saved ${away === 0 ? "today" : away === -1 ? "yesterday" : aeSecretDay(epochS)}`;
}

function titleOf(r: AeAccessRequest): string {
  if (r.job === "store_key") return `Store a key in ${r.targetLabel}`;
  if (r.job === "set_limit") {
    const label = r.settingLabel;
    const what = label ? `: ${label.charAt(0).toLowerCase()}${label.slice(1)}` : "";
    return `Change one website setting${what}`;
  }
  return `Restart ${r.appLabel}`;
}

function factsOf(r: AeAccessRequest): [AeTablerIconNode, string, string][] {
  if (r.job === "store_key") {
    const saved = r.sourceUpdatedAt === null ? "" : `, ${savedText(r.sourceUpdatedAt)}`;
    return [
      [AE_ICON_BOX, "From", `${r.sourceLabel}${saved}`],
      [AE_ICON_KEY, "To", r.targetLabel],
      [AE_ICON_CLOCK, "Ends", "after this one job"],
    ];
  }
  if (r.job === "set_limit") {
    const unset = r.defaultValue === null ? "not set" : `not set, the app uses ${r.defaultValue}`;
    return [
      [AE_ICON_SLIDERS, "Now", r.oldValue ?? unset],
      [AE_ICON_SLIDERS, "New", String(r.newValue)],
      [AE_ICON_CLOCK, "Ends", "after this one change"],
    ];
  }
  return [
    [AE_ICON_BOX, "Only here", r.app],
    [AE_ICON_SLIDERS, "Can do", `restart, ${r.maxRestarts} times max`],
    [AE_ICON_CLOCK, "Ends", `when done, ${r.maxMinutes} min max`],
  ];
}

function noteOf(r: AeAccessRequest): string {
  if (r.job === "restart") {
    return "Every chat on the box can use it while open. Each restart can cut off a booking.";
  }
  const restarts = `${capital(r.appLabel)} restarts, a booking in progress can fail.`;
  return r.job === "store_key" ? `This chat does not see the key. ${restarts}` : restarts;
}

/** Seconds until `epochS`, never below 0, read again each second. */
function useSecondsLeft(epochS: number | null): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (epochS === null) return;
    const timer = window.setInterval(() => tick((n) => n + 1), 1_000);
    return () => window.clearInterval(timer);
  }, [epochS]);
  return epochS === null ? 0 : Math.max(0, Math.ceil(epochS - Date.now() / 1000));
}

function Stub({ text, label, part }: { text: string; label: [string, string]; part?: number }) {
  return (
    // The words beside it say the same, and a clock read out each second would drown them.
    <div className="ae-access-stub" aria-hidden="true">
      <div className="ae-access-ring">
        <svg viewBox="0 0 64 64">
          {part !== undefined && <circle className="ae-access-track" cx="32" cy="32" r="28" />}
          <circle
            className="ae-access-arc"
            cx="32"
            cy="32"
            r="28"
            transform="rotate(-90 32 32)"
            strokeDasharray={part === undefined ? undefined : `${part * RING} ${RING}`}
          />
        </svg>
        <b>{text}</b>
      </div>
      <div className="ae-access-label">
        <span>{label[0]}</span> <span>{label[1]}</span>
      </div>
    </div>
  );
}

function Reason({ agent, text }: { agent: string; text: string }) {
  const [all, setAll] = useState(false);
  const letters = Array.from(text);
  const long = letters.length > AE_ACCESS_REASON_MAX;
  return (
    <p className="ae-access-why">
      <b>{agent} says:</b>{" "}
      {long && !all ? `${letters.slice(0, AE_ACCESS_REASON_MAX).join("").trimEnd()}…` : text}
      {long && (
        <>
          {" "}
          <button
            type="button"
            className="ae-access-more"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? "Show less" : "Show all"}
          </button>
        </>
      )}
    </p>
  );
}

export function AeAccessCard({
  request: r,
  sessionId,
}: {
  request: AeAccessRequest;
  sessionId: string;
}) {
  const queryClient = useQueryClient();
  const agent = agentName(useChatStore((s) => s.sessionHarness));
  const titleId = useId();
  const card = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  /** Set in the same tick as the press, so a second one cannot send before the next render. */
  const sending = useRef(false);
  const [failure, setFailure] = useState<string | null>(null);

  const active = r.state === "active" ? r.window : null;
  const left = useSecondsLeft(active?.expiresAt ?? null);
  const closing = active !== null && left === 0;

  useEffect(() => aeAccessCardMounted(r.id), [r.id]);
  // A sentence about a press on one state says nothing about the next.
  useEffect(() => setFailure(null), [r.state]);

  const press = async (what: AeAccessPress) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailure(null);
    let failed: unknown = null;
    let answered: AeAccessRequest | null = null;
    try {
      answered = await pressAeAccess(r.id, what);
    } catch (caught) {
      failed = caught ?? true;
    }
    const list = await reloadAeAccessRequests(queryClient, sessionId, answered);
    // A row that moved on tells its own story; the sentence is for one that still waits.
    const moved = list !== null && list.find((row) => row.id === r.id)?.state !== r.state;
    if (failed && !moved) {
      // No answer, or a proxy's error page instead of one: the press may have arrived.
      const told = failed instanceof ApiError && (failed.code || failed.status < 500);
      setFailure(told ? (failed as ApiError).message : list ? LOST_STILL : LOST);
    }
    sending.current = false;
    setBusy(false);
    // The pressed button is gone or was disabled: keep a keyboard in the card.
    if (document.activeElement === document.body) card.current?.focus({ preventScroll: true });
  };

  const button = (what: AeAccessPress, label: string, look: string): ReactNode => (
    <button type="button" className={look} disabled={busy} onClick={() => void press(what)}>
      {label}
    </button>
  );
  const problem = failure ?? r.error;
  const minutes = active ? (active.expiresAt - active.openedAt) / 60 : r.maxMinutes;

  return (
    <div className="ae-access-box">
      <section
        ref={card}
        className="ae-access"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-ae-access={r.id}
        data-state={r.state}
        data-testid="ae-access-card"
      >
        {active ? (
          <Stub
            text={`${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}
            label={closing ? ["Closing", ""] : ["Open", "now"]}
            part={minutes > 0 ? Math.min(1, left / (minutes * 60)) : 0}
          />
        ) : (
          <Stub
            text={r.job === "restart" ? `${r.maxMinutes}:00` : "1x"}
            label={STUB[r.job]}
            part={r.state === "running" ? 0.75 : undefined}
          />
        )}
        <div className="ae-access-main">
          <h3 id={titleId}>{active ? "Restart access is open" : titleOf(r)}</h3>
          {active ? (
            <p className="ae-access-why">
              {r.app}, {count(active.restarts, "restart").toLowerCase()} so far. Every chat on the
              box can use it.
            </p>
          ) : (
            <>
              <code className="ae-access-name">{r.secret ?? r.setting ?? r.app}</code>
              {r.reason && <Reason agent={agent} text={r.reason} />}
              <dl className="ae-access-facts">
                {factsOf(r).map(([icon, name, value]) => (
                  <div key={name}>
                    <AeTablerSvg node={icon} />
                    <span>
                      <dt>{name}</dt>
                      <dd>{value}</dd>
                    </span>
                  </div>
                ))}
              </dl>
              <p className="ae-access-note">
                <AeTablerSvg node={AE_ICON_INFO} />
                <span>{noteOf(r)}</span>
              </p>
            </>
          )}
          {problem && (
            <p role="alert" className="ae-access-error">
              {problem}
            </p>
          )}
          <div className="ae-access-foot">
            <span className="ae-access-when" role={active ? undefined : "status"}>
              {r.state === "running"
                ? "Working on it. This can take up to 4 minutes."
                : closing
                  ? "Closing"
                  : active
                    ? `Closes by itself at ${aeClock(active.expiresAt)}`
                    : r.closesAt !== null && closesText(r.closesAt)}
            </span>
            {r.state !== "running" && (
              <div className="ae-access-buttons">
                {active ? (
                  button("end", "End now", "ae-access-go")
                ) : (
                  <>
                    {button("decline", "No", "ae-access-no")}
                    {button("approve", GO[r.job], "ae-access-go")}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

const STEP_WORDS: Record<string, string> = {
  stored: "key stored",
  reloaded: "key reloaded",
  restarted: "app restarted",
  changed_setting: "setting changed",
};
const stepsText = (steps: readonly string[]) =>
  steps.length ? `Done: ${steps.map((s) => STEP_WORDS[s] ?? s).join(", ")}.` : "";

/** The bold words and the rest of an ended request's row. */
function endedWords(r: AeAccessRequest): [string, string] {
  const subject = r.secret ?? r.settingLabel ?? r.setting ?? r.app;
  switch (r.state) {
    case "done":
      if (r.job === "store_key") return ["Key stored and reloaded, not yet proven.", subject];
      if (r.job === "set_limit") return ["Setting changed.", `${subject} is now ${r.newValue}.`];
      return ["Restart done.", subject];
    case "partial":
      return ["Only part of it is done.", `${subject}. ${stepsText(r.steps)}`];
    case "failed":
      return ["It did not work, nothing was changed.", `${subject}.`];
    case "unknown":
      return [
        "Not sure it finished.",
        `${subject}. ${stepsText(r.steps)} Check the app before asking again.`,
      ];
    case "declined":
      // The title of a setting with a label ends in that label already.
      return ["You said no.", r.settingLabel ? titleOf(r) : `${titleOf(r)}: ${subject}`];
    case "expired":
      return ["The request closed after a day without an answer.", subject];
    default: {
      const w = r.window;
      if (!w) return ["Restart access ended.", r.app];
      const open = Math.round(((w.endedAt ?? r.endedAt ?? w.expiresAt) - w.openedAt) / 60);
      const time = open < 1 ? "less than a minute" : count(open, "minute");
      return [
        "Restart access ended.",
        `${count(w.restarts, "restart")} on ${r.app}, open for ${time}.`,
      ];
    }
  }
}

/** How a request ended, as one quiet row. */
export function AeAccessEndedRow({ request }: { request: AeAccessRequest }) {
  const [head, rest] = endedWords(request);
  return (
    <div className="ae-access-ended" data-testid="ae-access-ended" data-state={request.state}>
      <AeTablerSvg node={JOB_ICON[request.job]} />
      <span>
        <b>{head}</b> {rest}
        {/* The words for "unknown" say all of the server's sentence already. */}
        {request.state !== "unknown" && request.error && ` ${request.error}`}
      </span>
    </div>
  );
}

function Cards({ sessionId }: { sessionId: string }) {
  const shown = useAeAccessRequests(sessionId)
    .filter((r) => aeAccessOpen(r) || aeAccessJustEnded(r))
    .sort((a, b) => a.askedAt - b.askedAt);
  const newest = shown.findLast((r) => r.state === "open");
  return (
    <>
      <span role="status" className="sr-only">
        {newest ? `Access is asked for: ${titleOf(newest)}` : ""}
      </span>
      {shown.map((r) =>
        aeAccessOpen(r) ? (
          <AeAccessCard key={r.id} request={r} sessionId={sessionId} />
        ) : (
          <AeAccessEndedRow key={r.id} request={r} />
        ),
      )}
    </>
  );
}

/** A chat's access requests, at the end of the transcript. */
export function AeAccessCards({ sessionId }: { sessionId: string | null | undefined }) {
  const client = useContext(QueryClientContext);
  return client && sessionId ? <Cards key={sessionId} sessionId={sessionId} /> : null;
}
