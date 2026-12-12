import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { fetchPullRequestInfo } from "@/hooks/usePullRequests";
import {
  AE_MERGE_FOR_ME_TAKE_BACK,
  AE_MERGE_FOR_ME_YESES_TITLE,
  type AeChatYes,
  aeMergeYesLine,
  aeNoteYes,
  fetchAeChatYeses,
  takeBackAeMergeYes,
} from "@/lib/aeMergeForMe";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";

const yesesKey = (sessionId: string) => ["ae", "chat-yeses", sessionId] as const;

/**
 * The Git mode menu's Merge for me yeses on this chat's pull requests, each with Take it back.
 * Read from the store each time the menu opens (it mounts only then), so a yes stays reachable
 * after the agent completes or removes the merge-wait step that showed it.
 */
export function AeChatYeses({ sessionId }: { sessionId: string }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const yeses = useQuery({
    queryKey: yesesKey(sessionId),
    queryFn: async () => {
      // The chat's tracked list, shared with the pull request panel's query.
      const info = await client.fetchQuery({
        queryKey: ["github-info", sessionId],
        queryFn: () => fetchPullRequestInfo(sessionId),
        staleTime: 30_000,
      });
      return fetchAeChatYeses((info.prs ?? []).map((pr) => pr.url));
    },
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  const list = yeses.data ?? [];
  if (list.length === 0 && !failure) return null;

  const takeBack = (yes: AeChatYes) => {
    if (busy) return;
    setBusy(yes.url);
    setFailure(null);
    takeBackAeMergeYes(yes)
      .then(
        () => aeNoteYes(yes.url, null),
        (error: unknown) => setFailure(error instanceof Error ? error.message : String(error)),
      )
      .finally(() => {
        setBusy(null);
        void client.invalidateQueries({ queryKey: yesesKey(sessionId) });
        void client.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
      });
  };

  return (
    <div
      className="mx-0.5 mt-1.5 border-t border-border pt-1.5"
      data-testid="composer-git-mode-yeses"
    >
      <div className="px-2 py-1 text-xs text-muted-foreground">{AE_MERGE_FOR_ME_YESES_TITLE}</div>
      {list.map((yes) => {
        const line = aeMergeYesLine(`${yes.repo}#${yes.number}`, yes.head);
        return (
          <DropdownMenuItem
            key={yes.url}
            disabled={busy !== null}
            onSelect={(event) => {
              event.preventDefault();
              takeBack(yes);
            }}
            aria-label={`${AE_MERGE_FOR_ME_TAKE_BACK}: ${line}`}
            className="items-center gap-2 py-1.5 whitespace-normal"
            data-testid="composer-git-mode-yes"
          >
            <span className="min-w-0 flex-1 text-xs leading-snug">{line}</span>
            <span className="shrink-0 text-xs font-semibold">{AE_MERGE_FOR_ME_TAKE_BACK}</span>
          </DropdownMenuItem>
        );
      })}
      {failure && (
        <p
          className="px-2 py-1.5 text-xs leading-snug text-destructive"
          role="alert"
          data-testid="composer-git-mode-yes-error"
        >
          {failure}
        </p>
      )}
    </div>
  );
}
