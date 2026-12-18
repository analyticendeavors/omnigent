// A start card's facts as one string, so a refetch that brings the same facts back is no change
// (omnigent-ae, 2026-12-18): the card's press keeps its wait until the count or the chats move.

import { useMemo } from "react";
import type { AeStartFacts } from "@/lib/aeStartCard";

export function aeFactsKey(facts: Pick<AeStartFacts, "used" | "limit" | "chats">): string {
  return JSON.stringify([facts.used, facts.limit, facts.chats.map((c) => [c.id, c.title, c.why])]);
}

export function useAeFactsKey(facts: Pick<AeStartFacts, "used" | "limit" | "chats">): string {
  return useMemo(() => aeFactsKey(facts), [facts]);
}
