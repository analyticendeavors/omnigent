// The timeline's box for presses held while GitHub's hourly limit is spent (omnigent-ae,
// 2026-12-22): the owner has acted, so it is on no one, and it can still be taken back.

import { AE_BTN, AE_BTN_OTHER } from "@/lib/aeButtonLook";
import {
  AE_MERGE_FOR_ME_TAKE_BACK,
  type AeKeptPress,
  aeKeptText,
  aeMergeFacts,
  aeMergeRef,
} from "@/lib/aeMergeForMe";
import { aeClock } from "@/lib/aeProgress";
import type { AeMergingRow } from "@/lib/aeWaitingInbox";
import { cn } from "@/lib/utils";
import { AeMergeFacts, AeMergeYesFailure, useAeMergeYesCall } from "./AeMergeForMe";

function KeptPress({
  item,
  pr,
  kept,
  sessionId,
  nowMs,
}: AeMergingRow & { kept: AeKeptPress; sessionId: string | null; nowMs: number }) {
  const { busy, failure, takeBack } = useAeMergeYesCall(pr, sessionId);
  const clock = (at: number) => aeClock(at, undefined, nowMs);
  const text = aeKeptText(kept, clock, nowMs, aeMergeFacts(pr).checksTone !== "wait");
  return (
    <li className="mt-2" data-testid="ae-kept-press">
      <p className="m-0 font-semibold wrap-anywhere text-foreground dark:text-[#f1f1f3]">
        {item.text}
      </p>
      <AeMergeFacts pr={pr} />
      <div
        role="status"
        className="mt-2 rounded-lg border border-emerald-600/50 bg-emerald-500/10 px-3 py-2 text-[13px] leading-[1.45] text-foreground dark:border-emerald-500/40 dark:bg-emerald-500/[0.08] dark:text-[#f1f1f3]"
      >
        <p className="m-0 font-semibold">{text.title}</p>
        <p className="m-0 text-muted-foreground">{text.body}</p>
      </div>
      <button
        type="button"
        className={cn(AE_BTN, AE_BTN_OTHER, "mt-2 max-md:min-h-11")}
        disabled={busy}
        aria-label={`${AE_MERGE_FOR_ME_TAKE_BACK}: your kept press to merge ${aeMergeRef(pr)}`}
        onClick={() => takeBack()}
        data-testid="ae-kept-take-back"
      >
        {AE_MERGE_FOR_ME_TAKE_BACK}
      </button>
      <AeMergeYesFailure failure={failure} />
    </li>
  );
}

/** "Merging on its own", one entry per held press; nothing when none is held. */
export function AeKeptPresses({
  merges,
  sessionId,
  nowMs,
}: {
  merges: readonly AeMergingRow[];
  sessionId: string | null;
  nowMs: number;
}) {
  const rows = merges.flatMap(({ item, pr }) =>
    pr.kept && !pr.yes ? [{ item, pr, kept: pr.kept }] : [],
  );
  if (rows.length === 0) return null;
  return (
    <section
      aria-label="Merging on its own"
      className="my-2 rounded-xl border border-border px-3 py-2.5"
      data-testid="ae-kept-presses"
    >
      <p className="m-0 text-xs tracking-wide text-muted-foreground uppercase">
        Merging on its own · {rows.length}
      </p>
      <ul className="m-0 list-none p-0">
        {rows.map((row) => (
          <KeptPress key={row.item.id} {...row} sessionId={sessionId} nowMs={nowMs} />
        ))}
      </ul>
    </section>
  );
}
