// The Git mode a new chat starts on (omnigent-ae, 2026-12-31): the pick held by the New session
// screen's switch, and the one write that hands it to the chat this screen just created. The
// pick lives in that screen alone: no URL, prompt line or agent sets it, and no visit keeps it.

import { useEffect, useState } from "react";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { showToast } from "@/components/ui/toast";
import {
  AE_GIT_MODE_LABELS,
  type AeGitMode,
  AeGitModeRefused,
  aeCacheGitMode,
  aeGitModeQueryKey,
  setAeGitMode,
} from "@/lib/aeGitMode";

/** The longest a new chat's first message waits for its Git mode. */
export const AE_START_GIT_MODE_WAIT_MS = 3_000;
/** The chat opens at the same moment, so the toast stays longer than usual. */
const TOAST_MS = 10_000;

interface StartPick {
  /** The project page the pick was made on ("" for none); another page starts on Ask. */
  scope: string;
  mode: AeGitMode;
}

/** A failed create's pick, for the screen it sends the owner back to. */
let returned: StartPick | null = null;

export const aeStartGitModeRefusedText = (mode: AeGitMode) =>
  `The new chat is on ${AE_GIT_MODE_LABELS.ask}: ${AE_GIT_MODE_LABELS[mode]} was not set. ` +
  "Set the mode on the chat's Git chip.";

export const aeStartGitModeUnsureText = (mode: AeGitMode) =>
  `${AE_GIT_MODE_LABELS[mode]} may not be set on the new chat: the server did not confirm it. ` +
  "Check the chat's Git chip.";

/**
 * Set the new chat's mode before its first message. Never throws: after a refusal, a lost
 * connection or `AE_START_GIT_MODE_WAIT_MS` the chat starts anyway and a toast says so.
 */
export async function aeApplyStartGitMode(client: QueryClient, sessionId: string, mode: AeGitMode) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // An answer after the wait still reaches the chip; a late failure makes it read again.
  const write = setAeGitMode(sessionId, mode).then(
    (state) => {
      aeCacheGitMode(client, sessionId, state);
      return "set" as const;
    },
    (error: unknown) => {
      void client.invalidateQueries({ queryKey: aeGitModeQueryKey(sessionId) });
      return error instanceof AeGitModeRefused ? ("refused" as const) : ("unsure" as const);
    },
  );
  const wait = new Promise<"unsure">((resolve) => {
    timer = setTimeout(() => resolve("unsure"), AE_START_GIT_MODE_WAIT_MS);
  });
  const result = await Promise.race([write, wait]);
  clearTimeout(timer);
  if (result === "set") return;
  const text = result === "refused" ? aeStartGitModeRefusedText : aeStartGitModeUnsureText;
  showToast(text(mode), { duration: TOAST_MS });
}

/** The New session screen's pick: Ask on every visit, on every project's page and after a start. */
export function useAeStartGitMode(scope: string) {
  const client = useQueryClient();
  const [pick, setPick] = useState<StartPick>(() => returned ?? { scope, mode: "ask" });
  // Read once: the next visit starts on Ask again.
  useEffect(() => {
    returned = null;
  }, []);
  const mode = pick.scope === scope ? pick.mode : "ask";
  return {
    mode,
    setMode: (next: AeGitMode) => setPick({ scope, mode: next }),
    /** Hand the pick to the chat this screen created, then go back to Ask. */
    apply: async (sessionId: string) => {
      setPick({ scope, mode: "ask" });
      await aeApplyStartGitMode(client, sessionId, mode);
    },
    /** The create failed after this screen closed: keep the pick for the one that opens next. */
    giveBack: () => {
      returned = { scope, mode };
    },
  };
}
