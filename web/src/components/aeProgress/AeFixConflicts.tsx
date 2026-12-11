// Fix conflicts (omnigent-ae, 2026-12-10): one tap asks the pull request's chat to merge its base
// in. The server reads the pull request again and hands back the line; it goes through the
// chat's queue. One head is asked about once per 5 minutes, so the button says when it was sent.

import { useEffect, useState } from "react";
import { showToast } from "@/components/ui/toast";
import { AE_BTN, AE_BTN_MAIN } from "@/lib/aeButtonLook";
import { aeClock } from "@/lib/aeProgress";
import { aeFixConflicts } from "@/lib/aeWaitingInbox";
import { cn } from "@/lib/utils";

/** The server's cooldown per head (pr_conflicts.COOLDOWN_S). */
const COOLDOWN_MS = 5 * 60 * 1000;

export function AeFixConflicts({
  sessionId,
  prUrl,
  sentAt,
  nowMs,
  small = false,
}: {
  sessionId: string;
  prUrl: string;
  /** When the server last sent it for this head, epoch seconds. */
  sentAt?: number | null;
  nowMs: number;
  /** The dock's one-line pull request row: a 24 px button (44 px on a phone). */
  small?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [sentHere, setSentHere] = useState<number | null>(null);
  // Re-rendered once the cooldown ends, so the button comes back without a new clock from above.
  const [, setEnded] = useState(0);
  const last = Math.max(sentHere ?? 0, sentAt ? sentAt * 1000 : 0);
  const now = Math.max(nowMs, Date.now());
  const cooling = last > 0 && now - last < COOLDOWN_MS;
  const left = cooling ? last + COOLDOWN_MS - now : 0;
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setEnded((n) => n + 1), left + 50);
    return () => clearTimeout(timer);
  }, [left]);
  const fix = async () => {
    setBusy(true);
    try {
      await aeFixConflicts(sessionId, prUrl);
      setSentHere(Date.now());
    } catch (error) {
      showToast(`Fix conflicts not sent: ${error instanceof Error ? error.message : "try again"}.`);
    } finally {
      setBusy(false);
    }
  };
  const label = busy
    ? "Fixing…"
    : cooling
      ? `last sent ${aeClock(last / 1000, undefined, now)}`
      : "Fix conflicts";
  return (
    <button
      type="button"
      className={cn(
        AE_BTN,
        AE_BTN_MAIN,
        "shrink-0 whitespace-nowrap",
        small && "h-6 px-2 py-0 text-xs max-md:h-auto",
        (busy || cooling) && "opacity-60",
      )}
      disabled={busy || cooling}
      aria-label={cooling ? `Fix conflicts, ${label}` : undefined}
      onClick={() => void fix()}
      data-testid="ae-fix-conflicts"
    >
      {label}
    </button>
  );
}
