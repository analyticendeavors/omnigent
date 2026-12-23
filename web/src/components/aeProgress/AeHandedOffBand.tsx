// The tray's "Handed off" band: the open questions of the handoff chats this chat opened, each
// answered in place as its own chat's card, in neutral grey. A pop-up shows as a row that opens
// its chat, where the card says what it would run.

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { QuestionCard } from "@/components/aeProgress/AeQuestionCards";
import { AE_BTN, AE_BTN_OTHER, AE_NEUTRAL_CARD } from "@/lib/aeButtonLook";
import { type AeHandedOff, aeHandedOffHoldKey, aeHandedOffLabel } from "@/lib/aeFamilyHandedOff";
import { aeReadingNote } from "@/lib/aeReadingAnswer";
import { type AeWaitingItem, aeSetCardHold, useAeWaitingShown } from "@/lib/aeWaitingCards";
import { useNavigate } from "@/lib/routing";
import { cn } from "@/lib/utils";
import { useChatStore } from "@/store/chatStore";

/** A reply being written, with the card it is for: kept if the card is answered elsewhere. */
interface Draft {
  item: AeWaitingItem;
  text: string;
  files: File[];
}

const chatName = (item: AeWaitingItem) => item.session_title?.trim() || "A handoff chat";

interface BandProps {
  sessionId: string;
  handed: AeHandedOff;
  /** A card was answered here, by its id: the dock may close behind the last one. */
  onAnswered?: (id: string) => void;
}

export function AeHandedOffBand(props: BandProps) {
  // A typed reply belongs to one chat's band.
  return <Band key={props.sessionId} {...props} />;
}

function Band({ sessionId, handed, onAnswered }: BandProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  // A look card that stops being ready under a typed reply left the band, but is not answered. It
  // stays while the band does, so emptying the reply to rewrite it does not take it away. A reply
  // emptied, sent or dismissed before that holds nothing.
  const typed = useRef(new Set<string>());
  const unready = (useAeWaitingShown() ?? []).filter(
    (item) => item.getting_ready && typed.current.has(item.id),
  );
  const live = new Set([...handed.cards, ...unready].map((card) => card.id));
  const gone = Object.values(drafts).flatMap(({ item }) => (live.has(item.id) ? [] : [item]));
  const cards = [...handed.cards, ...unready, ...gone].sort((a, b) => b.asked_at - a.asked_at);
  const queued = useChatStore((st) => st.queuedMessages);
  const answered = (item: AeWaitingItem) => live.has(item.id) && aeReadingNote(item, queued);
  const count = cards.filter((item) => !answered(item)).length + handed.prompts.length;

  // The dock keeps the tray open while a reply is typed, and drops the hold with the band.
  const held = cards.find((card) => drafts[card.id] || card.getting_ready) ?? null;
  useEffect(() => {
    aeSetCardHold(queryClient, aeHandedOffHoldKey(sessionId), held ? { item: held } : null);
  }, [queryClient, sessionId, held]);
  useEffect(
    () => () => aeSetCardHold(queryClient, aeHandedOffHoldKey(sessionId), null),
    [queryClient, sessionId],
  );

  const edit = (item: AeWaitingItem, change: Partial<Omit<Draft, "item">>) => {
    const { text, files } = { ...(drafts[item.id] ?? { text: "", files: [] }), ...change };
    if (text || files.length > 0) typed.current.add(item.id);
    else if (!item.getting_ready) typed.current.delete(item.id);
    setDrafts((was) => {
      const draft = { ...(was[item.id] ?? { text: "", files: [] }), ...change, item };
      if (draft.text || draft.files.length > 0) return { ...was, [item.id]: draft };
      if (!(item.id in was)) return was;
      const { [item.id]: _dropped, ...others } = was;
      return others;
    });
  };

  if (cards.length + handed.prompts.length === 0) return null;
  return (
    <section
      aria-label="Questions from chats this chat opened"
      className="mt-2.5 mb-2.5 border-t border-border/60 pt-2 first:mt-0.5 first:border-t-0 first:pt-0"
      data-testid="ae-handed-off"
    >
      <h3 className="mb-0.5 text-[11px] font-normal tracking-[0.08em] text-muted-foreground uppercase">
        {aeHandedOffLabel(count)}
      </h3>
      {cards.map((item) => (
        <QuestionCard
          key={item.id}
          item={item}
          neutral
          gone={!live.has(item.id)}
          from={chatName(item)}
          reply={drafts[item.id]?.text ?? ""}
          onReply={(text) => edit(item, { text })}
          attached={drafts[item.id]?.files}
          onAttached={(files) => edit(item, { files })}
          onAnswered={() => {
            typed.current.delete(item.id);
            onAnswered?.(item.id);
          }}
          onDismiss={() => edit(item, { text: "", files: [] })}
          onJump={() => navigate(item.url)}
        />
      ))}
      {handed.prompts.map((item) => (
        <div
          key={item.id}
          className={cn(
            "mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3 py-2.5",
            AE_NEUTRAL_CARD,
          )}
          data-testid="ae-handed-off-prompt"
          data-item={item.id}
        >
          <div className="min-w-0 flex-[1_1_240px]">
            <span className="block truncate text-xs text-muted-foreground" title={chatName(item)}>
              {chatName(item)}
            </span>
            <span className="text-[13.5px] leading-snug wrap-anywhere text-foreground">
              {item.text}
            </span>
          </div>
          <button
            type="button"
            className={cn(AE_BTN, AE_BTN_OTHER, "ml-auto shrink-0 whitespace-nowrap")}
            title="Answer this pop-up in its own chat"
            onClick={() => navigate(`/c/${encodeURIComponent(item.session_id!)}`)}
            data-testid="ae-handed-off-open"
          >
            Open chat ›
          </button>
        </div>
      ))}
    </section>
  );
}
