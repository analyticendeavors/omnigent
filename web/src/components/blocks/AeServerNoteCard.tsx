// A server note in the master chat as a card (omnigent-ae, 2026-11-30): one row per session
// family with its link. It has no buttons and asks for nothing. Which message may be drawn
// this way is decided in `@/lib/aeServerNote`; every other message is drawn as the markdown
// passed in. Every word from the data is a plain text node that wraps.

import { InfoIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useActiveConversationId } from "@/hooks/useActiveConversationId";
import { useAeMasterChatIdIfCached } from "@/lib/aeMasterCard";
import {
  AE_SERVER_NOTE_HINT,
  useAeServerNote,
  type AeFamilyNoteData,
  type AeServerNoteData,
  type AeServerNoteRow,
  type AeWatchNoteData,
} from "@/lib/aeServerNote";
import { withBasePath } from "@/lib/basePath";
import { AE_ADMIN_CENTER_PATH } from "@/lib/aePrDeploy";
import { LIVE_ITEM_PREFIX } from "@/lib/blocks";
import { cn } from "@/lib/utils";
import { isAeAwayNote } from "@/lib/aeAwayNote";
import { AeAwayNoteCard } from "./AeAwayNoteCard";
import { SessionRouteLink } from "./AeSessionLink";

const WRAP = "[overflow-wrap:anywhere]";
const WATCH_WORDS = {
  disk: "Disk or memory needs a look",
  unit: "A unit failed",
  host: "A host needs a look",
} as const;

function isWatchNote(note: AeServerNoteData): note is AeWatchNoteData {
  return note.topic !== "stopped" && note.topic !== "deploy";
}

function WatchRows({ note }: { note: AeWatchNoteData }) {
  return (
    <>
      <ul className="flex min-w-0 flex-col gap-1.5">
        {note.rows.map((row, index) => (
          <li
            // Two rows may read the same; the list never changes once posted.
            // eslint-disable-next-line react/no-array-index-key
            key={index}
            className="flex min-w-0 flex-col gap-0.5 rounded-md border bg-muted/30 px-2.5 py-2"
          >
            <span className="text-xs text-muted-foreground">{WATCH_WORDS[row.topic]}</span>
            <span className={cn(WRAP, "min-w-0 text-sm")}>{row.detail}</span>
          </li>
        ))}
      </ul>
      {note.more > 0 && (
        <p className="text-xs text-muted-foreground">{`And ${note.more} more need a look.`}</p>
      )}
      <SessionRouteLink
        route={AE_ADMIN_CENTER_PATH}
        href={withBasePath(AE_ADMIN_CENTER_PATH)}
        className="self-start text-sm"
      >
        Open the Admin Center
      </SessionRouteLink>
    </>
  );
}

function FamilyRows({ note }: { note: AeFamilyNoteData }) {
  return (
    <>
      <ul className="flex min-w-0 flex-col gap-1.5">
        {note.rows.map((row) => (
          <li
            key={row.id}
            className="flex min-w-0 flex-col gap-0.5 rounded-md border bg-muted/30 px-2.5 py-2"
          >
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
              <SessionRouteLink
                route={`/c/${row.id}`}
                href={withBasePath(`/c/${row.id}`)}
                className={cn(WRAP, "min-w-0")}
              >
                {row.title}
              </SessionRouteLink>
              <span className="rounded-full border px-2 text-xs text-muted-foreground">
                {row.chip}
              </span>
            </div>
            {rowLines(row, note.topic).map((line) => (
              <span key={line} className={cn(WRAP, "min-w-0 text-xs text-muted-foreground")}>
                {line}
              </span>
            ))}
          </li>
        ))}
      </ul>
      {note.more > 0 && (
        <p className="text-xs text-muted-foreground">
          {note.topic === "deploy"
            ? `And ${note.more} more.`
            : `And ${note.more} more are stopped.`}
        </p>
      )}
    </>
  );
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** The row's sentences, written here from its values. */
function rowLines(row: AeServerNoteRow, topic: AeFamilyNoteData["topic"]): string[] {
  const lines: string[] = [];
  if (row.orphan) lines.push(`Its lead is ${row.orphan}.`);
  if (topic === "deploy") {
    const helpers = row.helpers > 0 ? plural(row.helpers, "helper") : "";
    if (row.lead === "working") lines.push(helpers ? `Lead and ${helpers}.` : "Still working.");
    else if (helpers) lines.push(`${helpers}.`);
    return lines;
  }
  if (row.at) lines.push(`Stopped at ${row.at}.`);
  else lines.push(`The lead is ${row.lead}.`);
  if (row.helper) {
    lines.push(`Helper ${row.helper.title} ${row.helper.chip} at ${row.helper.at}.`);
    if (row.stopped > 1) lines.push(`More of its helpers stopped: ${row.stopped - 1}.`);
  }
  return lines;
}

export function AeServerNoteCard({ note }: { note: AeServerNoteData }) {
  return (
    <div
      role="group"
      aria-label="Server note"
      data-testid="ae-server-note"
      className="flex min-w-0 flex-col gap-2 overflow-hidden rounded-lg border bg-card px-4 py-3 text-card-foreground"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <InfoIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="font-semibold whitespace-nowrap">Server note</span>
        <span className="whitespace-nowrap text-muted-foreground">{note.at}</span>
      </div>
      {note.night && (
        <p className="text-sm text-muted-foreground">
          {isWatchNote(note) ? "Found since midnight." : "Stopped since midnight."}
        </p>
      )}
      {note.restartAt && (
        <p className={cn(WRAP, "text-sm text-muted-foreground")}>
          {`A deploy restarts the box at about ${note.restartAt}. ` +
            "They were told to finish their step and stop."}
        </p>
      )}
      {isWatchNote(note) ? <WatchRows note={note} /> : <FamilyRows note={note} />}
    </div>
  );
}

/** Mounted only for a hinted message while a master chat is known, so a router is there. */
function Listed({
  masterId,
  itemId,
  children,
}: {
  masterId: string;
  itemId: string;
  children: ReactNode;
}) {
  const open = useActiveConversationId();
  return open === masterId ? (
    <InMaster masterId={masterId} itemId={itemId}>
      {children}
    </InMaster>
  ) : (
    children
  );
}

function InMaster({
  masterId,
  itemId,
  children,
}: {
  masterId: string;
  itemId: string;
  children: ReactNode;
}) {
  const note = useAeServerNote(masterId, itemId);
  if (!note) return children;
  return isAeAwayNote(note) ? <AeAwayNoteCard note={note} /> : <AeServerNoteCard note={note} />;
}

/** `children` is the message as markdown, drawn unless this message is a listed server note. */
export function AeServerNoteText({
  itemId,
  text,
  children,
}: {
  itemId: string | null;
  text: string;
  children: ReactNode;
}) {
  const masterId = useAeMasterChatIdIfCached();
  if (!masterId || !itemId || itemId.startsWith(LIVE_ITEM_PREFIX)) return children;
  if (!text.startsWith(AE_SERVER_NOTE_HINT)) return children;
  return (
    <Listed masterId={masterId} itemId={itemId}>
      {children}
    </Listed>
  );
}
