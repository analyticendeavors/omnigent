// The master chat's decisions card (omnigent-ae, 2026-12-03). "Needs you" rows first, each with
// its button, then folded "I handled" and "Watching" rows. Drawn from the parsed card data
// (`@/lib/aeBriefCard`); every word is a plain text node. Merge fetches the pull request fresh,
// stops unless it reads ready, and merges pinned to the head SHA it just read, through the same
// route as the pull request card, so the server's merge gate still decides.

import { CheckIcon, ChevronRightIcon, ClockIcon, InfoIcon, ListChecksIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { aeBriefAnsweredLine, type AeBriefCardData, type AeBriefRow } from "@/lib/aeBriefCard";
import { AE_CARD_FIELD } from "@/lib/aeMasterCard";
import { AePrError, aeReadyToMerge, fetchAePrCard, mergeAePr } from "@/lib/aePrs";
import { Link, useLocation } from "@/lib/routing";
import { sessionNavigationSearch } from "@/lib/sessionNavigation";
import { cn } from "@/lib/utils";

const WRAP = "[overflow-wrap:anywhere]";
const LINK = "font-medium text-foreground underline underline-offset-4 decoration-muted-foreground";
const DOT = { merge: "bg-success", answer: "bg-warning", open: "bg-warning" } as const;

type MergeState = { phase: "idle" | "busy" | "merged" } | { phase: "refused"; why: string };

function Decision({
  row,
  onAnswer,
  disabled,
}: {
  row: AeBriefRow;
  onAnswer: (value: string) => void;
  disabled: boolean;
}) {
  const search = sessionNavigationSearch(useLocation().search);
  const [merge, setMerge] = useState<MergeState>({ phase: "idle" });
  const open = { pathname: `/c/${row.session.id}`, search };
  const name = (
    <Link to={open} componentId="brief_card.open_session" className={cn(WRAP, LINK)}>
      {row.session.title}
    </Link>
  );
  const doMerge = async () => {
    if (!row.pr || merge.phase === "busy" || merge.phase === "merged") return;
    setMerge({ phase: "busy" });
    try {
      const pr = await fetchAePrCard(row.pr.repo, row.pr.number, true);
      const method = pr.merge.default_method;
      if (!aeReadyToMerge(pr) || !method) {
        setMerge({ phase: "refused", why: pr.merge.reason ?? "It is not ready to merge now." });
        return;
      }
      await mergeAePr(pr, method, row.session.id);
      setMerge({ phase: "merged" });
    } catch (error) {
      setMerge({
        phase: "refused",
        why: error instanceof AePrError ? error.message : "The merge did not go through.",
      });
    }
  };
  let button: React.ReactNode;
  if (row.kind === "merge") {
    button =
      merge.phase === "merged" ? (
        <span className="flex items-center gap-1 text-sm text-success">
          <CheckIcon className="size-4" aria-hidden="true" />
          Merged
        </span>
      ) : (
        <Button
          size="sm"
          aria-label={`Merge ${row.pr?.repo}#${row.pr?.number}`}
          disabled={disabled || merge.phase === "busy"}
          onClick={() => void doMerge()}
        >
          Merge
        </Button>
      );
  } else if (row.kind === "answer") {
    button = (
      <Button
        size="sm"
        variant="outline"
        disabled={disabled}
        onClick={() => row.value && onAnswer(row.value)}
      >
        Answer
      </Button>
    );
  } else {
    button = (
      <Button asChild size="sm" variant="outline">
        <Link to={open} componentId="brief_card.open_button">
          Open
        </Link>
      </Button>
    );
  }
  return (
    <li
      data-testid={`ae-brief-row-${row.kind}`}
      className="flex min-w-0 flex-col gap-1 rounded-md border bg-muted/30 px-2.5 py-2"
    >
      <div className="flex min-w-0 items-start gap-2 text-sm">
        <span aria-hidden="true" className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[row.kind])} />
        <span className={cn(WRAP, "min-w-0 flex-1")}>
          {row.kind === "merge" && row.pr ? (
            <>
              {"Merge "}
              <a
                href={row.pr.url}
                target="_blank"
                rel="noopener noreferrer"
                className={LINK}
              >{`${row.pr.repo}#${row.pr.number}`}</a>
              {" in "}
              {name}
            </>
          ) : (
            <>
              {name} {row.why}
            </>
          )}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">{row.age}</span>
        {button}
      </div>
      {merge.phase === "refused" && (
        <span role="alert" className={cn(WRAP, "pl-4 text-xs text-destructive")}>
          {merge.why}
        </span>
      )}
    </li>
  );
}

function Fold({ testId, summary, children }: { testId: string; summary: string; children?: React.ReactNode }) {
  return (
    <details data-testid={testId} className="group min-w-0 rounded-md border bg-muted/20 text-sm">
      <summary className="flex min-w-0 cursor-pointer list-none items-start gap-1.5 px-2.5 py-1.5 text-muted-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon className="mt-0.5 size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
        <span className={cn(WRAP, "min-w-0")}>{summary}</span>
      </summary>
      {children}
    </details>
  );
}

function WatchRows({ watch }: { watch: AeBriefCardData["watch"] }) {
  const { look, lot, orphans } = watch;
  if (!look.length && !lot.length && !orphans.n) return null;
  return (
    <ul className="flex flex-col gap-0.5 px-2.5 pb-2 pl-8 text-xs text-muted-foreground">
      {look.map((line) => (
        <li key={`look-${line}`} className={WRAP}>{`To look at: ${line}`}</li>
      ))}
      {lot.map((line) => (
        <li key={`lot-${line}`} className={WRAP}>{`Parking Lot, due: ${line}`}</li>
      ))}
      {orphans.n > 0 && (
        <li className={WRAP}>
          {`${orphans.n} pull request${orphans.n === 1 ? "" : "s"} no session owns`}
          {orphans.prs.map((p) => (
            <span key={p.url}>
              {" "}
              <a href={p.url} target="_blank" rel="noopener noreferrer" className={LINK}>
                {`${p.repo}#${p.number}`}
              </a>
            </span>
          ))}
        </li>
      )}
    </ul>
  );
}

export function AeBriefCard({
  card,
  onChoose,
  className,
}: {
  card: AeBriefCardData;
  onChoose: (content: Record<string, string>) => void;
  className?: string;
}) {
  // One tap only: a double tap must not post the pick twice.
  const [sent, setSent] = useState(false);
  const pick = (value: string) => {
    if (sent) return;
    setSent(true);
    onChoose({ [AE_CARD_FIELD]: value });
  };
  return (
    <div
      role="group"
      aria-label="What needs you"
      data-testid="ae-brief-card"
      className={cn(
        "flex min-w-0 flex-col gap-2 overflow-hidden rounded-lg border bg-card px-4 py-3.5 text-card-foreground",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <ListChecksIcon className="size-4 shrink-0 text-yellow-600 dark:text-yellow-400" aria-hidden="true" />
        <span className="font-semibold">{`Needs you · ${card.total}${card.sources.length ? "+" : ""}`}</span>
      </div>
      {card.rows.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-1.5">
          {card.rows.map((row) => (
            <Decision key={row.key} row={row} onAnswer={pick} disabled={sent} />
          ))}
        </ul>
      )}
      {card.sources.length > 0 && (
        <span role="status" className={cn(WRAP, "text-xs text-destructive")}>
          {`Some reads failed (${card.sources.join("; ")}); counts may be low.`}
        </span>
      )}
      {card.more > 0 && (
        <span className="text-xs text-muted-foreground">{`${card.more} more, ask me for the rest`}</span>
      )}
      {card.handled.count > 0 && (
        <Fold testId="ae-brief-handled" summary={`I handled ${card.handled.count}`}>
          <ul className="flex flex-col gap-0.5 px-2.5 pb-2 pl-8 text-xs text-muted-foreground">
            {card.handled.lines.map((line) => (
              <li key={line} className={WRAP}>
                {line}
              </li>
            ))}
          </ul>
        </Fold>
      )}
      <Fold testId="ae-brief-watching" summary={card.watching}>
        <WatchRows watch={card.watch} />
      </Fold>
      <div className="flex justify-end">
        <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={sent} onClick={() => pick(card.done.value)}>
          {card.done.label}
        </Button>
      </div>
    </div>
  );
}

/** An answered decisions card, folded to one line. */
export function AeAnsweredBrief({
  card,
  response,
  className,
}: {
  card: AeBriefCardData;
  response: { action: string; reason?: string; content?: Record<string, unknown> | null };
  className?: string;
}) {
  const { text, kind } = aeBriefAnsweredLine(card, response);
  const Icon = kind === "pick" ? CheckIcon : kind === "expired" ? ClockIcon : InfoIcon;
  return (
    <div
      data-testid="ae-brief-answered"
      data-state="responded"
      data-kind={kind}
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-1.5 rounded-lg border border-muted px-4 py-2 text-sm text-muted-foreground",
        className,
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      <span className={cn(WRAP, "min-w-0 font-medium text-foreground")}>What needs you</span>
      <span className={cn(WRAP, "min-w-0")}>· {text}</span>
    </div>
  );
}
