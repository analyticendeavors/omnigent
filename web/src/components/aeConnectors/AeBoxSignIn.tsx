// Sign-in for a server added on a host, shared by the session rail and the
// Settings connectors card: a Sign in button, then steps that open under the row.

import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRightIcon, LoaderCircleIcon } from "lucide-react";
import { aeBoxSignIn, aeSignInLinkHost, type AeBoxSignInStatus } from "@/lib/aeBoxSignIn";
import { ApiError } from "@/lib/sessionsApi";
import { cn } from "@/lib/utils";

const MISMATCH =
  "That address is from a different sign-in. Copy it again from the tab you just approved.";
const EXPIRED = "The sign-in link expired.";
const BUSY = "Still finishing the last step. Try again in a moment.";

const PASTE_ERRORS: Partial<Record<AeBoxSignInStatus, string>> = {
  mismatch: MISMATCH,
  invalid: "That is not the address the tab ends on. It starts with http://localhost.",
  denied: "The sign-in page did not approve it. Open it again and approve.",
};

const START_ERRORS: Partial<Record<AeBoxSignInStatus, string>> = {
  not_eligible: "This server cannot be signed in from here.",
  unavailable: "Claude Code is not ready on this machine.",
};

/** The amber chip the claude.ai Sign in link uses, so both read as the same action. */
const AE_SIGN_IN_CHIP = cn(
  "inline-flex h-5 shrink-0 items-center gap-1 rounded-md border px-2 text-xs font-semibold whitespace-nowrap pointer-coarse:h-9",
  "border-amber-600/50 bg-amber-500/10 dark:border-amber-400/50 dark:bg-amber-400/10",
  "hover:bg-amber-500/20 hover:text-amber-800 dark:hover:bg-amber-400/20 dark:hover:text-amber-300",
  "outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
  "text-amber-700 dark:text-amber-400",
);

type Phase =
  | { kind: "idle" }
  | { kind: "starting" }
  | {
      kind: "open";
      runId: string;
      link: string;
      host: string;
      expiresAt: number;
      finishing: boolean;
      // `pasted`: the text that was refused; Finish waits for a change.
      error?: { message: string; pasted: string | null };
    }
  | { kind: "problem"; message: string; again: "Try again" | "Start again" }
  | { kind: "connected" };

export type AeBoxSignInState = ReturnType<typeof useAeBoxSignIn>;

function startError(error: unknown): string {
  const status = error instanceof ApiError ? error.status : undefined;
  if (status === 501) return "Update OmniGent on this machine to sign in from here.";
  if (status === 504) return "This machine did not answer in time.";
  // 409: the host is offline.
  if (status === undefined || status === 409 || status >= 500)
    return "Could not reach this machine.";
  return "The sign-in could not start.";
}

/**
 * One server's sign-in; `onConnected` runs once it succeeds. `needsSignIn` is the
 * row's status now: a row that needs sign-in again after one succeeded gets its button back.
 */
export function useAeBoxSignIn(
  hostId: string | null,
  name: string,
  onConnected: () => void,
  needsSignIn = false,
) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [address, setAddress] = useState("");
  // Bumped by every start and cancel, so a late reply to an older step is dropped.
  const generation = useRef(0);
  const connected = useRef(onConnected);
  connected.current = onConnected;
  const current = useRef(phase);
  current.current = phase;
  if (phase.kind === "connected" && needsSignIn) setPhase({ kind: "idle" });

  // A new host or server, or the row going away, ends this sign-in: late replies
  // are dropped and an open run is cancelled on the host that started it.
  useEffect(() => {
    // Read at cleanup on purpose: the latest phase and step count, not this render's.
    const steps = generation;
    const latest = current;
    setPhase({ kind: "idle" });
    setAddress("");
    return () => {
      steps.current++;
      const open = latest.current;
      // Mid-Finish the host ends the run itself; a cancel would cut the exchange short.
      if (open.kind === "open" && !open.finishing && hostId)
        void aeBoxSignIn(hostId, "cancel", { run_id: open.runId }).catch(() => {});
    };
  }, [hostId, name]);

  const expiresAt = phase.kind === "open" ? phase.expiresAt : null;
  useEffect(() => {
    if (expiresAt === null) return;
    const timer = setTimeout(
      () => setPhase({ kind: "problem", message: EXPIRED, again: "Start again" }),
      Math.max(expiresAt - Date.now(), 0),
    );
    return () => clearTimeout(timer);
  }, [expiresAt]);

  const start = async () => {
    if (!hostId) return;
    const mine = ++generation.current;
    setAddress("");
    setPhase({ kind: "starting" });
    let reply;
    try {
      reply = await aeBoxSignIn(hostId, "start", { name });
    } catch (error) {
      if (mine === generation.current)
        setPhase({ kind: "problem", message: startError(error), again: "Try again" });
      return;
    }
    const host = aeSignInLinkHost(reply.link);
    const ok = reply.status === "started" && !!reply.run_id && !!reply.link && !!host;
    if (mine !== generation.current) {
      // Cancelled while it started: end the run the host just began.
      if (ok) void aeBoxSignIn(hostId, "cancel", { run_id: reply.run_id! }).catch(() => {});
      return;
    }
    if (!ok) {
      const message = START_ERRORS[reply.status] ?? "The sign-in could not start.";
      setPhase({ kind: "problem", message, again: "Try again" });
      return;
    }
    setPhase({
      kind: "open",
      runId: reply.run_id!,
      link: reply.link!,
      host: host!,
      expiresAt: Date.now() + (reply.expires_in ?? 600) * 1000,
      finishing: false,
    });
  };

  const finish = async () => {
    const pasted = address.trim();
    if (!hostId || phase.kind !== "open" || phase.finishing || !pasted) return;
    if (phase.error?.pasted === address) return;
    const open = { ...phase, error: undefined };
    const mine = generation.current;
    setPhase({ ...open, finishing: true });
    let reply;
    try {
      reply = await aeBoxSignIn(hostId, "finish", { run_id: open.runId, address: pasted });
    } catch (error) {
      if (mine !== generation.current) return;
      const status = error instanceof ApiError ? error.status : undefined;
      // A 4xx other than 409 (host offline) is the address itself being refused.
      const refused = status !== undefined && status >= 400 && status < 500 && status !== 409;
      setPhase({
        ...open,
        error: refused
          ? { message: PASTE_ERRORS.invalid!, pasted: address }
          : { message: "Could not reach this machine. Try Finish again.", pasted: null },
      });
      return;
    }
    if (reply.status === "connected") {
      // The host signed it in, even if this row moved on meanwhile.
      if (mine === generation.current) setPhase({ kind: "connected" });
      connected.current();
      return;
    }
    if (mine !== generation.current) return;
    const pasteError = PASTE_ERRORS[reply.status];
    if (pasteError) {
      setPhase({ ...open, error: { message: pasteError, pasted: address } });
    } else if (reply.status === "busy") {
      setPhase({ ...open, error: { message: BUSY, pasted: null } });
    } else {
      const message = reply.status === "expired" ? EXPIRED : "The sign-in did not finish.";
      setPhase({ kind: "problem", message, again: "Start again" });
    }
  };

  const cancel = () => {
    // The host is mid-exchange and answers busy; Finish's reply settles it.
    if (phase.kind === "open" && phase.finishing) return;
    generation.current++;
    if (phase.kind === "open" && hostId)
      void aeBoxSignIn(hostId, "cancel", { run_id: phase.runId }).catch(() => {});
    setAddress("");
    setPhase({ kind: "idle" });
  };

  return { phase, address, setAddress, start, finish, cancel };
}

/** The row's word while a sign-in is under way, or `null` when none is. */
export function aeBoxSignInWord(state: AeBoxSignInState): string | null {
  const { kind } = state.phase;
  return kind === "starting" || kind === "open" || kind === "problem" ? "signing in" : null;
}

export function AeBoxSignInButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Sign in to ${name} on this machine`}
      title="Signs in on this machine"
      className={cn(AE_SIGN_IN_CHIP, "cursor-pointer")}
    >
      Sign in
    </button>
  );
}

const LINK_BUTTON =
  "cursor-pointer rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-45 pointer-coarse:h-9";

/** The steps under the row; nothing while idle or once signed in. */
export function AeBoxSignInPanel({
  name,
  state,
  className,
}: {
  name: string;
  state: AeBoxSignInState;
  className?: string;
}) {
  const { phase, address, setAddress, start, finish, cancel } = state;
  const first = useRef<HTMLElement | null>(null);
  const errorId = useId();
  const kind = phase.kind;
  // The Sign in button is gone once clicked, so focus moves into the steps.
  useEffect(() => {
    first.current?.focus();
  }, [kind]);
  if (kind === "idle" || kind === "connected") return null;

  const cancelButton = (
    <button
      type="button"
      onClick={cancel}
      disabled={phase.kind === "open" && phase.finishing}
      title="Stops this sign-in"
      aria-label={`Cancel signing in to ${name}`}
      className={LINK_BUTTON}
      ref={kind === "starting" ? (el) => void (first.current = el) : undefined}
    >
      Cancel
    </button>
  );

  let body;
  if (phase.kind === "starting") {
    body = (
      <div className="flex items-center gap-2">
        <p role="status" className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
          <LoaderCircleIcon aria-hidden="true" className="size-3 shrink-0 animate-spin" />
          Starting the sign-in…
        </p>
        {cancelButton}
      </div>
    );
  } else if (phase.kind === "problem") {
    body = (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p role="status" className="min-w-0 flex-1 text-muted-foreground">
          {phase.message}
        </p>
        <button
          type="button"
          onClick={() => void start()}
          title="Starts a new sign-in with a fresh link"
          ref={(el) => void (first.current = el)}
          className={cn(AE_SIGN_IN_CHIP, "cursor-pointer")}
        >
          {phase.again}
        </button>
        {cancelButton}
      </div>
    );
  } else {
    const refused = !!phase.error?.pasted && phase.error.pasted === address;
    const canFinish = !!address.trim() && !phase.finishing && !refused;
    body = (
      <>
        <p className="mb-1.5 break-all text-muted-foreground">
          Sign-in page at <b className="font-semibold text-foreground">{phase.host}</b>
        </p>
        <div className="my-1.5 flex items-start gap-1.5">
          <StepNumber n={1} />
          <a
            href={phase.link}
            target="_blank"
            rel="noopener noreferrer"
            ref={(el) => void (first.current = el)}
            title={`Opens ${phase.host} in a new tab`}
            aria-label={`Open the sign-in page for ${name} at ${phase.host}, opens in a new tab`}
            className={AE_SIGN_IN_CHIP}
          >
            Open sign-in page
            <ArrowUpRightIcon aria-hidden="true" className="size-3" />
          </a>
        </div>
        <div className="my-1.5 flex items-start gap-1.5">
          <StepNumber n={2} />
          <label className="min-w-0 flex-1">
            Approve, then paste the address the tab ends on (it starts with localhost).
            <input
              type="text"
              inputMode="url"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void finish();
              }}
              placeholder="http://localhost:…/callback?code=…"
              aria-label="Address the sign-in tab ends on"
              title="Paste the address from the tab's address bar after you approve"
              aria-invalid={refused || undefined}
              aria-describedby={phase.error ? errorId : undefined}
              className={cn(
                "mt-1 block w-full rounded-md border bg-background px-1.75 py-1.25 font-mono text-[11px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:h-9",
                refused ? "border-destructive" : "border-input",
              )}
            />
            {phase.error && (
              <span id={errorId} role="alert" className="mt-1 block text-destructive">
                {phase.error.message}
              </span>
            )}
          </label>
        </div>
        <div className="mt-2 flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void finish()}
            disabled={!canFinish}
            title="Sends the address to this machine to finish signing in"
            className="inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md bg-amber-400 px-3 font-bold text-neutral-900 outline-none hover:bg-amber-300 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-45 pointer-coarse:h-9"
          >
            {phase.finishing && (
              <LoaderCircleIcon aria-hidden="true" className="size-3 animate-spin" />
            )}
            Finish
          </button>
          {cancelButton}
          <span className="ml-auto text-muted-foreground">Works for 10 min</span>
        </div>
      </>
    );
  }

  return (
    <div
      role="group"
      aria-label={`Sign in to ${name}`}
      className={cn(
        "rounded-lg border border-amber-500/35 bg-muted/40 px-2.5 py-2 text-xs dark:border-amber-400/35",
        className,
      )}
    >
      {body}
    </div>
  );
}

function StepNumber({ n }: { n: number }) {
  return (
    <span
      aria-hidden="true"
      className="mt-px flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-bold text-foreground"
    >
      {n}
    </span>
  );
}
