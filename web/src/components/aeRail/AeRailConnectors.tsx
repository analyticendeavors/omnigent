// MCP servers and their status. Claude Code's come from the shared context
// snapshot (the popover's probe), Codex's from its last startup report.

import { useState } from "react";
import { aeContextIdentity, useAeContextSnapshot } from "@/components/aeContextUsage";
import {
  AeBoxSignInButton,
  AeBoxSignInPanel,
  aeBoxSignInWord,
  useAeBoxSignIn,
} from "@/components/aeConnectors/AeBoxSignIn";
import { useSession } from "@/hooks/useSession";
import { CLAUDE_AI_CONNECTORS_URL, isClaudeAiConnector } from "@/lib/aeClaudeConnectors";
import { relativeTime } from "@/lib/relativeTime";
import { type AeRailSectionProps, useAeRailSectionActive } from "@/lib/aeSessionRail";
import { cn } from "@/lib/utils";
import { useChatStore } from "@/store/chatStore";
import { AeRailSection } from "./AeRailSection";
import { useAeRailNow } from "./aeRailNow";
import {
  aeRailConnectorCounts,
  aeRailConnectorRows,
  aeRailHarnessKind,
  type AeRailConnectorRow,
  type AeRailMcpTone,
} from "./aeRailModel";
import { useAeRailCodexMcp } from "./aeRailQueries";
import { AE_RAIL_TONE_TEXT, AeRailIcon, AeRailMeta, AeRailMuted, AeRailRow } from "./aeRailUi";

const TONE_DOT: Record<AeRailMcpTone, string> = {
  ok: "bg-success",
  err: "bg-destructive",
  warn: "bg-warning",
  muted: "bg-muted-foreground/50",
};

const TONE_WORD: Record<AeRailMcpTone, string | undefined> = {
  ok: undefined,
  err: "text-destructive",
  warn: AE_RAIL_TONE_TEXT.warning,
  muted: undefined,
};

interface Source {
  servers: { name: string; status: string }[] | undefined;
  observedAt: string | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
  hostId?: string | null;
}

function useConnectorSource(sessionId: string, active: boolean): Source & { kind: string } {
  const { session } = useSession(sessionId);
  const focused = useChatStore((s) => s.conversationId === sessionId);
  const storeHarness = useChatStore((s) => s.sessionHarness);
  const storeModel = useChatStore((s) => s.llmModel);
  const harness = (focused ? storeHarness : null) ?? session?.harness ?? null;
  const model = (focused ? storeModel : null) ?? session?.llmModel ?? null;
  const kind = aeRailHarnessKind(harness);
  const snapshot = useAeContextSnapshot(kind === "claude" ? sessionId : null, {
    enabled: active && kind === "claude",
    identity: aeContextIdentity(harness, model),
  });
  const codex = useAeRailCodexMcp(sessionId, active && kind === "codex");
  if (kind === "claude") {
    const data = snapshot.data;
    return {
      kind,
      servers: data?.available ? data.mcpServers : undefined,
      observedAt: data?.available ? data.observedAt : null,
      // `loading` covers the quiet retries while Claude starts, so no error shows then.
      loading: snapshot.loading,
      error: snapshot.pending
        ? null
        : (snapshot.error ?? (data && !data.available ? (data.reason ?? null) : null)),
      refresh: snapshot.refresh,
      hostId: session?.hostId ?? null,
    };
  }
  if (kind === "codex") {
    return {
      kind,
      servers: codex.data?.available ? codex.data.servers : undefined,
      observedAt: codex.data?.observedAt ?? null,
      loading: codex.isFetching && !codex.data,
      error: codex.error ? codex.error.message : null,
      refresh: () => void codex.refetch(),
    };
  }
  return { kind, servers: undefined, observedAt: null, loading: false, error: null, refresh() {} };
}

function ConnectorRow({
  row,
  claude,
  hostId,
  onSignedIn,
}: {
  row: AeRailConnectorRow;
  claude: boolean;
  hostId?: string | null;
  onSignedIn: (name: string) => void;
}) {
  const signIn = claude && row.status === "needs-auth" && isClaudeAiConnector(row.name);
  const box = useAeBoxSignIn(
    hostId ?? null,
    row.name,
    () => onSignedIn(row.name),
    row.status !== "connected",
  );
  if (claude && hostId && !isClaudeAiConnector(row.name)) {
    const busy = aeBoxSignInWord(box);
    const idle = row.status === "needs-auth" && box.phase.kind === "idle";
    if (idle || busy || box.phase.kind === "connected")
      return <BoxConnectorRow row={row} state={box} word={busy} idle={idle} />;
  }
  return (
    <>
      <AeRailRow
        title={`${row.name}: ${row.word}`}
        icon={
          <span
            aria-hidden="true"
            className={cn("ml-1 mr-0.5 size-2 shrink-0 rounded-full", TONE_DOT[row.tone])}
          />
        }
        trailing={
          signIn ? (
            <>
              <span className="sr-only">{row.word}</span>
              <SignInLink name={row.name} />
            </>
          ) : (
            <AeRailMeta className={TONE_WORD[row.tone]}>{row.word}</AeRailMeta>
          )
        }
      >
        {row.name}
      </AeRailRow>
      {signIn && (
        // The left padding is the dot's width plus the row gap, so it lines up with the name.
        <p className="-mt-1 truncate pb-1 pl-5.5 text-xs text-amber-800 dark:text-amber-400/80">
          Opens claude.ai. Start a new chat after.
        </p>
      )}
    </>
  );
}

/** A server added on the host: Sign in opens its steps under the row. */
function BoxConnectorRow({
  row,
  state,
  word,
  idle,
}: {
  row: AeRailConnectorRow;
  state: ReturnType<typeof useAeBoxSignIn>;
  word: string | null;
  idle: boolean;
}) {
  return (
    <>
      <AeRailRow
        title={`${row.name}: ${word ?? row.word}`}
        icon={
          <span
            aria-hidden="true"
            className={cn("ml-1 mr-0.5 size-2 shrink-0 rounded-full", TONE_DOT[row.tone])}
          />
        }
        trailing={
          idle ? (
            <>
              <span className="sr-only">{row.word}</span>
              <AeBoxSignInButton name={row.name} onClick={() => void state.start()} />
            </>
          ) : (
            <AeRailMeta className={word ? AE_RAIL_TONE_TEXT.warning : TONE_WORD[row.tone]}>
              {word ?? row.word}
            </AeRailMeta>
          )
        }
      >
        {row.name}
      </AeRailRow>
      {idle && (
        <p className="-mt-1 truncate pb-1 pl-5.5 text-xs text-amber-800 dark:text-amber-400/80">
          Signs in on this machine, for servers added here.
        </p>
      )}
      {state.phase.kind === "connected" && (
        <p className="-mt-1 truncate pb-1 pl-5.5 text-xs text-green-700 dark:text-green-400">
          Signed in. Start a new chat to use it.
        </p>
      )}
      <AeBoxSignInPanel name={row.name} state={state} className="mt-0.5 mb-1.5 ml-5.5" />
    </>
  );
}

function SignInLink({ name }: { name: string }) {
  return (
    <a
      href={CLAUDE_AI_CONNECTORS_URL}
      target="_blank"
      rel="noopener noreferrer"
      // Starts with the visible words; an sr-only suffix lost its space ("Sign into").
      aria-label={`Sign in to ${name}, opens in your browser`}
      className={cn(
        "flex h-5 shrink-0 items-center gap-1 rounded-md border px-2 text-xs font-semibold pointer-coarse:h-9",
        "border-amber-600/50 bg-amber-500/10 dark:border-amber-400/50 dark:bg-amber-400/10",
        "hover:bg-amber-500/20 hover:text-amber-800 dark:hover:bg-amber-400/20 dark:hover:text-amber-300",
        "outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        AE_RAIL_TONE_TEXT.warning,
      )}
    >
      Sign in
      <AeRailIcon name="arrowUpRight" className="size-3" />
    </a>
  );
}

export function AeRailConnectors({ sessionId }: AeRailSectionProps) {
  const active = useAeRailSectionActive("connectors");
  const source = useConnectorSource(sessionId, active);
  const now = useAeRailNow(active);
  // Signed in here: this chat's Claude loaded its connectors at start and keeps
  // saying needs-auth until a new chat, so the note stays until a read says otherwise.
  const [signedIn, setSignedIn] = useState<ReadonlySet<string>>(new Set());
  const read = aeRailConnectorRows(source.servers);
  const moved = read.filter((row) => signedIn.has(row.name) && row.status !== "needs-auth");
  if (moved.length > 0)
    setSignedIn((names) => new Set([...names].filter((n) => !moved.some((r) => r.name === n))));
  const onSignedIn = (name: string) => {
    setSignedIn((names) => new Set(names).add(name));
    source.refresh();
  };
  const rows = read.map((row) =>
    signedIn.has(row.name)
      ? { ...row, status: "connected", tone: "ok" as const, word: "connected" }
      : row,
  );
  const counts = aeRailConnectorCounts(rows);
  const summary =
    counts.total === 0 ? undefined : counts.failed > 0 ? (
      <span className="text-destructive">
        {counts.failed} of {counts.total} failed
      </span>
    ) : source.kind === "claude" && counts.needsAuth > 0 ? (
      <span className={AE_RAIL_TONE_TEXT.warning}>
        {counts.needsAuth} {counts.needsAuth === 1 ? "needs" : "need"} sign-in
      </span>
    ) : (
      `${counts.connected} connected`
    );
  const observed = source.observedAt ? Date.parse(source.observedAt) : Number.NaN;
  const age = Number.isFinite(observed) ? relativeTime(observed, now) : "";

  let body;
  if (source.kind === "other") {
    body = (
      <AeRailMuted>Connector status is reported for Claude Code and Codex sessions.</AeRailMuted>
    );
  } else if (rows.length > 0) {
    body = rows.map((row) => (
      <ConnectorRow
        key={`${source.hostId ?? ""}:${row.name}`}
        row={row}
        claude={source.kind === "claude"}
        hostId={source.hostId}
        onSignedIn={onSignedIn}
      />
    ));
  } else if (source.loading) {
    body = <AeRailMuted>Checking connectors…</AeRailMuted>;
  } else if (source.error) {
    body = <AeRailMuted>{source.error}</AeRailMuted>;
  } else if (source.servers) {
    body = <AeRailMuted>No MCP servers configured for this session.</AeRailMuted>;
  } else if (source.kind === "codex") {
    body = (
      <AeRailMuted>
        No connector report yet. Codex reports its MCP servers as it starts.
      </AeRailMuted>
    );
  } else {
    body = (
      <AeRailMuted>
        No connector report yet. Refresh to check, or update the runner if it stays empty.
      </AeRailMuted>
    );
  }

  return (
    <AeRailSection id="connectors" summary={summary}>
      {body}
      {source.kind !== "other" && (
        <div className="mt-1 flex items-center gap-2">
          <AeRailMeta className="min-w-0 flex-1 truncate">
            {age ? (age === "now" ? "Checked just now" : `Checked ${age} ago`) : ""}
          </AeRailMeta>
          <button
            type="button"
            onClick={source.refresh}
            disabled={source.loading}
            aria-label="Refresh connector status"
            title="Refresh connector status"
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50 pointer-coarse:size-9"
          >
            <AeRailIcon
              name={source.loading ? "loader" : "refresh"}
              className={cn("size-3.5", source.loading && "animate-spin")}
            />
          </button>
        </div>
      )}
    </AeRailSection>
  );
}
