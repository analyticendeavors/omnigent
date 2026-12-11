import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { GitPullRequestIcon } from "lucide-react";
import { AE_BTN, AE_BTN_MAIN } from "@/lib/aeButtonLook";
import { aeLookRef, aeLookShortSha, approveAeLook, type AeLookBinding } from "@/lib/aeLookApprove";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { cn } from "@/lib/utils";

/**
 * A look card's Approve beside the pull request it approves, as the server read it from GitHub:
 * owner/repo#number, title and short head SHA. Approving records the look for that head only.
 * A card already answered (here or queued) keeps the pull request row but no live Approve.
 */
export function AeLookApprove({
  cardId,
  binding,
  answered = false,
}: {
  cardId: string;
  binding: AeLookBinding;
  answered?: boolean;
}) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const approve = () => {
    if (busy || done || answered) return;
    setBusy(true);
    setFailure(null);
    approveAeLook(cardId)
      .then(
        () => {
          setDone(true);
          void client.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
        },
        (error: unknown) => setFailure(error instanceof Error ? error.message : String(error)),
      )
      .finally(() => setBusy(false));
  };
  const url = `https://github.com/${binding.repo}/pull/${binding.number}`;
  return (
    <div className="mt-1.5 mb-2" data-testid="ae-q-look">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <button
          type="button"
          disabled={busy || done || answered}
          className={cn(AE_BTN, AE_BTN_MAIN)}
          onClick={approve}
          aria-label={`Approve the look of ${aeLookRef(binding)} at ${aeLookShortSha(binding)}`}
          data-testid="ae-q-look-approve"
        >
          {done ? "Approved" : answered ? "Answered" : "Approve"}
        </button>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="flex min-w-0 flex-1 basis-56 items-center gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground"
          title={binding.title ?? undefined}
          data-testid="ae-q-look-pr"
        >
          <GitPullRequestIcon className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 truncate font-semibold text-foreground">
            {aeLookRef(binding)}
          </span>
          {binding.title && <span className="min-w-0 truncate">{binding.title}</span>}
          <code className="shrink-0 rounded bg-muted px-1 font-mono text-[11.5px]">
            {aeLookShortSha(binding)}
          </code>
        </a>
      </div>
      {failure && (
        <p
          role="alert"
          className="mt-1 text-[12.5px] text-red-600 dark:text-red-400"
          data-testid="ae-q-look-error"
        >
          {failure}
        </p>
      )}
    </div>
  );
}
