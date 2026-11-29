// The master chat's question card (omnigent-ae, 2026-11-29): one tile per choice, the number in
// the tile's upper left, its label, its meaning, a tag on the one the session recommends. The
// whole tile is the button. Drawn only from the parsed card data (`@/lib/aeMasterCard`); every
// word is a plain text node, and the one link is built here from the session id.

import { CheckIcon, MessageCircleQuestionMark } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AE_CARD_FIELD,
  AE_CARD_MAX_PIPS,
  aeAnsweredPick,
  type AeQuestionCardData,
} from "@/lib/aeMasterCard";
import { Link, useLocation } from "@/lib/routing";
import { sessionNavigationSearch } from "@/lib/sessionNavigation";
import { cn } from "@/lib/utils";
import { AeClampedMessage } from "./AeClampedMessage";

function SessionLink({
  id,
  className,
  children,
}: {
  id: string;
  className?: string;
  children: React.ReactNode;
}) {
  const search = sessionNavigationSearch(useLocation().search);
  return (
    <Link
      to={{ pathname: `/c/${id}`, search }}
      componentId="master_card.open_session"
      className={className}
    >
      {children}
    </Link>
  );
}

function Pips({ position, total }: { position: number; total: number }) {
  if (total > AE_CARD_MAX_PIPS) return null;
  return (
    <span className="flex shrink-0 gap-1" aria-hidden="true" data-testid="ae-card-pips">
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={cn("block h-1 w-4 rounded-sm", i < position ? "bg-primary" : "bg-border")}
        />
      ))}
    </span>
  );
}

export function AeQuestionCard({
  card,
  onChoose,
  className,
}: {
  card: AeQuestionCardData;
  onChoose: (content: Record<string, string>) => void;
  className?: string;
}) {
  // One tap only: a double tap must not post the verdict twice.
  const [sent, setSent] = useState(false);
  const ids = useId();
  const pick = (value: string) => () => {
    if (sent) return;
    setSent(true);
    onChoose({ [AE_CARD_FIELD]: value });
  };
  return (
    <div
      data-testid="ae-question-card"
      className={cn(
        "@container/mcard flex min-w-0 flex-col gap-2.5 rounded-lg border bg-card px-4 py-3.5 text-card-foreground",
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <MessageCircleQuestionMark className="size-4 shrink-0 text-yellow-600 dark:text-yellow-400" />
        <span className="font-semibold whitespace-nowrap">Master chat</span>
        <span className="whitespace-nowrap text-muted-foreground">
          question {card.position} of {card.total}
        </span>
        <Pips position={card.position} total={card.total} />
        <span
          data-testid="ae-card-ref"
          className="ml-auto rounded-md border px-1.5 font-mono text-xs whitespace-nowrap text-muted-foreground"
        >
          ref {card.ref}
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        <SessionLink
          id={card.session.id}
          className="min-w-0 break-words font-medium text-foreground underline underline-offset-4 decoration-muted-foreground"
        >
          {card.session.title}
        </SessionLink>
        <span className="whitespace-nowrap">waiting {card.waited}</span>
        {card.topic && (
          <span className="rounded-full border px-2 text-xs leading-5 whitespace-nowrap">
            {card.topic}
          </span>
        )}
      </div>
      {card.quote && (
        <div
          className="flex min-w-0 flex-col border-l-2 pl-2.5 text-sm"
          data-testid="ae-card-quote"
        >
          <small className="text-xs text-muted-foreground">
            Before it asked, the session wrote:
          </small>
          <AeClampedMessage message={card.quote} lines={2} plain />
        </div>
      )}
      <fieldset className="flex min-w-0 flex-col gap-2.5 border-0 p-0" disabled={sent}>
        <legend className="mb-2.5 p-0 text-base leading-snug font-semibold">{card.question}</legend>
        <div className="grid grid-cols-1 gap-2.5 pt-1 @md/mcard:grid-cols-2">
          {card.choices.map((choice) => {
            const meansId = `${ids}-${choice.n}`;
            return (
              <button
                key={choice.value}
                type="button"
                aria-label={choice.value}
                aria-describedby={choice.means ? meansId : undefined}
                disabled={sent}
                onClick={pick(choice.value)}
                data-recommended={choice.recommended ? "true" : "false"}
                className={cn(
                  "relative flex h-full min-w-0 flex-col items-start gap-1 rounded-lg border bg-muted/40 px-3 py-2.5 text-left",
                  "hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60",
                  choice.recommended && "border-primary",
                )}
              >
                {choice.recommended && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-2.5 right-3 rounded-full border border-primary bg-card px-2 text-[11.5px] leading-[19px] whitespace-nowrap text-primary"
                  >
                    The session recommends
                  </span>
                )}
                <span className="flex min-w-0 items-start gap-2">
                  <span
                    aria-hidden="true"
                    className="flex size-[22px] shrink-0 items-center justify-center rounded-md bg-border text-xs font-bold"
                  >
                    {choice.n}
                  </span>
                  <span className="min-w-0 break-words font-semibold">{choice.label}</span>
                </span>
                {choice.means && (
                  <span id={meansId} className="text-sm break-words text-muted-foreground">
                    {choice.means}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {[card.skip, card.stop].map((footer) => (
          <Button
            key={footer.value}
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            aria-label={footer.value}
            disabled={sent}
            onClick={pick(footer.value)}
          >
            {footer.label}
          </Button>
        ))}
        <SessionLink
          id={card.session.id}
          className="ml-auto text-sm whitespace-nowrap text-muted-foreground hover:text-foreground"
        >
          Open the session ↗
        </SessionLink>
      </div>
    </div>
  );
}

/** An answered card, folded to one line. It never says sent or delivered. */
export function AeAnsweredQuestion({
  card,
  response,
  className,
}: {
  card: AeQuestionCardData;
  response: { action: string; content?: Record<string, unknown> | null };
  className?: string;
}) {
  return (
    <div
      data-testid="ae-question-answered"
      data-state="responded"
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-1.5 rounded-lg border border-muted px-4 py-2 text-sm text-muted-foreground",
        className,
      )}
    >
      <CheckIcon className="size-4 shrink-0 text-success" />
      <span className="min-w-0 break-words font-medium text-foreground">{card.session.title}</span>
      <span>· {aeAnsweredPick(card, response)}</span>
    </div>
  );
}
