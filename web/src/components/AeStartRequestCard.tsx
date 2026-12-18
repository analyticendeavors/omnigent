// The start card from a chat (omnigent-ae, 2026-12-18, session limit step 7): a chat that started
// another chat at a full count keeps working, and this card above its message box asks the owner.
// It draws the swap card with the new chat's title; the server starts it once and tells the chat.

import { QueryClientContext, useQuery, useQueryClient } from "@tanstack/react-query";
import { useContext, useEffect, useRef, useState } from "react";
import { AeStartCardView } from "@/components/AeStartCard";
import { useAeFactsKey } from "@/lib/aeStartFactsKey";
import {
  AE_START_REQUEST_HINT,
  AE_START_REQUEST_PARK_LEAD,
  AE_START_REQUEST_QUERY_ROOT,
  type AeStartRequestAnswer,
  aeFetchStartRequest,
  aePressStartRequest,
  aeStartRequestItem,
  aeStartRequestQuestion,
} from "@/lib/aeStartRequest";
import { overlayAeStatusIntoCaches } from "@/lib/aeStatusOverlay";
import { useAeWaitingShown } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";

/**
 * This chat's oldest open start card, while the waiting list has one. Like the limit card, no
 * query hook runs where nothing can be asked: outside a query client it draws nothing.
 */
export function AeStartRequestCard({ sessionId }: { sessionId: string | null | undefined }) {
  if (!useContext(QueryClientContext) || !sessionId) return null;
  return <Listed sessionId={sessionId} />;
}

function Listed({ sessionId }: { sessionId: string }) {
  const item = aeStartRequestItem(useAeWaitingShown(), sessionId);
  if (!item?.start_id) return null;
  return <Asked key={item.start_id} requestId={item.start_id} />;
}

function Asked({ requestId }: { requestId: string }) {
  const query = useQuery({
    queryKey: [AE_START_REQUEST_QUERY_ROOT, requestId],
    queryFn: () => aeFetchStartRequest(requestId),
    retry: 1,
    refetchInterval: 30_000,
  });
  if (!query.data) return null;
  return <Pressable requestId={requestId} facts={query.data} />;
}

function Pressable({
  requestId,
  facts,
}: {
  requestId: string;
  facts: NonNullable<Awaited<ReturnType<typeof aeFetchStartRequest>>>;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flying = useRef(false);
  const seen = useAeFactsKey(facts);
  useEffect(() => {
    if (!flying.current) setBusy(false);
  }, [requestId, seen]);
  const press = async (answer: AeStartRequestAnswer, parkId?: string) => {
    if (flying.current || busy) return;
    flying.current = true;
    setBusy(true);
    setError(null);
    try {
      const { parked } = await aePressStartRequest(requestId, answer, parkId);
      if (parked) overlayAeStatusIntoCaches(queryClient, parked, "parked");
      // Answered: the item leaves the waiting list, and the card with it.
      await queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the server. Try again.");
      setBusy(false);
      void queryClient.invalidateQueries({ queryKey: [AE_START_REQUEST_QUERY_ROOT] });
    } finally {
      flying.current = false;
    }
  };
  return (
    <AeStartCardView
      question={aeStartRequestQuestion(facts.used, facts.title)}
      chats={facts.chats}
      busy={busy}
      error={error}
      hint={AE_START_REQUEST_HINT}
      parkLead={AE_START_REQUEST_PARK_LEAD}
      onStart={() => void press("start")}
      onNotNow={() => void press("not_now")}
      onPark={(id) => void press("park", id)}
    />
  );
}
