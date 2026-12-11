import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRightIcon, RefreshCwIcon } from "lucide-react";
import {
  AeBoxSignInButton,
  AeBoxSignInPanel,
  aeBoxSignInWord,
  useAeBoxSignIn,
} from "@/components/aeConnectors/AeBoxSignIn";
import { Button } from "@/components/ui/button";
import { useAeClaudeConnectors, type AeClaudeConnector } from "@/hooks/useAeClaudeConnectors";
import type { Host } from "@/hooks/useHosts";
import { CLAUDE_AI_CONNECTORS_URL } from "@/lib/aeClaudeConnectors";
import { harnessReadinessOnHost } from "@/lib/harnessSetup";
import { relativeTime } from "@/lib/relativeTime";
import { ApiError } from "@/lib/sessionsApi";
import { cn } from "@/lib/utils";

/** Rows the card shows before "Show N more", unless more than this need attention. */
const FIRST_ROWS = 5;
const AMBER = "text-amber-700 dark:text-amber-400";
const STATUS: Record<
  AeClaudeConnector["status"],
  { rank: number; word: string; dot: string; text: string | undefined }
> = {
  needs_sign_in: { rank: 0, word: "needs sign-in", dot: "bg-amber-500", text: AMBER },
  failed: { rank: 1, word: "failed", dot: "bg-destructive", text: "text-destructive" },
  connected: { rank: 2, word: "connected", dot: "bg-green-500", text: undefined },
};

function checkedAgo(checkedAt: string, now: number): string {
  const then = Date.parse(checkedAt);
  const age = relativeTime(then, now);
  if (!age) return "";
  if (age === "now") return "checked just now";
  // relativeTime says "2m"; the card spells minutes out.
  return /^\d+m$/.test(age) ? `checked ${age.slice(0, -1)} min ago` : `checked ${age} ago`;
}

/** The time, moved on often enough that "checked N min ago" stays true. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Read-only: every connector Claude chats on this host can reach, with no chat open. */
export function AeClaudeConnectorsCard({ host }: { host: Host }) {
  const online = host.status === "online";
  const reason = harnessReadinessOnHost("claude-native", host).reason;
  const installed = reason !== "binary-missing" && reason !== "unconfigured";
  const ask = online && installed;
  const { data, error, isFetching, dataUpdatedAt, refresh } = useAeClaudeConnectors(host.host_id, {
    enabled: ask,
  });
  const [expanded, setExpanded] = useState(false);
  const [seenAt, setSeenAt] = useState(dataUpdatedAt);
  // Signed in here: connected until the next read lands, keyed by the read it was
  // signed in on. A newer read's own status for it then shows.
  const [signedIn, setSignedIn] = useState<ReadonlyMap<string, number>>(new Map());
  const kept = [...signedIn].filter(([, at]) => at === dataUpdatedAt);
  if (kept.length !== signedIn.size) setSignedIn(new Map(kept));
  const tick = useNow();

  const status = error instanceof ApiError ? error.status : undefined;
  if (ask && (status === 403 || status === 404)) return null;

  // An answer from before the host went away says nothing about it now.
  const answer = ask && status !== 501 ? data : undefined;
  const listed = answer?.state === "ok" ? answer : undefined;
  // Sorted before the override, so a row just signed in stays where it was clicked.
  const rows = [...(listed?.connectors ?? [])]
    .sort((a, b) => STATUS[a.status].rank - STATUS[b.status].rank || a.name.localeCompare(b.name))
    .map((row) =>
      row.source === "this_machine" && signedIn.has(row.name)
        ? { ...row, status: "connected" as const }
        : row,
    );
  const connected = rows.filter((row) => row.status === "connected").length;
  const needSignIn = rows.filter((row) => row.status === "needs_sign_in").length;
  const attention = rows.length - connected;
  // Folds only when there is nothing else to say.
  const foldable =
    !!listed &&
    !error &&
    rows.length > 0 &&
    attention === 0 &&
    listed.account_connectors_readable &&
    !listed.truncated;
  // Each new answer with nothing to report starts folded again.
  if (foldable && dataUpdatedAt !== seenAt) {
    setSeenAt(dataUpdatedAt);
    setExpanded(false);
  }
  const folded = foldable && !expanded;
  const firstCount = Math.max(attention, FIRST_ROWS);
  const shown = expanded ? rows : rows.slice(0, firstCount);
  // The newer of the two clocks, so a fresh answer never reads as older than it is.
  const ago = answer ? checkedAgo(answer.checked_at, Math.max(tick, dataUpdatedAt)) : "";

  let message: string | null = null;
  if (!online) message = `Reconnect ${host.name} to check connectors.`;
  else if (!installed) message = `Install Claude Code on ${host.name} first.`;
  else if (isFetching && rows.length === 0) message = "Checking connectors…";
  else if (status === 501) message = `Update OmniGent on ${host.name} to list connectors.`;
  else if (status === 502 || status === 504) message = "Claude did not answer in time.";
  else if (error) message = "Could not check connectors.";
  else if (answer?.state === "not_signed_in") message = `Claude is not signed in on ${host.name}.`;
  else if (answer?.state === "account_unavailable")
    message = `The Claude account chosen for ${host.name} could not be used. Check it in the Claude Code card above.`;
  else if (listed && rows.length === 0) message = "No connectors found.";

  return (
    <div className="space-y-3 rounded-md border p-4" data-testid="ae-claude-connectors">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="mr-auto min-w-0 text-[13px] font-medium break-words">
          Connectors on {host.name}
        </h3>
        {needSignIn > 0 && (
          <span className={cn("text-xs", AMBER)}>
            {needSignIn} {needSignIn === 1 ? "needs" : "need"} sign-in
          </span>
        )}
        {listed && rows.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {connected} connected{ago && `, ${ago}`}
          </span>
        )}
        {folded && (
          <ToggleButton expanded={false} onClick={() => setExpanded(true)}>
            Show all
          </ToggleButton>
        )}
        {foldable && expanded && (
          <ToggleButton expanded onClick={() => setExpanded(false)}>
            Show less
          </ToggleButton>
        )}
        {ask && status !== 501 && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground pointer-coarse:size-9"
            aria-label="Refresh connector list"
            // aria-disabled, not disabled: the button keeps focus while the read runs.
            aria-disabled={isFetching}
            onClick={refresh}
          >
            <RefreshCwIcon className={cn(isFetching && "animate-spin")} />
          </Button>
        )}
      </div>
      {!folded && (
        <>
          <p className="text-xs text-muted-foreground">
            Services Claude chats on this machine can reach. A claude.ai connector signs in on
            claude.ai; a server installed on the machine uses its own stored key.
          </p>
          {message && (
            <p role="status" className="text-sm text-muted-foreground">
              {message}
            </p>
          )}
          {shown.length > 0 && (
            <ConnectorTable
              rows={shown}
              hostId={host.host_id}
              onSignedIn={(name) => {
                setSignedIn((names) => new Map(names).set(name, dataUpdatedAt));
                refresh();
              }}
            />
          )}
          {!foldable && rows.length > firstCount && (
            <ToggleButton expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? "Show fewer" : `Show ${rows.length - firstCount} more`}
            </ToggleButton>
          )}
          {listed?.truncated && (
            <p className="text-xs text-muted-foreground">Showing the first 200.</p>
          )}
          {listed && !listed.account_connectors_readable && (
            <p className="text-xs text-muted-foreground">
              Claude account connectors could not be read for this account.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function ToggleButton({
  expanded,
  onClick,
  children,
}: {
  expanded: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onClick}
      className="cursor-pointer rounded-sm text-xs underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:h-9"
    >
      {children}
    </button>
  );
}

function ConnectorTable({
  rows,
  hostId,
  onSignedIn,
}: {
  rows: AeClaudeConnector[];
  hostId: string;
  onSignedIn: (name: string) => void;
}) {
  const head = "py-1 pr-2 text-left text-[11px] font-medium tracking-wide uppercase sm:pr-3";
  // Two servers can share a source and a name.
  const counts = new Map<string, number>();
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-xs">
        <thead className="text-muted-foreground">
          <tr className="border-b">
            <th scope="col" className={head}>
              Connector
            </th>
            <th scope="col" className={head}>
              Comes from
            </th>
            <th scope="col" className={head}>
              Status
            </th>
            <th scope="col">
              <span className="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            // Keyed by host and name, so a sign-in keeps its steps when the row moves.
            const key = `${hostId}:${row.source}:${row.name}`;
            const seen = (counts.get(key) ?? 0) + 1;
            counts.set(key, seen);
            return (
              <ConnectorTableRow
                key={`${key}:${seen}`}
                row={row}
                hostId={hostId}
                onSignedIn={onSignedIn}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ConnectorTableRow({
  row,
  hostId,
  onSignedIn,
}: {
  row: AeClaudeConnector;
  hostId: string;
  onSignedIn: (name: string) => void;
}) {
  // nowrap: the name column takes the spare width, so short cells would wrap at spaces.
  const cell = "py-1.5 pr-2 align-middle whitespace-nowrap sm:pr-3";
  const box = useAeBoxSignIn(
    hostId,
    row.name,
    () => onSignedIn(row.name),
    row.status === "needs_sign_in",
  );
  const local = row.source === "this_machine";
  const word = local ? aeBoxSignInWord(box) : null;
  const signedIn = local && box.phase.kind === "connected";
  const open = word !== null || signedIn;
  return (
    <>
      <tr className={cn("border-b last:border-b-0", open && "border-b-0")}>
        {/* w-full max-w-0: the name takes the room left and truncates, never breaking mid-word. */}
        <th scope="row" className={cn(cell, "w-full max-w-0 text-left font-normal")}>
          <span className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn("size-2 shrink-0 rounded-full", STATUS[row.status].dot)}
            />
            <span className="min-w-0 truncate" title={row.name}>
              {row.name}
            </span>
          </span>
        </th>
        <td className={cn(cell, "text-muted-foreground")}>
          {row.source === "claude_account" ? "Claude account" : "This machine"}
        </td>
        <td
          className={cn(cell, word ? AMBER : (STATUS[row.status].text ?? "text-muted-foreground"))}
        >
          {word ?? STATUS[row.status].word}
        </td>
        <td className="py-1 text-right align-middle">
          {row.source === "claude_account" && row.status === "needs_sign_in" && (
            <SignInLink name={row.name} />
          )}
          {local && row.status === "needs_sign_in" && box.phase.kind === "idle" && (
            <AeBoxSignInButton name={row.name} onClick={() => void box.start()} />
          )}
        </td>
      </tr>
      {open && (
        <tr className="border-b last:border-b-0">
          <td colSpan={4} className="pb-2">
            {signedIn ? (
              <p className="text-xs text-green-700 dark:text-green-400">
                Signed in. Start a new chat to use it.
              </p>
            ) : (
              <AeBoxSignInPanel name={row.name} state={box} />
            )}
          </td>
        </tr>
      )}
    </>
  );
}

// The side panel's link, drawn again here: sharing it would rewrite far more of that file.
function SignInLink({ name }: { name: string }) {
  return (
    <a
      href={CLAUDE_AI_CONNECTORS_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Sign in to ${name}, opens in your browser`}
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-md border px-2 text-xs font-semibold whitespace-nowrap pointer-coarse:h-9",
        "border-amber-600/50 bg-amber-500/10 dark:border-amber-400/50 dark:bg-amber-400/10",
        "hover:bg-amber-500/20 hover:text-amber-800 dark:hover:bg-amber-400/20 dark:hover:text-amber-300",
        "outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        AMBER,
      )}
    >
      Sign in
      <ArrowUpRightIcon aria-hidden="true" className="size-3" />
    </a>
  );
}
