// The rabbit hole check above the composer (omnigent-ae, 2026-12-17): what the chat has worked on,
// and three ways on. It sits flush on the composer's gray bar and holds nothing: the chat keeps
// working and messages go in while it waits.

import { useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ClockIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAeProgress } from "@/hooks/useAeProgress";
import { AE_PROGRESS_WARN_TEXT } from "@/lib/aeProgress";
import {
  type AeRabbitChoice,
  aePostRabbit,
  aeRabbitItem,
  aeRabbitRows,
  aeRabbitTitle,
} from "@/lib/aeRabbitCard";
import { overlayAeStatusIntoCaches } from "@/lib/aeStatusOverlay";
import { type AeWaitingItem, useAeWaitingShown } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { cn } from "@/lib/utils";

/** 32 px high on a desktop, 44 px to tap on a phone. */
const BTN = "px-3 text-sm max-md:h-11 max-md:flex-auto";
/** The outline variant's own dark border cannot be seen on the amber wash. */
const OUTLINE = "bg-card font-normal dark:border-border-strong/50 dark:bg-card";

/** Posts one press at a time, then rereads the waiting list, which drops the answered check.
 *  Park it also shows the new status on the chat's cached rows, as the status menu does. */
export function useAeRabbitPress(sessionId: string) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const press = async (choice: AeRabbitChoice) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await aePostRabbit(sessionId, choice);
      if (choice === "park") overlayAeStatusIntoCaches(queryClient, sessionId, "parked");
      await queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return { press, busy, error };
}

export function AeRabbitCard({ sessionId }: { sessionId: string | null | undefined }) {
  const item = aeRabbitItem(useAeWaitingShown(), sessionId);
  return item && sessionId ? <Card key={item.id} item={item} sessionId={sessionId} /> : null;
}

function Card({ item, sessionId }: { item: AeWaitingItem; sessionId: string }) {
  const { rows, more, total } = aeRabbitRows(useAeProgress(sessionId).data);
  const { press, busy, error } = useAeRabbitPress(sessionId);
  const [confirming, setConfirming] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const handOffRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  // The pressed button leaves the page, so the keyboard goes where the choice went.
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
    else if (wasConfirming.current) handOffRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);
  const title = aeRabbitTitle(item, total);
  return (
    <section
      aria-label="Rabbit hole check"
      data-testid="ae-rabbit-card"
      className="mx-3 overflow-hidden rounded-t-2xl border border-b-0 border-border bg-card shadow-[0_-4px_16px_#0000000d]"
    >
      <div
        className={cn(
          "flex flex-col gap-2.5 border-t-2 border-warning bg-warning/8 px-3.5 pt-3 pb-3.5",
          // The hand-off line is one line more: the card grows for it, so no row is cut.
          confirming ? "max-h-[70dvh]" : "max-h-[60dvh]",
        )}
      >
        <p
          className={cn(
            "flex items-center gap-1.5 text-[11px] leading-5 tracking-[.08em] uppercase",
            AE_PROGRESS_WARN_TEXT,
          )}
        >
          <ClockIcon aria-hidden className="size-4 shrink-0" />
          Rabbit hole check · the chat keeps working
        </p>
        <h4 className="text-[15px] leading-[21px] font-semibold text-foreground">{title}</h4>
        {rows.length > 0 && (
          <ul className="flex min-h-14 flex-col gap-2 overflow-y-auto [scrollbar-color:var(--border-strong)_transparent] [scrollbar-width:thin]">
            {rows.map((row) => (
              <li
                key={row.id}
                data-testid="ae-rabbit-row"
                className="flex shrink-0 items-center gap-2 rounded-lg border border-border bg-card py-[7px] pr-2 pl-2.5"
              >
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] leading-5" title={row.title}>
                    {row.title}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{row.state}</span>
                </div>
                <span
                  aria-hidden
                  className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-border md:w-[72px]"
                >
                  <span className="block h-full bg-success" style={{ width: `${row.percent}%` }} />
                </span>
              </li>
            ))}
            {more > 0 && <li className="px-2.5 text-xs text-muted-foreground">+{more} more</li>}
          </ul>
        )}
        {confirming ? (
          <>
            <p className="text-sm text-foreground">
              The chat writes up what is left and starts a new chat. This one becomes a reference.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                ref={confirmRef}
                type="button"
                className={cn(BTN, "font-normal")}
                disabled={busy}
                onClick={() => void press("handoff")}
              >
                <CheckIcon aria-hidden />
                Hand off
              </Button>
              <Button
                type="button"
                variant="outline"
                className={cn(BTN, OUTLINE)}
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                Back
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              className={cn(BTN, "font-normal max-md:basis-full")}
              disabled={busy}
              onClick={() => void press("keep")}
            >
              <CheckIcon aria-hidden />
              Keep going
            </Button>
            {item.can_hand_off && (
              <Button
                ref={handOffRef}
                type="button"
                variant="outline"
                className={cn(BTN, OUTLINE)}
                disabled={busy}
                onClick={() => setConfirming(true)}
              >
                Hand off what is left ›
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              className={cn(BTN, OUTLINE)}
              disabled={busy}
              onClick={() => void press("park")}
            >
              Park it
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
