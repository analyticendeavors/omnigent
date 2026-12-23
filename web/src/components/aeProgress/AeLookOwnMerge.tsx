import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GitMergeIcon } from "lucide-react";
import { ConfirmMerge } from "@/components/AePrCards";
import { AE_BTN, AE_BTN_MAIN } from "@/lib/aeButtonLook";
import {
  AE_LOOK_OWN_MERGE_MOVED,
  aeLookRef,
  aeLookSameHead,
  aeLookShortSha,
  type AeLookBinding,
} from "@/lib/aeLookApprove";
import { aeShowMergeRefused } from "@/lib/aeProgressMergeRefusal";
import { AE_PR_POLL_MS, fetchAePrCard } from "@/lib/aePrs";
import { aeDropSettled } from "@/lib/aeServerQueue";
import type { AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { cn } from "@/lib/utils";

/**
 * The owner's own Merge on a look card (2026-12-16), for a pull request the merge gate never lets
 * a chat merge, or one whose merge stopped. The pull request card's own button and confirm: it
 * merges at once, as that card does, and only while GitHub's head is the commit this card shows.
 * The merge settles the card on the server; here it leaves the list at once.
 */
export function AeLookOwnMerge({
  cardId,
  binding,
  sessionId,
}: {
  cardId: string;
  binding: AeLookBinding;
  sessionId: string | null;
}) {
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [merged, setMerged] = useState(false);
  const query = useQuery({
    queryKey: ["ae-pr", binding.repo, binding.number],
    queryFn: () => fetchAePrCard(binding.repo, binding.number),
    refetchInterval: AE_PR_POLL_MS,
    // The card comes up when the server sees Merge can be pressed; an older read would show it off.
    refetchOnMount: "always",
    retry: false,
  });
  const card = query.data;
  const moved = card !== undefined && !aeLookSameHead(binding, card.head_sha ?? null);
  const why =
    card === undefined
      ? query.isError
        ? query.error.message
        : "Reading the pull request..."
      : card.state !== "open"
        ? card.state === "merged"
          ? "Already merged."
          : "This pull request is closed."
        : moved
          ? AE_LOOK_OWN_MERGE_MOVED
          : card.merge.allowed
            ? null
            : (card.merge.reason ?? "GitHub does not allow the merge yet.");
  if (merged)
    return (
      <p role="status" className="m-0 text-[13px] font-semibold" data-testid="ae-q-look-merged">
        Merged.
      </p>
    );
  if (confirming && card && why === null)
    return (
      <div
        className="@container/aepr basis-full [&>[role=group]]:border-t-0 [&>[role=group]]:pt-0"
        data-testid="ae-q-look-confirm"
      >
        <ConfirmMerge
          card={card}
          updateWaiting={false}
          sessionId={sessionId ?? undefined}
          onCancel={() => setConfirming(false)}
          onRefused={(error, shown) =>
            aeShowMergeRefused(
              error,
              shown,
              binding.number,
              (fresh) =>
                fresh.state === "open" &&
                fresh.merge.allowed &&
                aeLookSameHead(binding, fresh.head_sha ?? null),
            )
          }
          onMerged={() => {
            setMerged(true);
            client.setQueryData<AeWaitingList>(
              AE_WAITING_QUERY_KEY,
              (list) => list && aeDropSettled(list, cardId),
            );
            void client.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
          }}
        />
      </div>
    );
  return (
    <>
      <button
        type="button"
        disabled={why !== null}
        className={cn(AE_BTN, AE_BTN_MAIN, "inline-flex items-center gap-1.5")}
        onClick={() => setConfirming(true)}
        aria-label={`Merge ${aeLookRef(binding)} at commit ${aeLookShortSha(binding)}`}
        data-testid="ae-q-look-own-merge"
      >
        <GitMergeIcon className="size-3.5 shrink-0" aria-hidden />
        Merge
      </button>
      {why && (
        <span
          className="text-[12.5px] text-muted-foreground"
          role={query.isError ? "alert" : undefined}
          data-testid="ae-q-look-own-why"
        >
          {why}
        </span>
      )}
    </>
  );
}
