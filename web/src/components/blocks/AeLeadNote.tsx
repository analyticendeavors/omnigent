import {
  BellIcon,
  BotIcon,
  ChevronRightIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  Loader2Icon,
} from "lucide-react";
import { useId, useState } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import type { AeLeadNoteItem } from "@/lib/aeLeadNote";
import { Link, useLocation } from "@/lib/routing";
import { sessionNavigationSearch } from "@/lib/sessionNavigation";
import { cn } from "@/lib/utils";

const ROW_CLASS = "my-1 flex flex-col items-center gap-1 text-muted-foreground text-sm";
const LINE_CLASS = "flex max-w-full items-center gap-1.5 px-1.5 py-0.5 text-left";

type ReportItem = Extract<AeLeadNoteItem, { kind: "report" }>;

function ChildChatLink({ childId, role }: { childId: string; role: string }) {
  const { search } = useLocation();
  const params = new URLSearchParams(sessionNavigationSearch(search)).toString();
  const to = { pathname: `/c/${encodeURIComponent(childId)}`, search: params ? `?${params}` : "" };
  return (
    <Link
      to={to}
      className="mt-1 inline-flex items-center gap-1 rounded-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      Open {role} chat
      <ChevronRightIcon className="size-3.5" />
    </Link>
  );
}

function ReportRow({ item }: { item: ReportItem }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div className={ROW_CLASS} data-testid="ae-lead-note-row" data-kind="report">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn(LINE_CLASS, "rounded hover:text-foreground")}
        aria-expanded={open}
        aria-controls={bodyId}
      >
        <BotIcon className="size-3.5 shrink-0" />
        <span className="min-w-0 break-words">
          <strong className="font-semibold">
            {item.role} {item.shells > 0 ? "paused:" : "finished:"}
          </strong>{" "}
          {item.title}
          {item.shells > 0 && (
            <>
              {" · "}
              <Loader2Icon className="inline size-3.5 animate-spin align-[-2px]" /> {item.shells}{" "}
              background {item.shells === 1 ? "job" : "jobs"} running
            </>
          )}
        </span>
        <ChevronRightIcon
          className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
        />
      </button>
      {open && (
        <div
          id={bodyId}
          className="mt-0.5 max-h-64 w-full max-w-full overflow-auto rounded-md bg-muted px-3 py-2 text-left text-sm text-muted-foreground"
          data-testid="ae-lead-note-body"
        >
          {item.body && <MessageResponse mode="static">{item.body}</MessageResponse>}
          {item.trimmed && <p className="mt-1 italic">Report trimmed; the rest is in its chat.</p>}
          <ChildChatLink childId={item.childId} role={item.role} />
        </div>
      )}
    </div>
  );
}

function PlainRow({ item }: { item: Exclude<AeLeadNoteItem, ReportItem> }) {
  let icon = <BellIcon className="size-3.5 shrink-0" />;
  let lead = "Check-in";
  let rest = "timer fired";
  if (item.kind === "notice") {
    icon = <BotIcon className="size-3.5 shrink-0" />;
    lead = `${item.role} reports paused`;
    rest = "for an hour";
  } else if (item.kind === "merge") {
    const Icon = item.merged ? GitMergeIcon : GitPullRequestClosedIcon;
    icon = <Icon className="size-3.5 shrink-0" />;
    lead = `PR #${item.number} ${item.merged ? "merged" : "closed"}:`;
    rest = item.title;
  }
  return (
    <div className={ROW_CLASS} data-testid="ae-lead-note-row" data-kind={item.kind}>
      <div className={LINE_CLASS}>
        {icon}
        <span className="min-w-0 break-words">
          <strong className="font-semibold">{lead}</strong> {rest}
        </span>
      </div>
    </div>
  );
}

function itemKey(item: AeLeadNoteItem): string {
  if (item.kind === "report" || item.kind === "notice") return `${item.kind}:${item.childId}`;
  if (item.kind === "merge") return `merge:${item.number}`;
  return item.kind;
}

/** One muted, centered row per server note item; child reports open on click. */
export function AeLeadNoteView({ items }: { items: AeLeadNoteItem[] }) {
  const seen = new Map<string, number>();
  return (
    <div data-testid="ae-lead-note">
      {items.map((item) => {
        const base = itemKey(item);
        const count = seen.get(base) ?? 0;
        seen.set(base, count + 1);
        const key = `${base}#${count}`;
        return item.kind === "report" ? (
          <ReportRow key={key} item={item} />
        ) : (
          <PlainRow key={key} item={item} />
        );
      })}
    </div>
  );
}
