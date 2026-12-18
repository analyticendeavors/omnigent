// The swap card above the message box (omnigent-ae, 2026-12-18, session limit step 6, the look
// the owner voted for): how many chats are at work, Start it or Not now, and one tile per chat at
// work with Park it. The held message waits in the chat as a bubble meanwhile, and the box stays
// open, so more lines join it. `AeStartCardView` draws it from plain props, so a start card in a
// starter chat (step 7) can reuse it.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, CirclePlayIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AE_START_CARD_QUERY_ROOT,
  type AeStartAnswer,
  type AeStartChat,
  aeFetchStartFacts,
  aeHoldIdOf,
  aePendingHoldCard,
  aePressStart,
  aeSetStartCardOn,
  aeStartQuestion,
} from "@/lib/aeStartCard";
import { useAeFactsKey } from "@/lib/aeStartFactsKey";
import { overlayAeStatusIntoCaches } from "@/lib/aeStatusOverlay";
import { cn } from "@/lib/utils";
import { useChatStore } from "@/store/chatStore";

/** 36 px high on a desktop, 44 px to tap on a phone. */
const BTN = "h-9 px-3.5 text-[15px] font-normal max-md:h-11 max-md:flex-1";
const OUTLINE = "bg-card dark:border-border-strong/50 dark:bg-card";

export const AE_START_EYEBROW = "Ready to start";
export const AE_START_HINT = "Not now puts your words back in the box";
export const AE_START_PARK_LEAD = "Or park one and start this in its place:";

export interface AeStartCardViewProps {
  question: string;
  chats: readonly AeStartChat[];
  busy?: boolean;
  error?: string | null;
  onStart: () => void;
  onNotNow: () => void;
  onPark: (chatId: string) => void;
  /** The line beside Not now; a start card from a chat says what Not now does there. */
  hint?: string;
  /** The words above the tiles. */
  parkLead?: string;
}

export function AeStartCardView({
  question,
  chats,
  busy = false,
  error = null,
  onStart,
  onNotNow,
  onPark,
  hint = AE_START_HINT,
  parkLead = AE_START_PARK_LEAD,
}: AeStartCardViewProps) {
  return (
    <section
      aria-label="Ready to start"
      data-testid="ae-start-card"
      className="mx-3 overflow-hidden rounded-t-2xl border border-b-0 border-border bg-card shadow-[0_-4px_16px_#0000000d]"
    >
      <div className="flex max-h-[60dvh] flex-col gap-3 overflow-y-auto border-t-2 border-brand-accent bg-brand-accent/8 px-3.5 pt-3.5 pb-4 md:px-4 [scrollbar-width:thin]">
        <p className="flex items-center gap-2 text-[13px] leading-5 tracking-[.08em] text-brand-accent uppercase">
          <CirclePlayIcon aria-hidden className="size-[18px] shrink-0" />
          {AE_START_EYEBROW}
        </p>
        <h4 className="text-[17px] leading-6 font-semibold text-foreground">{question}</h4>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" className={BTN} disabled={busy} onClick={onStart}>
            <CheckIcon aria-hidden />
            Start it
          </Button>
          <Button
            type="button"
            variant="outline"
            className={cn(BTN, OUTLINE)}
            disabled={busy}
            onClick={onNotNow}
          >
            Not now
          </Button>
          <span className="text-[15px] text-muted-foreground max-md:basis-full md:ml-auto">
            {hint}
          </span>
        </div>
        {chats.length > 0 && (
          <>
            <p className="text-[15px] text-muted-foreground">{parkLead}</p>
            <ul className="grid gap-2.5 md:grid-cols-2">
              {chats.map((chat) => (
                <li
                  key={chat.id}
                  data-testid="ae-start-tile"
                  className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-card py-2 pr-2 pl-3"
                >
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] leading-6" title={chat.title}>
                      {chat.title}
                    </span>
                    <span className="block truncate text-[14px] leading-5 text-muted-foreground">
                      {chat.why}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className={cn("h-9 shrink-0 px-3 text-[15px] font-normal md:h-8", OUTLINE)}
                    disabled={busy}
                    aria-label={`Park ${chat.title} and start this chat`}
                    onClick={() => onPark(chat.id)}
                  >
                    Park it
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

/** The card for this chat's open limit card, while the server has the swap card on. */
export function AeStartCard({ sessionId }: { sessionId: string | null | undefined }) {
  const card = useChatStore((s) =>
    sessionId && s.conversationId === sessionId ? aePendingHoldCard(s.blocks, sessionId) : null,
  );
  // Nothing is asked of the server, and no query hook runs, without an open limit card.
  if (!sessionId || card === null) return null;
  return <Asked key={card} sessionId={sessionId} card={card} />;
}

function Asked({ sessionId, card }: { sessionId: string; card: string }) {
  const query = useQuery({
    queryKey: [AE_START_CARD_QUERY_ROOT, sessionId, card],
    queryFn: () => aeFetchStartFacts(sessionId),
    retry: 1,
    // The count moves while the card waits: a chat may rest, wake or be parked elsewhere.
    refetchInterval: 30_000,
  });
  // Off on the server, or no answer: the approval card in the chat takes the question.
  const on = query.isError ? false : query.data === undefined ? null : query.data !== null;
  useEffect(() => {
    if (on !== null) aeSetStartCardOn(on);
  }, [on]);
  if (!query.data) return null;
  return <Pressable card={card} facts={query.data} />;
}

function Pressable({
  card,
  facts,
}: {
  card: string;
  facts: NonNullable<Awaited<ReturnType<typeof aeFetchStartFacts>>>;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flying = useRef(false);
  const holdId = aeHoldIdOf(card)!;
  // A refetch with the same facts keeps a press's wait; a changed card or count frees it.
  const seen = useAeFactsKey(facts);
  useEffect(() => {
    if (!flying.current) setBusy(false);
  }, [card, seen]);
  const press = async (answer: AeStartAnswer, parkId?: string) => {
    if (flying.current || busy) return;
    flying.current = true;
    setBusy(true);
    setError(null);
    try {
      const { parked } = await aePressStart(holdId, answer, parkId);
      if (parked) overlayAeStatusIntoCaches(queryClient, parked, "parked");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the server. Try again.");
      setBusy(false);
      void queryClient.invalidateQueries({ queryKey: [AE_START_CARD_QUERY_ROOT] });
    } finally {
      flying.current = false;
    }
  };
  return (
    <AeStartCardView
      question={aeStartQuestion(facts.used)}
      chats={facts.chats}
      busy={busy}
      error={error}
      onStart={() => void press("start")}
      onNotNow={() => void press("not_now")}
      onPark={(id) => void press("park", id)}
    />
  );
}
