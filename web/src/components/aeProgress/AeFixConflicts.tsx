// Fix conflicts (omnigent-ae, 2026-12-10): one tap asks the pull request's chat to merge its base
// in. The server reads the pull request again and hands back the line; it goes through the
// chat's queue, where presses close together become one message. While the server lists the fix as the chat's (`fixing`), the chip says where the
// line went, unless that is the chat on screen; a fix that did not clear the conflict in 30 minutes asks again.

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { showToast } from "@/components/ui/toast";
import { AE_BTN, AE_BTN_MAIN } from "@/lib/aeButtonLook";
import { AE_FIX_HOLD_MS, aeMarkFixing } from "@/lib/aeConflictFix";
import { aeClock } from "@/lib/aeProgress";
import { aeFixQueued } from "@/lib/aeFixJoin";
import { aeFixConflicts } from "@/lib/aeWaitingInbox";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { Link } from "@/lib/routing";
import { cn } from "@/lib/utils";
import { useChatStore } from "@/store/chatStore";

interface Sent {
  at: number;
  to: string;
  title: string | null;
}

const QUEUED = {
  waits: {
    label: "Sending",
    title: "Goes once the chat is free; another Fix joins the same message",
  },
  retry: { label: "Not sent", title: "Press Retry on its line in that chat" },
};

/** Text that ends in an ellipsis when its place is too narrow, its leading space kept. */
const CUT = "min-w-0 overflow-hidden text-ellipsis whitespace-pre";

export function AeFixConflicts({
  sessionId,
  prUrl,
  sentAt,
  nowMs,
  fixing = false,
  sentTo,
  sentToTitle,
  small = false,
}: {
  sessionId: string;
  prUrl: string;
  /** When the server last sent it for this head, epoch seconds. */
  sentAt?: number | null;
  nowMs: number;
  /** The server lists the fix as the chat's: sent for this head, not yet past its wait. */
  fixing?: boolean;
  /** The chat the line went to, and its title when the caller may see it. */
  sentTo?: string | null;
  sentToTitle?: string | null;
  /** The dock's one-line pull request row: a 24 px button, also on a phone. */
  small?: boolean;
}) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  // The instant echo of a click, until the shared list says the fix is the chat's.
  const [sentHere, setSentHere] = useState<Sent | null>(null);
  // It also ends when the list shows another send (a new head's) or after the hold, so a fix
  // that never became the chat's cannot leave a dead chip.
  const other = sentHere !== null && sentAt != null && Math.abs(sentAt - sentHere.at) > 1;
  useEffect(() => {
    if (fixing || other) setSentHere(null);
  }, [fixing, other]);
  useEffect(() => {
    if (sentHere === null) return;
    const timer = setTimeout(() => setSentHere(null), AE_FIX_HOLD_MS);
    return () => clearTimeout(timer);
  }, [sentHere]);
  const sent: Sent | null = fixing
    ? { at: sentAt ?? 0, to: sentTo ?? sessionId, title: sentToTitle ?? null }
    : other
      ? null
      : sentHere;
  const fix = async () => {
    setBusy(true);
    try {
      const done = await aeFixConflicts(sessionId, prUrl);
      setSentHere({ at: done.sentAt, to: done.sessionId, title: done.title });
      aeMarkFixing(client, prUrl, done.sentAt, done.sessionId, done.title);
      void client.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY }, { cancelRefetch: false });
    } catch (error) {
      showToast(`Fix conflicts not sent: ${error instanceof Error ? error.message : "try again"}.`);
    } finally {
      setBusy(false);
    }
  };
  // In the chat it went to, its name says nothing.
  const here = useChatStore((s) => s.conversationId !== null && s.conversationId === sent?.to);
  const queued = useChatStore((s) => aeFixQueued(s.queuedMessages, prUrl));
  const chip = cn(
    AE_BTN,
    AE_BTN_MAIN,
    "shrink-0 whitespace-nowrap",
    small && "h-6 px-2 py-0 text-xs max-md:min-h-0",
  );
  const now = Math.max(nowMs, Date.now());
  // A line may wait for a busy chat longer than the server counts the fix as the chat's.
  if (sent || queued) {
    const clock = sent?.at ? ` ${aeClock(sent.at, undefined, now)}` : "";
    const named = !queued && sent?.title && !here ? sent : null;
    return (
      <span
        // A note longer than its place is cut, the name first, never drawn over what is beside it.
        className={cn(
          chip,
          "cursor-default gap-0 opacity-60",
          !queued && "relative min-w-0 shrink overflow-hidden",
          // The link inside is cut, or on a phone not drawn, and its own focus ring with it.
          named &&
            "has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-primary-foreground has-[a:focus-visible]:ring-inset",
          // The dock's one-line row: always wide enough for "Sent". On a phone a time without
          // room wraps to a second line, which is hidden.
          !queued &&
            small &&
            "min-w-12 max-md:flex-wrap max-md:content-start max-md:px-1.5 max-md:leading-[22px] md:max-w-56",
        )}
        aria-disabled="true"
        title={queued ? QUEUED[queued].title : `Sent${named ? ` to ${named.title}` : ""}${clock}`}
        data-testid="ae-fix-conflicts"
      >
        {queued ? (
          QUEUED[queued].label
        ) : (
          <>
            <span className="shrink-0">Sent</span>
            {named && (
              // A phone's one-line row has no room for the name, but still reads it out.
              <span className={cn(CUT, "shrink-[9999999]", small && "max-md:sr-only")}>
                {" to "}
                <Link
                  to={`/c/${named.to}`}
                  className="underline"
                  data-testid="ae-fix-conflicts-chat"
                >
                  {named.title}
                </Link>
              </span>
            )}
            <span className={CUT}>{clock}</span>
          </>
        )}
      </span>
    );
  }
  // Sent for this head, past its wait, and still conflicting: the owner's again.
  const again = sentAt ? `Fix sent ${aeClock(sentAt, undefined, now)} did not clear it` : null;
  return (
    <span className="contents">
      {again && !small && (
        <span className="text-[12.5px] text-muted-foreground" data-testid="ae-fix-conflicts-again">
          {again}
        </span>
      )}
      <button
        type="button"
        className={cn(chip, busy && "opacity-60")}
        disabled={busy}
        title={again ?? undefined}
        aria-label={again ? `Ask again: ${again}` : undefined}
        onClick={() => void fix()}
        data-testid="ae-fix-conflicts"
      >
        {busy ? "Fixing…" : again ? "Ask again" : "Fix conflicts"}
      </button>
    </span>
  );
}
