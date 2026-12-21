// The master chat's question card (omnigent-ae, 2026-11-29): one tile per choice, the number in
// the tile's upper left, its label, its meaning, a tag on the one the session recommends. The
// whole tile is the button. Drawn only from the parsed card data (`@/lib/aeMasterCard`); every
// word is a plain text node, and the one link is built here from the session id.
// 2026-12-01: both cards show the reading above the question (the relay card's plain, the ask
// card's as markdown) in the Read first box; an answered card can open it again.

import {
  CheckIcon,
  ClockIcon,
  ExternalLinkIcon,
  InfoIcon,
  MessageCircleQuestionMark,
} from "lucide-react";
import { type RefObject, useId, useRef, useState } from "react";
import { useAeArmed } from "@/hooks/useAeArmed";
import { useAeCardKeyRegistration } from "@/hooks/useAeCardKeys";
import { Button } from "@/components/ui/button";
import {
  AE_ASK_NOTICE,
  AE_CARD_FIELD,
  AE_CARD_MAX_PIPS,
  AE_CARD_READING_LABEL,
  AE_CARD_READING_NOTE,
  aeAnsweredLine,
  aeAskAnsweredLine,
  type AeAskCardData,
  type AeQuestionCardData,
} from "@/lib/aeMasterCard";
import { Link, useLocation } from "@/lib/routing";
import { sessionNavigationSearch } from "@/lib/sessionNavigation";
import { AE_KEY_CHIP_MCARD } from "@/lib/aeTile";
import type { AeTypedSend } from "@/lib/aeTypedAnswer";
import { cn } from "@/lib/utils";
import { AeClampedMessage } from "./AeClampedMessage";
import { AeReadFirst } from "./AeReadFirst";
import { AeTypedAnswerRow } from "./AeTypedAnswerRow";

// Text from a session may have no spaces at all; every such string wraps inside the card.
const WRAP = "[overflow-wrap:anywhere]";

// --card is see-through in some dark palettes: lay it over the page color so the
// question text above a pill does not show through it.
const PILL_FILL = { background: "linear-gradient(var(--card), var(--card)), var(--background)" };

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

/** The answered card's way back to what the owner read: closed until asked. */
function AnsweredReading({
  reading,
  plain,
  safe,
  label,
}: {
  reading: string;
  plain?: boolean;
  safe?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="self-start text-sm text-primary underline-offset-2 hover:underline"
      >
        {open ? "Hide what you read" : "Show what you read"}
      </button>
      {open && <AeReadFirst reading={reading} plain={plain} safe={safe} label={label} />}
    </>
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
  revealRef,
}: {
  card: AeQuestionCardData;
  onChoose: (content: Record<string, string>) => void;
  className?: string;
  /** Marks the card for `useAeRevealTop`, which reads this span's parent as the card. */
  revealRef?: RefObject<HTMLSpanElement | null>;
}) {
  // One tap only: a double tap must not post the verdict twice.
  const [sent, setSent] = useState(false);
  const ids = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const isArmed = useAeArmed(rootRef);
  useAeCardKeyRegistration({ kind: "choice", root: () => rootRef.current, armed: isArmed });
  const pick = (value: string) => () => {
    if (sent) return;
    setSent(true);
    onChoose({ [AE_CARD_FIELD]: value });
  };
  return (
    <div
      ref={rootRef}
      data-testid="ae-question-card"
      className={cn(
        "@container/mcard flex min-w-0 flex-col gap-2.5 rounded-lg border bg-card px-4 py-3.5 text-card-foreground",
        className,
      )}
    >
      {revealRef && <span ref={revealRef} hidden />}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <MessageCircleQuestionMark className="size-4 shrink-0 text-yellow-600 dark:text-yellow-400" />
        <span className="font-semibold whitespace-nowrap">Master chat</span>
        <span className="whitespace-nowrap text-muted-foreground">
          question {card.position} of {card.total}
        </span>
        <Pips position={card.position} total={card.total} />
        <span
          data-testid="ae-card-ref"
          className="ml-auto max-w-full min-w-0 truncate rounded-md border px-1.5 font-mono text-xs text-muted-foreground"
        >
          ref {card.ref}
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        <SessionLink
          id={card.session.id}
          className={cn(
            WRAP,
            "min-w-0 font-medium text-foreground underline underline-offset-4 decoration-muted-foreground",
          )}
        >
          {card.session.title}
        </SessionLink>
        <span className="max-w-full min-w-0 truncate">waiting {card.waited}</span>
        {card.topic && (
          <span
            className={cn(WRAP, "min-w-0 max-w-full rounded-2xl border px-2 text-xs leading-5")}
          >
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
      {card.reading && (
        <AeReadFirst
          reading={card.reading}
          plain
          safe={card.readingFormatted}
          question
          label={AE_CARD_READING_LABEL}
        />
      )}
      {card.hasReading && !card.reading && (
        <div
          className="flex min-w-0 items-start gap-1.5 text-sm"
          data-testid="ae-card-reading-note"
        >
          <InfoIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0">{AE_CARD_READING_NOTE}</span>
        </div>
      )}
      <fieldset className="flex min-w-0 flex-col gap-2.5 border-0 p-0" disabled={sent}>
        <legend className={cn(WRAP, "mb-2.5 max-w-full p-0 text-base leading-snug font-semibold")}>
          {card.question}
        </legend>
        <div className="grid grid-cols-1 gap-2.5 pt-1 @md/mcard:grid-cols-2">
          {card.choices.map((choice) => {
            const meansId = `${ids}-${choice.n}`;
            return (
              <button
                key={choice.value}
                type="button"
                aria-label={choice.value}
                data-ae-choice-index={choice.n}
                aria-keyshortcuts={choice.n <= 4 ? String(choice.n) : undefined}
                aria-describedby={choice.means ? meansId : undefined}
                disabled={sent}
                onClick={pick(choice.value)}
                data-recommended={choice.recommended ? "true" : "false"}
                className={cn(
                  "relative flex h-full w-full min-w-0 flex-col items-start rounded-lg border bg-muted/40 px-3 py-2.5 text-left",
                  "hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60",
                  choice.recommended && "border-primary",
                )}
              >
                {choice.recommended && (
                  <span
                    aria-hidden="true"
                    style={PILL_FILL}
                    className="absolute -top-2.5 right-3 z-10 rounded-full border border-primary px-2 text-[11.5px] leading-[19px] whitespace-nowrap text-primary"
                  >
                    The session recommends
                  </span>
                )}
                <span className="grid w-full min-w-0 grid-cols-[22px_minmax(0,1fr)] items-start gap-x-2 gap-y-1">
                  <span
                    aria-hidden="true"
                    className="flex size-[22px] items-center justify-center rounded-md bg-border text-xs font-bold"
                  >
                    {choice.n}
                  </span>
                  <span className={cn(WRAP, "min-w-0 font-semibold")}>{choice.label}</span>
                  {choice.means && (
                    <span
                      id={meansId}
                      className={cn(WRAP, "col-start-2 min-w-0 text-sm text-muted-foreground")}
                    >
                      {choice.means}
                    </span>
                  )}
                </span>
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
            className={cn(
              WRAP,
              "h-auto min-h-8 max-w-full min-w-0 py-1 text-left whitespace-normal text-muted-foreground",
            )}
            aria-label={footer.value}
            disabled={sent}
            onClick={pick(footer.value)}
          >
            {footer.label}
          </Button>
        ))}
        <SessionLink
          id={card.session.id}
          className="ml-auto inline-flex items-center gap-1 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground"
        >
          Open the session
          <ExternalLinkIcon className="size-3.5 shrink-0" aria-hidden="true" />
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
  response: { action: string; reason?: string; content?: Record<string, unknown> | null };
  className?: string;
}) {
  const { text, kind } = aeAnsweredLine(card, response);
  const Icon = kind === "pick" ? CheckIcon : kind === "expired" ? ClockIcon : InfoIcon;
  return (
    <div
      data-testid="ae-question-answered"
      data-state="responded"
      data-kind={kind}
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-lg border border-muted px-4 py-2 text-sm text-muted-foreground",
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
        <Icon
          className={cn(
            "size-4 shrink-0",
            kind === "pick" ? "text-success" : "text-muted-foreground",
          )}
        />
        <span className={cn(WRAP, "min-w-0 font-medium text-foreground")}>
          {card.session.title}
        </span>
        <span className={cn(WRAP, "min-w-0")}>· {text}</span>
      </div>
      {card.reading && (
        <AnsweredReading
          reading={card.reading}
          plain
          safe={card.readingFormatted}
          label={AE_CARD_READING_LABEL}
        />
      )}
    </div>
  );
}

/**
 * The master chat's own question (2026-11-29): the agent's words, so the card says so, has no ref,
 * no place in a walk and no numbers, and every choice is a tile whose label is bold. A relay tile
 * says exactly what it sends; Skip and Stop belong to a walk, Not now to a plain question. With
 * `typed` the owner can type an answer under the tiles instead; one answer goes, once.
 */
export function AeAskCard({
  card,
  onChoose,
  typed,
  className,
  revealRef,
}: {
  card: AeAskCardData;
  onChoose: (content: Record<string, string>) => void;
  typed?: AeTypedSend;
  className?: string;
  revealRef?: RefObject<HTMLSpanElement | null>;
}) {
  const [sent, setSent] = useState(false);
  const ids = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const isArmed = useAeArmed(rootRef);
  useAeCardKeyRegistration({ kind: "choice", root: () => rootRef.current, armed: isArmed });
  const once = (send: () => void) => {
    if (sent) return;
    setSent(true);
    send();
  };
  const pick = (value: string) => () => once(() => onChoose({ [AE_CARD_FIELD]: value }));
  const footers = [card.skip, card.stop, card.notNow].filter((f) => f !== null);
  return (
    <div
      ref={rootRef}
      data-testid="ae-ask-card"
      className={cn(
        "@container/mcard flex min-w-0 flex-col gap-2.5 overflow-clip rounded-lg border bg-card px-4 py-3.5 text-card-foreground",
        className,
      )}
    >
      {revealRef && <span ref={revealRef} hidden />}
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <MessageCircleQuestionMark className="size-4 shrink-0 text-yellow-600 dark:text-yellow-400" />
          <span className="font-semibold">Master chat asks</span>
        </div>
        <span className="text-xs text-muted-foreground" data-testid="ae-ask-notice">
          {AE_ASK_NOTICE}
        </span>
      </div>
      {card.session && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <SessionLink
            id={card.session.id}
            className={cn(
              WRAP,
              "min-w-0 font-medium text-foreground underline underline-offset-4 decoration-muted-foreground",
            )}
          >
            {card.session.title}
          </SessionLink>
          {card.waited && (
            <span className="max-w-full min-w-0 truncate">waiting {card.waited}</span>
          )}
        </div>
      )}
      {card.reading && <AeReadFirst reading={card.reading} question />}
      <fieldset className="flex min-w-0 flex-col gap-2.5 border-0 p-0" disabled={sent}>
        <legend className={cn(WRAP, "mb-2.5 max-w-full p-0 text-base leading-snug font-semibold")}>
          {card.question}
        </legend>
        <div className="grid grid-cols-1 gap-2.5 pt-1 @md/mcard:grid-cols-2">
          {card.choices.map((choice, i) => {
            const lineId = `${ids}-${i}`;
            const line = choice.relay
              ? `Sends exactly "${choice.label}" to ${card.session?.title ?? ""}`
              : choice.means;
            return (
              <button
                key={choice.value}
                type="button"
                aria-label={choice.value}
                data-ae-choice-index={i + 1}
                aria-keyshortcuts={i < 4 ? String(i + 1) : undefined}
                aria-describedby={line ? lineId : undefined}
                disabled={sent}
                onClick={pick(choice.value)}
                data-recommended={choice.recommended ? "true" : "false"}
                className={cn(
                  "relative flex h-full w-full min-w-0 flex-col items-start gap-1 rounded-lg border bg-muted/40 px-3 py-2.5 text-left",
                  "hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60",
                  choice.recommended && "border-primary",
                )}
              >
                {choice.recommended && (
                  <span
                    aria-hidden="true"
                    style={PILL_FILL}
                    className="absolute -top-2.5 right-3 z-10 rounded-full border border-primary px-2 text-[11.5px] leading-[19px] whitespace-nowrap text-primary"
                  >
                    Recommended
                  </span>
                )}
                <span className={cn(WRAP, "min-w-0 max-w-full font-semibold")}>{choice.label}</span>
                {line && (
                  <span
                    id={lineId}
                    className={cn(WRAP, "min-w-0 max-w-full text-sm text-muted-foreground")}
                  >
                    {line}
                  </span>
                )}
                {i < 4 && (
                  <kbd aria-hidden="true" className={cn(AE_KEY_CHIP_MCARD, "mt-auto self-end")}>
                    {i + 1}
                  </kbd>
                )}
              </button>
            );
          })}
        </div>
        {typed && (
          <AeTypedAnswerRow
            mode={typed.mode}
            draft={typed.draft}
            disabled={sent}
            onSend={(words) => once(() => typed.onSend(words))}
          />
        )}
      </fieldset>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {footers.map((footer) => (
          <Button
            key={footer.value}
            size="sm"
            variant="ghost"
            className={cn(
              WRAP,
              "h-auto min-h-8 max-w-full min-w-0 py-1 text-left whitespace-normal text-muted-foreground",
            )}
            aria-label={footer.value}
            disabled={sent}
            onClick={pick(footer.value)}
          >
            {footer.label}
          </Button>
        ))}
        {card.session && (
          <SessionLink
            id={card.session.id}
            className="ml-auto inline-flex items-center gap-1 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground"
          >
            Open the session
            <ExternalLinkIcon className="size-3.5 shrink-0" aria-hidden="true" />
          </SessionLink>
        )}
      </div>
    </div>
  );
}

/** An answered ask card, folded to one line. It never says sent. */
export function AeAnsweredAsk({
  card,
  response,
  className,
}: {
  card: AeAskCardData;
  response: { action: string; reason?: string; content?: Record<string, unknown> | null };
  className?: string;
}) {
  const { text, kind } = aeAskAnsweredLine(card, response);
  const Icon = kind === "pick" ? CheckIcon : kind === "expired" ? ClockIcon : InfoIcon;
  return (
    <div
      data-testid="ae-ask-answered"
      data-state="responded"
      data-kind={kind}
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-lg border border-muted px-4 py-2 text-sm text-muted-foreground",
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
        <Icon
          className={cn(
            "size-4 shrink-0",
            kind === "pick" ? "text-success" : "text-muted-foreground",
          )}
        />
        <span className={cn(WRAP, "min-w-0 font-medium text-foreground")}>
          {card.session ? card.session.title : "Master chat asks"}
        </span>
        <span className={cn(WRAP, "min-w-0")}>· {text}</span>
      </div>
      {card.reading && <AnsweredReading reading={card.reading} />}
    </div>
  );
}
