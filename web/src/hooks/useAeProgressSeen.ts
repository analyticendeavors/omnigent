// What finished since the user last looked at a chat's timeline. The look is
// recorded once per opening of the timeline, and the answer is kept until it
// closes, so a poll can never clear the band before it is drawn.

import { useEffect, useRef, useState } from "react";
import { type AeProgressSeen, parseAeProgressSeen } from "@/lib/aeProgress";
import { authenticatedFetch } from "@/lib/identity";
import { isTempConvId } from "@/lib/tempConversationId";

async function postSeen(sessionId: string): Promise<AeProgressSeen | null> {
  try {
    const res = await authenticatedFetch(
      `/v1/ae/sessions/${encodeURIComponent(sessionId)}/progress/seen`,
      { method: "POST" },
    );
    return res.ok ? parseAeProgressSeen(await res.json()) : null;
  } catch {
    // Nothing to show: the timeline reads the same without the band.
    return null;
  }
}

/**
 * Calls `POST /v1/ae/sessions/{id}/progress/seen` once while mounted. Null
 * until it answers, and on any failure (an older server has no such route):
 * the band is only ever extra.
 */
export function useAeProgressSeen(sessionId: string | null | undefined): AeProgressSeen | null {
  const [seen, setSeen] = useState<{ id: string; answer: AeProgressSeen | null } | null>(null);
  // StrictMode mounts twice; a second call would answer "nothing since" and
  // wipe the band, so both mounts share the one answer.
  const asked = useRef<{ id: string; answer: Promise<AeProgressSeen | null> } | null>(null);
  useEffect(() => {
    if (!sessionId || isTempConvId(sessionId)) return;
    if (asked.current?.id !== sessionId) {
      asked.current = { id: sessionId, answer: postSeen(sessionId) };
    }
    let live = true;
    void asked.current.answer.then((answer) => {
      if (live) setSeen({ id: sessionId, answer });
    });
    return () => {
      live = false;
    };
  }, [sessionId]);
  return seen && seen.id === sessionId ? seen.answer : null;
}
