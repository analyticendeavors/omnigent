// A stopped chat in Your move as one row (omnigent-ae, 2026-12-14, vote A "One row each"): a red
// dot, the title on one line, the short cause in red, the time, then Retry (filled), Fix it,
// Open and x. Below 560 px (the row's own width) it stacks: title and time, the cause, then the buttons.

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LoaderCircleIcon } from "lucide-react";
import { showToast } from "@/components/ui/toast";
import { AE_BTN, AE_BTN_MAIN, AE_BTN_OTHER } from "@/lib/aeButtonLook";
import { aeClock } from "@/lib/aeProgress";
import { aeDismissStopped, aeWithoutStopped } from "@/lib/aeStoppedDismiss";
import { aeFixStopped, aeRetryStopped, aeStoppedParts, aeStoppedRetry } from "@/lib/aeStoppedRow";
import {
  AE_STOPPED_HOLD_MS,
  aeMarkStoppedFixed,
  aeMarkStoppedSent,
  aeStoppedFixedAt,
  aeStoppedSentAt,
} from "@/lib/aeStoppedSent";
import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { useNavigate } from "@/lib/routing";
import { cn } from "@/lib/utils";

// Wide, the buttons are a compact 24 px; a phone keeps the 44 px tap height from AE_BTN.
const BTN = cn(AE_BTN, "shrink-0 whitespace-nowrap md:h-6 md:px-2.5 md:py-0 md:text-[12.5px]");
const TEXT_BTN =
  "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md px-1.5 whitespace-nowrap focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none max-md:min-h-11 max-md:min-w-11";

export function AeStoppedRow({
  item,
  here,
  nowMs,
}: {
  item: AeWaitingItem;
  /** The chat whose pane draws the list: Fix it queues there; its own row needs no Open. */
  here: string | null;
  nowMs: number;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  // Sent and queued are held by chat (lib/aeStoppedSent), read on every draw; the counter only
  // draws the row again, after a tap and when a hold ends.
  const [, redraw] = useState(0);
  const sessionId = item.session_id;
  const sentAt = sessionId ? aeStoppedSentAt(sessionId) : null;
  const fixedAt = sessionId ? aeStoppedFixedAt(sessionId) : null;
  const fixed = fixedAt !== null;
  const held = [sentAt, fixedAt].filter((at): at is number => at !== null);
  const holdEnds = held.length > 0 ? Math.min(...held) + AE_STOPPED_HOLD_MS : 0;
  useEffect(() => {
    if (!holdEnds) return;
    const timer = setTimeout(() => redraw((n) => n + 1), Math.max(0, holdEnds - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [holdEnds]);
  if (!sessionId) return null;
  const { title, cause } = aeStoppedParts(item);
  const how = aeStoppedRetry(item, here === sessionId);
  const canFix = Boolean(here) && here !== sessionId;
  const retry = async () => {
    if (!how) return;
    setBusy(true);
    try {
      if ((await aeRetryStopped(sessionId, how)) === "stale") {
        showToast("That chat is not stopped any more, so its row is cleared.");
        queryClient.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, (list) =>
          list ? aeWithoutStopped(list, sessionId) : list,
        );
        void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
        return;
      }
      aeMarkStoppedSent(sessionId);
      redraw((n) => n + 1);
    } catch (error) {
      showToast(`Retry not sent: ${error instanceof Error ? error.message : "try again"}.`);
    } finally {
      setBusy(false);
    }
  };
  const fix = () => {
    if (!here) return;
    try {
      aeFixStopped(here, item);
      aeMarkStoppedFixed(sessionId);
      redraw((n) => n + 1);
    } catch (error) {
      showToast(`Fix it not queued: ${error instanceof Error ? error.message : "try again"}.`);
    }
  };
  const dismiss = () =>
    aeDismissStopped(queryClient, sessionId).catch((error: unknown) =>
      showToast(`Could not dismiss it: ${error instanceof Error ? error.message : "try again"}.`),
    );
  const when = item.asked_at ? aeClock(item.asked_at, undefined, nowMs) : "";
  return (
    <li
      className="border-t border-foreground/10 first:border-t-0"
      data-testid="ae-progress-move"
      data-item={item.id}
      data-kind={item.kind}
    >
      <article
        aria-label={`${title}: ${cause}`}
        className="@container/srow py-1.5"
        data-testid="ae-stopped-row"
      >
        <div
          className={cn(
            "grid grid-cols-[8px_minmax(0,1fr)_auto] items-baseline gap-x-2 gap-y-1",
            "@min-[560px]/srow:flex @min-[560px]/srow:items-center @min-[560px]/srow:gap-x-2.5",
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "col-start-1 row-start-1 inline-block size-2 shrink-0 self-start rounded-full bg-red-500",
              "mt-[6px]",
              "@min-[560px]/srow:mt-0 @min-[560px]/srow:self-center",
            )}
          />
          <b
            className={cn(
              "col-start-2 row-start-1 min-w-0 text-sm leading-snug font-semibold wrap-anywhere text-foreground dark:text-[#f1f1f3]",
              "@min-[560px]/srow:flex-1 @min-[560px]/srow:truncate",
            )}
            title={title}
            data-testid="ae-stopped-title"
          >
            {title}
          </b>
          {sentAt ? (
            <span
              role="status"
              className="col-span-2 col-start-2 row-start-2 inline-flex shrink-0 items-center gap-1.5 text-[12.5px] whitespace-nowrap text-muted-foreground"
              data-testid="ae-stopped-sent"
            >
              <LoaderCircleIcon aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />
              Retry sent {aeClock(sentAt / 1000, undefined, Math.max(nowMs, sentAt))}
            </span>
          ) : (
            <>
              <span
                className="col-span-2 col-start-2 row-start-2 shrink-0 text-[12.5px] whitespace-nowrap text-red-600 dark:text-red-400"
                data-testid="ae-stopped-cause"
              >
                {cause}
              </span>
              {when && (
                <span
                  className="col-start-3 row-start-1 shrink-0 text-xs whitespace-nowrap text-muted-foreground"
                  data-testid="ae-stopped-time"
                >
                  {when}
                </span>
              )}
            </>
          )}
          <div
            className={cn(
              "col-span-2 col-start-2 row-start-3 flex flex-wrap items-center gap-1.5 pt-1",
              "@min-[560px]/srow:contents",
            )}
          >
            {!sentAt && how && (
              <button
                type="button"
                className={cn(BTN, AE_BTN_MAIN)}
                disabled={busy}
                onClick={() => void retry()}
                data-testid="ae-stopped-retry"
              >
                {busy ? "Retrying…" : "Retry"}
              </button>
            )}
            {!sentAt && canFix && (
              <button
                type="button"
                className={cn(BTN, how ? AE_BTN_OTHER : AE_BTN_MAIN)}
                disabled={fixed}
                aria-label={fixed ? "Fix it, queued in this chat" : undefined}
                onClick={fix}
                data-testid="ae-stopped-fix"
              >
                Fix it
              </button>
            )}
            {sessionId !== here && (
              <button
                type="button"
                className={cn(TEXT_BTN, "text-[13px] text-link hover:underline")}
                onClick={() => navigate(`/c/${encodeURIComponent(sessionId)}`)}
                data-testid="ae-row-open-chat"
              >
                Open ›
              </button>
            )}
            <button
              type="button"
              aria-label={`Dismiss: ${title}`}
              className={cn(
                TEXT_BTN,
                "text-[15px] leading-none text-muted-foreground hover:bg-foreground/10 hover:text-foreground",
              )}
              onClick={() => void dismiss()}
              data-testid="ae-row-dismiss-stopped"
            >
              ×
            </button>
          </div>
        </div>
      </article>
    </li>
  );
}
