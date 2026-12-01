// The server watcher's fix list in the master chat (omnigent-ae, 2026-11-30): one row per
// finding. A row with a fix has a box; the others say that none is offered. The server rechecks
// every ticked row before it acts, so a box is only the owner's answer. Drawn from the parsed
// card data (`@/lib/aeFixCard`); every word is a plain text node.

import { CheckIcon, ClockIcon, InfoIcon, WrenchIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { aeFixAnsweredLine, type AeFixCardData, type AeFixWhat } from "@/lib/aeFixCard";
import { AE_CARD_FIELD } from "@/lib/aeMasterCard";
import { Link, useLocation } from "@/lib/routing";
import { sessionNavigationSearch } from "@/lib/sessionNavigation";
import { cn } from "@/lib/utils";

// Text from a session or a host may have no spaces at all; every such string wraps.
const WRAP = "[overflow-wrap:anywhere]";
const BUTTON = "h-auto min-h-8 max-w-full min-w-0 py-1 whitespace-normal";
const WHAT_WORDS: Record<AeFixWhat, string> = {
  helper_merged: "Finished helper, pull requests merged",
  helper_done: "Finished helper",
  side_chat: "Side chat left open",
  box: "On the box",
};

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

export function AeFixListCard({
  card,
  onChoose,
  className,
}: {
  card: AeFixCardData;
  onChoose: (content: Record<string, string | boolean>) => void;
  className?: string;
}) {
  const fixable = card.rows.filter((r) => r.fix !== null);
  const [ticks, setTicks] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(fixable.map((r) => [r.key, r.ticked])),
  );
  // One tap only: a double tap must not post the verdict twice.
  const [sent, setSent] = useState(false);
  const count = fixable.filter((r) => ticks[r.key]).length;
  const answer = (value: string) => () => {
    if (sent) return;
    setSent(true);
    onChoose({
      [AE_CARD_FIELD]: value,
      ...Object.fromEntries(fixable.map((r) => [r.key, ticks[r.key] === true])),
    });
  };
  return (
    <div
      role="group"
      aria-label="Fixes"
      data-testid="ae-fix-card"
      className={cn(
        "flex min-w-0 flex-col gap-2.5 rounded-lg border bg-card px-4 py-3.5 text-card-foreground",
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <WrenchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="font-semibold whitespace-nowrap">Master chat</span>
        <span className="whitespace-nowrap text-muted-foreground">
          {fixable.length === 1 ? "1 fix offered" : `${fixable.length} fixes offered`}
          {card.more > 0 ? `, ${card.more} more after` : ""}
        </span>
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
            data-testid="ae-fix-row"
            className="flex min-w-0 items-start gap-2.5 rounded-md border bg-muted/30 px-2.5 py-2"
          >
            {row.fix ? (
              <Checkbox
                className="mt-0.5 border-foreground/50"
                aria-label={`${row.label}: ${row.subject}`}
                checked={ticks[row.key] === true}
                disabled={sent}
                onCheckedChange={(checked) =>
                  setTicks((t) => ({ ...t, [row.key]: checked === true }))
                }
              />
            ) : (
              <span className="size-4 shrink-0" aria-hidden="true" />
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className={cn(WRAP, "min-w-0 text-sm")}>{row.subject}</span>
              <span className={cn(WRAP, "min-w-0 text-xs text-muted-foreground")}>
                {WHAT_WORDS[row.what]}
                {row.family && (
                  <>
                    {" in "}
                    <RowLink id={row.family.id}>{row.family.title}</RowLink>
                  </>
                )}
              </span>
              <span className={cn(WRAP, "min-w-0 text-xs text-muted-foreground")}>
                {row.fix ? row.label : "No fix offered; open it to decide"}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Answer from the desktop app or a browser. An answer from the iPhone app is not counted.
      </p>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          className={cn(WRAP, BUTTON)}
          disabled={sent || count === 0}
          onClick={answer(card.fix.value)}
        >
          {`Fix ${count} ticked`}
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-label={card.leave.value}
          className={cn(WRAP, BUTTON)}
          disabled={sent}
          onClick={answer(card.leave.value)}
        >
          {card.leave.label}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={card.stop.value}
          className={cn(WRAP, BUTTON, "ml-auto text-muted-foreground")}
          disabled={sent}
          onClick={answer(card.stop.value)}
        >
          {card.stop.label}
        </Button>
      </div>
    </div>
  );
}

/** An answered list, folded to one line. */
export function AeAnsweredFixes({
  card,
  response,
  className,
}: {
  card: AeFixCardData;
  response: { action: string; reason?: string; content?: Record<string, unknown> | null };
  className?: string;
}) {
  const { text, kind } = aeFixAnsweredLine(card, response);
  const Icon = kind === "pick" ? CheckIcon : kind === "expired" ? ClockIcon : InfoIcon;
  return (
    <div
      data-testid="ae-fix-answered"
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
      <span className={cn(WRAP, "min-w-0 font-medium text-foreground")}>Fixes</span>
      <span className={cn(WRAP, "min-w-0")}>· {text}</span>
    </div>
  );
}
