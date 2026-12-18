// A conflict whose fix is sent (omnigent-ae, 2026-12-17): one quiet Timeline line outside Your
// move that names the chat the line went to and whether it is on it.

import { aeClock } from "@/lib/aeProgress";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { Link } from "@/lib/routing";

/** The pull request number in a GitHub pull request URL, or null. */
function prNumber(url: string | null | undefined): string | null {
  return /\/pull\/(\d+)/.exec(url ?? "")?.[1] ?? null;
}

export function AeFixingRow({ item, nowMs }: { item: AeWaitingItem; nowMs: number }) {
  const number = prNumber(item.url);
  const when = item.fix_sent_at ? ` ${aeClock(item.fix_sent_at, undefined, nowMs)}` : "";
  const state = item.fix_chat_busy === false ? "idle, waiting for its push" : "working";
  const to = item.fix_sent_to;
  return (
    <div
      className="mt-1.5 flex items-center gap-2 text-[12.5px] text-muted-foreground"
      data-testid="ae-fixing-row"
    >
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-amber-500" />
      <span className="min-w-0 flex-1">
        {`${number ? `PR #${number}` : "PR"} conflict: fix sent${when}`}
        {to && item.fix_sent_to_title ? (
          <>
            {" to "}
            <Link to={`/c/${to}`} className="font-semibold text-link hover:underline">
              {item.fix_sent_to_title}
            </Link>
          </>
        ) : null}
        {`, ${state}`}
      </span>
    </div>
  );
}
