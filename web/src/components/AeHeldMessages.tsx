// Brings messages the session limit held back to the message box, and shows a line that may have
// arrived (omnigent-ae, 2026-12-17). See lib/aeHeldMessages.ts.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { showToast } from "@/components/ui/toast";
import {
  AE_HOLD_CARD_PREFIX,
  aeAckTaken,
  aeDismissUnsure,
  aeFetchHeld,
  aeTakeHold,
  aeUnsureLines,
} from "@/lib/aeHeldMessages";
import { copyText } from "@/lib/clipboard";
import { useChatStore } from "@/store/chatStore";

const POLL_MS = 2_000;
// One line's release may run 300 s on the server before it comes back.
const POLL_FOR_MS = 330_000;
// After a press, a device that is not in use lets the one that pressed take the words.
const YIELD_MS = 5_000;

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export function AeHeldMessages({
  sessionId,
  onInsert,
}: {
  sessionId: string;
  onInsert: (text: string, files: File[]) => void;
}) {
  // Counts this chat's answered limit cards: each answer starts a look at the server.
  const answered = useChatStore((s) =>
    s.blocks.reduce(
      (n, b) =>
        b.type === "elicitation" &&
        b.elicitationId.startsWith(AE_HOLD_CARD_PREFIX) &&
        b.status !== "pending"
          ? n + 1
          : n,
      0,
    ),
  );
  const [seen, setSeen] = useState(0);
  const [unsure, setUnsure] = useState(() => aeUnsureLines(sessionId));
  const insertRef = useRef(onInsert);
  insertRef.current = onInsert;
  const answeredBefore = useRef(answered);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") setSeen((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  useEffect(() => {
    const gone = new AbortController();
    const pressed = answered !== answeredBefore.current;
    answeredBefore.current = answered;
    const box = {
      open: () => !gone.signal.aborted,
      insert: (text: string, files: File[]) => insertRef.current(text, files),
      say: (text: string) => showToast(text),
    };
    const look = async () => {
      const until = Date.now() + POLL_FOR_MS;
      if (pressed && !document.hasFocus()) await pause(YIELD_MS);
      /* oxlint-disable no-await-in-loop -- a poll: each round waits for the one before */
      while (box.open() && Date.now() < until) {
        let more = true;
        try {
          const holds = await aeFetchHeld(sessionId);
          for (const hold of holds) {
            if (box.open() && hold.state === "returned") await aeTakeHold(hold, box);
          }
          if (box.open()) setUnsure(aeUnsureLines(sessionId));
          await aeAckTaken();
          // Without a press, a message that waits for one is no reason to keep asking.
          more = holds.some((hold) => pressed || hold.state !== "held");
        } catch {
          // offline or a bad answer: ask again
        }
        if (!more) return;
        await pause(POLL_MS);
      }
      /* oxlint-enable no-await-in-loop */
    };
    void look();
    return () => {
      gone.abort();
    };
  }, [sessionId, answered, seen]);

  if (unsure.length === 0) return null;
  const drop = (id: string) => {
    aeDismissUnsure(id);
    setUnsure(aeUnsureLines(sessionId));
  };
  return (
    <div role="status" className="mx-3 mb-2 flex flex-col gap-2">
      {unsure.map((line) => (
        <div key={line.id} className="rounded-lg border border-border bg-card px-3 py-2 text-ui">
          <p className="font-medium">May have arrived. Check the chat.</p>
          <p className="line-clamp-3 whitespace-pre-wrap break-words text-muted-foreground">
            {line.text}
          </p>
          <div className="mt-1 flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                void copyText(line.text).then(
                  () => showToast("Copied."),
                  () => showToast("Could not copy. Select the text instead."),
                )
              }
            >
              Copy
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => drop(line.id)}>
              Dismiss
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
