// A conflict whose fix is sent (omnigent-ae, 2026-12-17): one quiet Timeline line outside Your
// move that names the chat the line went to, when that is another one, and whether it is on it.

import { aeFixQueued } from "@/lib/aeFixJoin";
import { aeClock } from "@/lib/aeProgress";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { Link } from "@/lib/routing";
import { useChatStore } from "@/store/chatStore";

/** The pull request number in a GitHub pull request URL, or null. */
function prNumber(url: string | null | undefined): string | null {
  return /\/pull\/(\d+)/.exec(url ?? "")?.[1] ?? null;
}

const QUEUED = {
  waits: "fix goes once the chat is free",
  retry: "fix not sent, press Retry on its line in that chat",
};

export function AeFixingRow({ item, nowMs }: { item: AeWaitingItem; nowMs: number }) {
  const number = prNumber(item.url);
  const when = item.fix_sent_at ? ` ${aeClock(item.fix_sent_at, undefined, nowMs)}` : "";
  const state = item.fix_chat_busy === false ? "idle, waiting for its push" : "working";
  const to = item.fix_sent_to;
  // In the chat it went to, its name says nothing.
  const queued = useChatStore((s) => aeFixQueued(s.queuedMessages, item.url ?? ""));
  const here = useChatStore((s) => s.conversationId !== null && s.conversationId === to);
  return (
    <div
      className="mt-1.5 flex items-center gap-2 text-[12.5px] text-muted-foreground"
      data-testid="ae-fixing-row"
    >
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-amber-500" />
      <span className="min-w-0 flex-1">
        {`${number ? `PR #${number}` : "PR"} conflict: ${queued ? QUEUED[queued] : `fix sent${when}`}`}
        {!queued && to && !here && item.fix_sent_to_title ? (
          <>
            {" to "}
            <Link to={`/c/${to}`} className="font-semibold text-link hover:underline">
              {item.fix_sent_to_title}
            </Link>
          </>
        ) : null}
        {queued ? null : `, ${state}`}
      </span>
    </div>
  );
}
