// A refused Merge (omnigent-ae, 2026-12-21). The refusal carries the fresh card, and storing it
// can take the confirm that would show the reason off the screen: the dock lists the pull request
// as ready no more. The owner can also close the confirm before the answer comes. So the reason
// is said in a toast then, with what to do next.

import { showToast } from "@/components/ui/toast";
import { type AePrCard, AePrError, aeReadyToMerge } from "@/lib/aePrs";

const LOOK_AGAIN = "Look at the pull request, then press Merge again.";

/** What to do about the reason the fresh card gives, in the order the server's gate checks. */
function nextStep(card: AePrCard): string {
  if (card.state === "closed") return "Reopen it on GitHub, then press Merge again.";
  if (card.ci.state === "failing") return "Fix them, then press Merge again.";
  if (card.ci.state === "pending") return "Press Merge again when they finish.";
  if (card.review.state === "changes_requested")
    return "Answer the review, then press Merge again.";
  switch (card.mergeable.state) {
    case "draft":
      return "Mark it ready, then press Merge again.";
    case "conflicted":
      return "Resolve the conflicts, then press Merge again.";
    case "behind":
      return "Update the branch, then press Merge again.";
    case "checking":
      return "Press Merge again in a minute.";
    case "clean":
    case "unstable":
      return LOOK_AGAIN;
    default:
      return "Open the pull request to see what blocks it, then press Merge again.";
  }
}

/**
 * "#42 was not merged. CI is still running: 8 of 12 checks passed, 4 to go. Press Merge ..."
 * `fresh` is the card the refusal carries, or null when it carries none.
 */
export function aeMergeRefusalText(error: Error, number: number, fresh: AePrCard | null): string {
  if (fresh?.state === "merged") return `#${number} is already merged, so this press did nothing.`;
  const reason = error.message.trim();
  const sentence = /[.!?]$/.test(reason) ? reason : `${reason}.`;
  // A lost answer or a server failure does not say whether GitHub merged it.
  if (!(error instanceof AePrError) || (error.status >= 500 && !fresh))
    return `Your Merge of #${number} got no clear answer: ${sentence} Check the pull request, then press Merge again if it is still open.`;
  const said = `#${number} was not merged. ${sentence}`;
  // A moved head's own sentence already says to look again, then merge.
  if (error.code === "merge_head_moved") return said;
  return `${said} ${fresh ? nextStep(fresh) : LOOK_AGAIN}`;
}

/**
 * Says a refused merge in a toast that stays until it is closed, unless the confirm is on screen
 * (`shown`) and stays there: then it says the reason itself. `confirmStays` is the caller's rule
 * for drawing the confirm on the fresh card.
 */
export function aeShowMergeRefused(
  error: Error,
  shown: boolean,
  number: number,
  confirmStays: (card: AePrCard) => boolean = aeReadyToMerge,
): void {
  const fresh = error instanceof AePrError ? error.card : null;
  if (shown && (!fresh || confirmStays(fresh))) return;
  showToast(aeMergeRefusalText(error, number, fresh), { duration: 0 });
}
