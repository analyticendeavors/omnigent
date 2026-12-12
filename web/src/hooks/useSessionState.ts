// Per-row state derivation for the sidebar badge.
// Priority: awaiting > running > error > no badge.
//
// Liveness (runner / host reachability) is no longer a sidebar state:
// it surfaces in the open-session view (see `useSessionLiveness`), so the
// sidebar no longer renders a "disconnected" badge and `getSessionState`
// no longer reads runner liveness.
//
// Errors are independent of read state. Native sessions can settle to idle
// after an error, so callers also inspect the latest conversation message.

import type { Conversation } from "@/hooks/useConversations";
import type { LatestSessionError } from "@/lib/sessionError";
import type { AeSessionState } from "@/lib/aeSessionActivity";
import { type AeAwaiting, aeAwaitingState } from "@/lib/aeAwaiting";

export type SessionState =
  // `count` pop-ups (paused); `cards` open question cards (waiting); omnigent-ae.
  | AeAwaiting
  | { kind: "running" }
  | { kind: "error" }
  | { kind: "disconnected" }
  | { kind: "unseen" }
  // The open session's launch/relaunch window — a send in flight or the PTY
  // being created before the server confirms `running`. Not derivable from a
  // conversation row (it reads the chat store), so `getSessionState` never
  // returns it; the sidebar row folds it in for the bound session only.
  | { kind: "starting" }
  | AeSessionState;

export function getSessionState(
  conversation: Pick<Conversation, "status" | "pending_elicitations_count"> | undefined | null,
  latestError: LatestSessionError | null = null,
  openCards = 0,
  // The chat's pop-ups on the waiting list; its own count only before the list is read.
  listPrompts?: number,
): SessionState | null {
  const pending = listPrompts ?? conversation?.pending_elicitations_count ?? 0;
  const running = conversation?.status === "running";
  if (pending > 0 || openCards > 0) return aeAwaitingState(pending, openCards, running);
  if (running) return { kind: "running" };
  if (latestError === "disconnected") return { kind: "disconnected" };
  if (latestError === "recovered_disconnect") return null;
  if (conversation?.status === "failed" || latestError === "error") return { kind: "error" };
  return null;
}
