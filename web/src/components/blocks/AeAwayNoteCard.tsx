// Draws the server's "While you were away" card (see lib/aeAwayNote.ts).

import { InfoIcon } from "lucide-react";
import { AE_AWAY_UNCHECKED_HEAD, type AeAwayNoteData, aeAwayNoteTitle } from "@/lib/aeAwayNote";

export function AeAwayNoteCard({ note }: { note: AeAwayNoteData }) {
  const title = aeAwayNoteTitle(note);
  return (
    <div
      role="group"
      aria-label={title}
      data-testid="ae-away-note"
      className="flex min-w-0 flex-col gap-2 overflow-hidden rounded-lg border bg-card px-4 py-3 text-card-foreground"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <InfoIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="font-semibold">{title}</span>
        <span className="whitespace-nowrap text-muted-foreground">{note.at}</span>
      </div>
      <ul className="flex min-w-0 flex-col gap-1 text-sm">
        {note.rows.map((row, i) => (
          <li
            // oxlint-disable-next-line react/no-array-index-key -- the server's rows are a fixed list and two may match
            key={i}
            className="[overflow-wrap:anywhere]"
            data-unchecked-head={row.action === AE_AWAY_UNCHECKED_HEAD || undefined}
          >
            {row.action === AE_AWAY_UNCHECKED_HEAD ? (
              <span className="font-medium text-destructive">
                Merged, but the merged head was not the one checked
              </span>
            ) : (
              <span className="font-medium">{row.action}</span>
            )}
            {row.target && <span className="font-mono text-xs">{` ${row.target}`}</span>}
            {row.result && <span className="text-muted-foreground">{` (${row.result})`}</span>}
          </li>
        ))}
      </ul>
      {note.more > 0 && (
        <p className="text-sm text-muted-foreground">{`And ${note.more} earlier, in the action log.`}</p>
      )}
    </div>
  );
}
