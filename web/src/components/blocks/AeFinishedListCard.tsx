// The master chat's finished-sessions list (omnigent-ae, 2026-11-29): one row per finished
// session with a box, its title as a link, the pull request chip and a one-line summary. The
// server decides what closes; the box is only the owner's answer. Drawn from the parsed card
// data (`@/lib/aeMasterCard`); every word is a plain text node.

import { CheckIcon, CircleCheckBigIcon, InfoIcon, ClockIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AE_CARD_FIELD,
  aeFinishedAnsweredLine,
  type AeFinishedCardData,
  type AeFinishedRow,
} from "@/lib/aeMasterCard";
import { Link, useLocation } from "@/lib/routing";
import { sessionNavigationSearch } from "@/lib/sessionNavigation";
import { cn } from "@/lib/utils";

// Text from a session may have no spaces at all; every such string wraps inside the card.
const WRAP = "[overflow-wrap:anywhere]";

function RowLink({ id, children }: { id: string; children: React.ReactNode }) {
  const search = sessionNavigationSearch(useLocation().search);
  return (
    <Link
      to={{ pathname: `/c/${id}`, search }}
      componentId="master_card.open_session"
      className={cn(
        WRAP,
        "min-w-0 font-medium text-foreground underline underline-offset-4 decoration-muted-foreground",
      )}
    >
      {children}
    </Link>
  );
}

function chipText(pr: NonNullable<AeFinishedRow["pr"]>): string {
  return `${pr.number}${pr.more > 0 ? ` +${pr.more}` : ""} · ${pr.state}`;
}

export function AeFinishedListCard({
  card,
  onChoose,
  className,
}: {
  card: AeFinishedCardData;
  onChoose: (content: Record<string, string | boolean>) => void;
  className?: string;
}) {
  const [ticks, setTicks] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(card.rows.map((r) => [r.key, r.ticked])),
  );
  // One tap only: a double tap must not post the verdict twice.
  const [sent, setSent] = useState(false);
  const count = card.rows.filter((r) => ticks[r.key]).length;
  const answer = (value: string) => () => {
    if (sent) return;
    setSent(true);
    onChoose({
      [AE_CARD_FIELD]: value,
      ...Object.fromEntries(card.rows.map((r) => [r.key, ticks[r.key] === true])),
    });
  };
  const anyMerged = card.rows.some((r) => r.ticked);
  return (
    <div
      role="group"
      aria-label="Finished sessions"
      data-testid="ae-finished-card"
      className={cn(
        "@container/mcard flex min-w-0 flex-col gap-2.5 rounded-lg border bg-card px-4 py-3.5 text-card-foreground",
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <CircleCheckBigIcon className="size-4 shrink-0 text-success" aria-hidden="true" />
        <span className="font-semibold whitespace-nowrap">Master chat</span>
        <span className="whitespace-nowrap text-muted-foreground">
          {card.mode === "only"
            ? "Session to close"
            : card.total === 1
              ? "1 finished session"
              : `${card.total} finished sessions`}
          {card.more > 0 ? `, ${card.more} more after` : ""}
        </span>
        {anyMerged && (
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            Merged ones start ticked
          </span>
        )}
        <span
          data-testid="ae-card-ref"
          className="ml-auto max-w-full min-w-0 truncate rounded-md border px-1.5 font-mono text-xs text-muted-foreground"
        >
          ref {card.ref}
        </span>
      </div>
      <ul className="flex min-w-0 flex-col gap-1.5">
        {card.rows.map((row) => (
          <li
            key={row.key}
            data-testid="ae-finished-row"
            className="flex min-w-0 items-start gap-2.5 rounded-md border bg-muted/30 px-2.5 py-2"
          >
            <Checkbox
              className="mt-0.5 border-foreground/50"
              aria-label={`Close ${row.session.title}`}
              checked={ticks[row.key] === true}
              disabled={sent}
              onCheckedChange={(checked) =>
                setTicks((t) => ({ ...t, [row.key]: checked === true }))
              }
            />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                <RowLink id={row.session.id}>{row.session.title}</RowLink>
                {row.pr && (
                  <span
                    data-testid="ae-finished-chip"
                    data-state={row.pr.state}
                    className="max-w-full min-w-0 truncate rounded-2xl border px-2 text-xs leading-5"
                  >
                    {chipText(row.pr)}
                  </span>
                )}
                {row.prUnknown && (
                  <span
                    data-testid="ae-finished-unknown"
                    className="max-w-full min-w-0 truncate rounded-2xl border border-dashed px-2 text-xs leading-5 text-muted-foreground"
                  >
                    state unavailable
                  </span>
                )}
                {row.status !== "review" && (
                  <span
                    data-testid="ae-finished-status"
                    className="max-w-full min-w-0 truncate rounded-2xl border border-yellow-600/60 px-2 text-xs leading-5"
                  >
                    {row.status}
                  </span>
                )}
                <span className="max-w-full min-w-0 truncate text-xs text-muted-foreground">
                  {row.age}
                </span>
              </div>
              {row.line && (
                <span className={cn(WRAP, "min-w-0 text-xs text-muted-foreground")}>
                  {row.line}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          className={cn(WRAP, "h-auto min-h-8 max-w-full min-w-0 py-1 whitespace-normal")}
          disabled={sent || count === 0}
          onClick={answer(card.close.value)}
        >
          {`Close ${count} ticked`}
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-label={card.leave.value}
          className={cn(WRAP, "h-auto min-h-8 max-w-full min-w-0 py-1 whitespace-normal")}
          disabled={sent}
          onClick={answer(card.leave.value)}
        >
          {card.leave.label}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={card.stop.value}
          className={cn(
            WRAP,
            "ml-auto h-auto min-h-8 max-w-full min-w-0 py-1 whitespace-normal text-muted-foreground",
          )}
          disabled={sent}
          onClick={answer(card.stop.value)}
        >
          {card.stop.label}
        </Button>
      </div>
    </div>
  );
}

/** An answered list, folded to one line. It never says anything closed (only the server knows). */
export function AeAnsweredFinished({
  card,
  response,
  className,
}: {
  card: AeFinishedCardData;
  response: { action: string; reason?: string; content?: Record<string, unknown> | null };
  className?: string;
}) {
  const { text, kind } = aeFinishedAnsweredLine(card, response);
  const Icon = kind === "pick" ? CheckIcon : kind === "expired" ? ClockIcon : InfoIcon;
  return (
    <div
      data-testid="ae-finished-answered"
      data-state="responded"
      data-kind={kind}
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-1.5 rounded-lg border border-muted px-4 py-2 text-sm text-muted-foreground",
        className,
      )}
    >
      <Icon
        className={cn(
          "size-4 shrink-0",
          kind === "pick" ? "text-success" : "text-muted-foreground",
        )}
      />
      <span className={cn(WRAP, "min-w-0 font-medium text-foreground")}>Finished sessions</span>
      <span className={cn(WRAP, "min-w-0")}>· {text}</span>
    </div>
  );
}
