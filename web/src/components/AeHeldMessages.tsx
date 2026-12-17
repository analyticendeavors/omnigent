// Brings messages the session limit held back to the message box, and shows a line that may have
// arrived (omnigent-ae, 2026-12-17). See lib/aeHeldMessages.ts.
import { useEffect, useRef, useState } from "react";
import { openSessionFile } from "@/components/aeRail/AeRailSentFiles";
import { SessionImage } from "@/components/SessionImage";
import { Button } from "@/components/ui/button";
import { showToast } from "@/components/ui/toast";
import {
  AE_HOLD_CARD_PREFIX,
  type AeUnsureLine,
  aeAckOwed,
  aeDismissUnsure,
  aeFetchHeld,
  aeTakeHold,
  aeUnsureLines,
} from "@/lib/aeHeldMessages";
import { sessionFileContentPath } from "@/lib/aeRailSentFiles";
import { copyText } from "@/lib/clipboard";
import { useChatStore } from "@/store/chatStore";

const QUICK_MS = 2_000;
const QUICK_LOOKS = 15;
const SLOW_MS = 15_000;
// After a press, a device that is not in use lets the one that pressed take the words.
const YIELD_MS = 5_000;

const visible = () => document.visibilityState === "visible";

export function AeHeldMessages({
  sessionId,
  onInsert,
}: {
  sessionId: string;
  onInsert: (text: string, files: File[]) => void;
}) {
  // This chat's limit cards, open and answered: each change starts a look at the server.
  const cards = useChatStore((s) =>
    s.blocks.reduce(
      (n, b) =>
        b.type === "elicitation" && b.elicitationId.startsWith(AE_HOLD_CARD_PREFIX) ? n + 1 : n,
      0,
    ),
  );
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
  const [unsure, setUnsure] = useState<AeUnsureLine[]>([]);
  const insertRef = useRef(onInsert);
  insertRef.current = onInsert;
  // A look that was under way during a dismissal still lists the line.
  const dismissed = useRef(new Set<string>());
  const before = useRef({ cards, answered });
  const look = useRef<(pressed: boolean) => void>(() => {});

  useEffect(() => {
    const gone = new AbortController();
    let pressed = false;
    let looks = 0;
    let called = false;
    let wake = () => {};
    const call = () => {
      called = true;
      wake();
    };
    look.current = (press) => {
      pressed ||= press;
      looks = 0;
      call();
    };
    const pause = (ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      });
    /** Until `ms` pass (null: no limit) or something happens. */
    const rest = (ms: number | null) =>
      new Promise<void>((resolve) => {
        const timer = ms === null ? undefined : setTimeout(resolve, ms);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
        if (called) wake();
      });
    const box = {
      open: () => !gone.signal.aborted,
      insert: (text: string, files: File[]) => insertRef.current(text, files),
      say: (text: string) => showToast(text),
    };
    /** One look; whether to look again without being called. */
    const once = async () => {
      try {
        const holds = await aeFetchHeld(sessionId);
        if (box.open()) {
          setUnsure(aeUnsureLines(holds).filter((line) => !dismissed.current.has(line.id)));
        }
        for (const hold of holds) {
          if (!box.open() || hold.state !== "returned") continue;
          // One that fails is taken at a later look; it must not keep the others back.
          // oxlint-disable-next-line no-await-in-loop -- the words go in the box in order
          await aeTakeHold(hold, box).catch(() => {});
        }
        await aeAckOwed();
        // A line that may have arrived waits for the person, not for this page.
        return holds.some(
          (hold) => hold.state !== "returned" || hold.lines.some((line) => !line.unsure),
        );
      } catch {
        return true; // offline or a bad answer
      }
    };
    const run = async () => {
      /* oxlint-disable no-await-in-loop -- a poll: each round waits for the one before */
      while (box.open()) {
        called = false;
        let again = false;
        if (visible()) {
          if (pressed && !document.hasFocus()) await pause(YIELD_MS);
          pressed = false;
          if (!box.open()) return;
          again = await once();
          looks += 1;
        }
        await rest(again ? (looks < QUICK_LOOKS ? QUICK_MS : SLOW_MS) : null);
      }
      /* oxlint-enable no-await-in-loop */
    };
    void run();
    document.addEventListener("visibilitychange", call);
    return () => {
      document.removeEventListener("visibilitychange", call);
      gone.abort();
      wake();
    };
  }, [sessionId]);

  useEffect(() => {
    const was = before.current;
    before.current = { cards, answered };
    if (cards !== was.cards || answered !== was.answered) look.current(answered !== was.answered);
  }, [cards, answered]);

  if (unsure.length === 0) return null;
  const dismiss = (line: AeUnsureLine) =>
    void aeDismissUnsure(line).then(
      () => {
        dismissed.current.add(line.id);
        setUnsure((lines) => lines.filter((other) => other.id !== line.id));
      },
      () => showToast("Could not dismiss it. Try again."),
    );
  return (
    <div role="status" className="mx-3 mb-2 flex flex-col gap-2">
      {unsure.map((line) => (
        <div key={line.id} className="rounded-lg border border-border bg-card px-3 py-2 text-ui">
          <p className="font-medium">May have arrived. Check the chat.</p>
          {line.text && (
            <p className="line-clamp-3 whitespace-pre-wrap break-words text-muted-foreground">
              {line.text}
            </p>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {line.files.map((file) =>
              file.image ? (
                <SessionImage
                  key={file.id}
                  path={sessionFileContentPath(sessionId, file.id)}
                  alt={file.name}
                  className="h-12 rounded-md object-contain"
                />
              ) : (
                <Button
                  key={file.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="max-w-48"
                  onClick={() =>
                    void openSessionFile(sessionId, file.id, file.name).catch(() =>
                      showToast(`Could not open ${file.name}.`),
                    )
                  }
                >
                  <span className="truncate">{file.name}</span>
                </Button>
              ),
            )}
            {line.text && (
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
            )}
            <Button type="button" size="sm" variant="ghost" onClick={() => dismiss(line)}>
              Dismiss
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
