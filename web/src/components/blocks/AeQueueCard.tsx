// The master chat's queue card (omnigent-ae, 2026-11-30, patch 0478): what waits on the owner,
// in three groups, and where to start. Nothing is checked by the server for this card, so it
// says so in a fixed line, wears no ref chip and has no Reject; the pick only decides where the
// run starts. Drawn from the parsed card data (`@/lib/aeMasterCard`); every word from the data is
// a plain text node that wraps, so no name or reason can widen the card.

import { CheckIcon, ClockIcon, InfoIcon, ListChecksIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AE_CARD_FIELD,
  AE_QUEUE_NOTICE,
  aeQueueAnsweredLine,
  type AeQueueCardData,
  type AeQueueGroup,
} from "@/lib/aeMasterCard";
import { Link, useLocation } from "@/lib/routing";
import { sessionNavigationSearch } from "@/lib/sessionNavigation";
import { cn } from "@/lib/utils";

const WRAP = "[overflow-wrap:anywhere]";

function NameLink({ id, children }: { id: string; children: React.ReactNode }) {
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

function Group({
  testId,
  label,
  group,
  note,
}: {
  testId: string;
  label: string;
  group: AeQueueGroup;
  note?: string | null;
}) {
  return (
    <li
      data-testid={testId}
      className="flex min-w-0 flex-col gap-0.5 rounded-md border bg-muted/30 px-2.5 py-2"
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-semibold">{group.count}</span>
        <span className={cn(WRAP, "min-w-0")}>{label}</span>
        {note && <span className="min-w-0 truncate text-xs text-muted-foreground">{note}</span>}
      </div>
      {group.names.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground">
          {group.names.map((n) => (
            <li key={n.id} className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              <NameLink id={n.id}>{n.title}</NameLink>
              {n.reason && <span className={cn(WRAP, "min-w-0")}>waits on {n.reason}</span>}
            </li>
          ))}
          {group.more > 0 && <li>{`${group.more} more`}</li>}
        </ul>
      )}
    </li>
  );
}

export function AeQueueCard({
  card,
  onChoose,
  className,
}: {
  card: AeQueueCardData;
  onChoose: (content: Record<string, string>) => void;
  className?: string;
}) {
  // One tap only: a double tap must not post the pick twice.
  const [sent, setSent] = useState(false);
  const pick = (value: string) => () => {
    if (sent) return;
    setSent(true);
    onChoose({ [AE_CARD_FIELD]: value });
  };
  return (
    <div
      role="group"
      aria-label="What waits on you"
      data-testid="ae-queue-card"
      className={cn(
        "@container/mcard flex min-w-0 flex-col gap-2.5 overflow-hidden rounded-lg border bg-card px-4 py-3.5 text-card-foreground",
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <ListChecksIcon
            className="size-4 shrink-0 text-yellow-600 dark:text-yellow-400"
            aria-hidden="true"
          />
          <span className="font-semibold whitespace-nowrap">Master chat</span>
          <span className="whitespace-nowrap text-muted-foreground">{`${card.total} wait on you`}</span>
        </div>
        <span className="text-xs text-muted-foreground" data-testid="ae-queue-notice">
          {AE_QUEUE_NOTICE}
        </span>
      </div>
      <ul className="flex min-w-0 flex-col gap-1.5">
        <Group
          testId="ae-queue-questions"
          label={
            card.questions.count === 1 ? "question to answer here" : "questions to answer here"
          }
          group={card.questions}
          note={card.questions.oldest ? `oldest ${card.questions.oldest}` : null}
        />
        <Group
          testId="ae-queue-finished"
          label="finished"
          group={card.finished}
          note={card.finished.merged > 0 ? `${card.finished.merged} merged` : null}
        />
        <Group testId="ae-queue-there" label="to answer in their own chat" group={card.there} />
      </ul>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {card.starts.map((s, i) => (
          <Button
            key={s.value}
            size="sm"
            variant={i === 0 ? "default" : "outline"}
            className={cn(WRAP, "h-auto min-h-8 max-w-full min-w-0 py-1 whitespace-normal")}
            disabled={sent}
            onClick={pick(s.value)}
          >
            {s.label}
          </Button>
        ))}
        <Button
          size="sm"
          variant="ghost"
          className={cn(
            WRAP,
            "ml-auto h-auto min-h-8 max-w-full min-w-0 py-1 whitespace-normal text-muted-foreground",
          )}
          disabled={sent}
          onClick={pick(card.notNow.value)}
        >
          {card.notNow.label}
        </Button>
      </div>
    </div>
  );
}

/** An answered queue card, folded to one line. It never says anything started or was sent. */
export function AeAnsweredQueue({
  card,
  response,
  className,
}: {
  card: AeQueueCardData;
  response: { action: string; reason?: string; content?: Record<string, unknown> | null };
  className?: string;
}) {
  const { text, kind } = aeQueueAnsweredLine(card, response);
  const Icon = kind === "pick" ? CheckIcon : kind === "expired" ? ClockIcon : InfoIcon;
  return (
    <div
      data-testid="ae-queue-answered"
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
      <span className={cn(WRAP, "min-w-0 font-medium text-foreground")}>What waits on you</span>
      <span className={cn(WRAP, "min-w-0")}>· {text}</span>
    </div>
  );
}
