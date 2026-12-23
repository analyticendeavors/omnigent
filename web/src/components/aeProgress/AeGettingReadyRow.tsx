// The timeline's quiet line for a merge that is not ready (omnigent-ae, 2026-12-22): its checks
// have not all passed, or it is a draft, so it is on no one. The owner may still press early. A look
// card with nothing to press yet is the same line (2026-12-23), its pictures one click away.

import { useId, useState } from "react";
import {
  AE_MERGE_FOR_ME_MOVED,
  AE_MERGE_FOR_ME_TAKE_BACK,
  AE_MERGE_STILL_DRAFT,
  AE_MERGE_WHEN_GREEN_LABEL,
  type AeMergePr,
  aeGettingReadyText,
  aeLookEarlyLabel,
  aeMayHaveYes,
  aeMergeForMeAria,
  aeMergeForMeBlocked,
  aeMergeRef,
} from "@/lib/aeMergeForMe";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { useNavigate } from "@/lib/routing";
import { aeEarlyReplies, QuestionCard } from "./AeQuestionCards";
import { AeKeptEndedNote, AeMergeYesFailure, useAeMergePress } from "./AeMergeForMe";

const LINK =
  "shrink-0 cursor-pointer rounded font-semibold whitespace-nowrap text-link hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default disabled:opacity-60 max-md:min-h-11";

/**
 * "site#3325 is getting ready", its checks and review, and Merge when green: the same press as
 * Merge for me, after which the row reads "merges on its own" with Take it back. A look card's
 * line (`look`) has no such press, which would not count; its link opens the card in place.
 */
export function AeGettingReadyRow({
  pr,
  sessionId,
  look = null,
}: {
  pr: AeMergePr;
  sessionId: string | null;
  /** The look card that is not ready, when this line stands for one. */
  look?: AeWaitingItem | null;
}) {
  const { busy, failure, state, local, cooling, press, takeBack } = useAeMergePress(pr, sessionId);
  const [shown, setShown] = useState(false);
  const cardId = useId();
  const text = aeGettingReadyText(pr);
  const off =
    busy || cooling || state === "armed" || !sessionId || aeMergeForMeBlocked(pr) !== null;
  return (
    <li className="border-t border-border/60 py-[9px]" data-testid="ae-getting-ready-row">
      <div className="flex items-center gap-2.5">
        <div className="min-w-0 flex-1">
          <p className="m-0 wrap-anywhere">
            <span
              aria-hidden
              className="mr-1.5 inline-block size-[9px] rounded-full bg-muted-foreground/80"
            />
            <a
              href={pr.url}
              target="_blank"
              rel="noreferrer"
              title={aeMergeRef(pr)}
              className="font-semibold text-foreground hover:underline dark:text-[#f1f1f3]"
            >
              {text.name}
            </a>
            {" is getting ready"}
          </p>
          <p className="m-0 text-xs text-muted-foreground">{text.detail}</p>
        </div>
        <div className="flex shrink-0 items-center gap-x-2.5 max-md:flex-col max-md:items-end">
          {state !== "moved" && aeMayHaveYes(pr, local) && (
            <button
              type="button"
              className={LINK}
              disabled={busy}
              aria-label={`${AE_MERGE_FOR_ME_TAKE_BACK}: your yes to merge ${aeMergeRef(pr)}`}
              onClick={takeBack}
              data-testid="ae-getting-ready-take-back"
            >
              {AE_MERGE_FOR_ME_TAKE_BACK}
            </button>
          )}
          {pr.draft === true ? (
            <span className="shrink-0 whitespace-nowrap text-muted-foreground">
              {AE_MERGE_STILL_DRAFT}
            </span>
          ) : look ? null : (
            <button
              type="button"
              className={LINK}
              disabled={off}
              aria-label={aeMergeForMeAria(pr, AE_MERGE_WHEN_GREEN_LABEL)}
              onClick={press}
              data-testid="ae-merge-when-green"
            >
              {AE_MERGE_WHEN_GREEN_LABEL}
            </button>
          )}
          {look && (
            <button
              type="button"
              className={LINK}
              aria-expanded={shown}
              aria-controls={shown ? cardId : undefined}
              onClick={() => setShown((was) => !was)}
              data-testid="ae-getting-ready-see"
            >
              {aeLookEarlyLabel(shown, look.pictures.length > 0)}
            </button>
          )}
        </div>
      </div>
      {state === "moved" && (
        <p className="m-0 text-[12.5px] font-semibold text-amber-700 dark:text-[#e8a23a]">
          {AE_MERGE_FOR_ME_MOVED}
        </p>
      )}
      {state === "idle" && <AeKeptEndedNote why={pr.keptEnded} />}
      <AeMergeYesFailure failure={failure} />
      {look && shown && (
        <div id={cardId} className="mt-1.5">
          <EarlyLook item={look} onDone={() => setShown(false)} />
        </div>
      )}
    </li>
  );
}

/** The look card before it can be pressed: grey, since it is not one of the owner's waits yet. */
function EarlyLook({ item, onDone }: { item: AeWaitingItem; onDone: () => void }) {
  const navigate = useNavigate();
  const [reply, setReply] = useState(() => aeEarlyReplies.get(item.id)?.text ?? "");
  const keep = (change: Partial<{ text: string; files: File[] }>) => {
    const next = { ...(aeEarlyReplies.get(item.id) ?? { text: "", files: [] }), ...change };
    if (next.text || next.files.length > 0) aeEarlyReplies.set(item.id, next);
    else aeEarlyReplies.delete(item.id);
  };
  return (
    <QuestionCard
      item={item}
      neutral
      reply={reply}
      onReply={(text) => {
        setReply(text);
        keep({ text });
      }}
      attached={aeEarlyReplies.get(item.id)?.files}
      onAttached={(files) => keep({ files })}
      onDismiss={onDone}
      onAnswered={onDone}
      onJump={() => navigate(item.url)}
    />
  );
}
