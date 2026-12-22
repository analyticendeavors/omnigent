// A refused Merge (omnigent-ae, 2026-12-21). The refusal carries the fresh card, and storing it
// can take the confirm that would show the reason off the screen: the dock lists the pull request
// as ready no more. So the reason is said in a toast, with what to do next.

import { showToast } from "@/components/ui/toast";
import { type AePrCard, type AePrError, aeReadyToMerge } from "@/lib/aePrs";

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
      return "Look at the pull request, then press Merge again.";
    default:
      return "Open the pull request to see what blocks it, then press Merge again.";
  }
}

/** "#42 was not merged. CI is still running: 8 of 12 checks passed, 4 to go. Press Merge ..." */
export function aeMergeRefusalText(
  { message, code }: Pick<AePrError, "message" | "code">,
  card: AePrCard,
): string {
  if (card.state === "merged")
    return `#${card.number} is already merged, so this press did nothing.`;
  const reason = message.trim();
  const sentence = /[.!?]$/.test(reason) ? reason : `${reason}.`;
  const said = `#${card.number} was not merged. ${sentence}`;
  // A moved head's own sentence already says to look again, then merge.
  return code === "merge_head_moved" ? said : `${said} ${nextStep(card)}`;
}

/**
 * Says a refused merge in a toast that stays until it is closed, when the fresh card takes the
 * confirm away. `confirmStays` is the caller's rule for drawing it; a confirm that stays shows
 * the reason itself.
 */
export function aeShowMergeRefused(
  error: AePrError,
  confirmStays: (card: AePrCard) => boolean = aeReadyToMerge,
): void {
  if (error.card && !confirmStays(error.card))
    showToast(aeMergeRefusalText(error, error.card), { duration: 0 });
}
