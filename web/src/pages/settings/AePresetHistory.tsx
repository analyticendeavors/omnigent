// The History section at the bottom of Settings > Roles > Preset insights
// (omnigent-ae, 2026-12-21, vote preset-history-r1: folded at the bottom, grouped by
// preset). Closed by default; one line per finished suggestion, with no buttons.

import { ChevronRightIcon } from "lucide-react";
import { useId, useState } from "react";
import type { AePresetHistoryGroup } from "@/lib/aePresetHistory";

export function AePresetHistory({ groups }: { groups: AePresetHistoryGroup[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const count = groups.reduce((n, g) => n + g.lines.length, 0);
  if (count === 0) return null;
  return (
    <div data-testid="ae-preset-history" className="border-t border-border">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm font-medium hover:bg-muted/40"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`}
        />
        History
        <span className="font-normal text-muted-foreground">
          {count} earlier {count === 1 ? "change" : "changes"}
        </span>
      </button>
      {open && (
        <div id={listId} className="border-t border-border pb-2">
          {groups.map((g) => (
            <div key={g.preset} className="border-t border-border/60 first:border-t-0">
              <div className="px-4 pt-2 pb-0.5 text-xs font-semibold">
                {g.preset}
                <span className="ml-1.5 font-normal text-muted-foreground">
                  {g.lines.length} {g.lines.length === 1 ? "change" : "changes"}
                </span>
              </div>
              <ul aria-label={`${g.preset} history`}>
                {g.lines.map((l) => (
                  <li
                    key={l.id}
                    data-testid={`ae-preset-history-${l.id}`}
                    className="flex items-baseline gap-3 py-1 pr-4 pl-7 text-xs"
                  >
                    <span className="w-12 shrink-0 text-muted-foreground">{l.day}</span>
                    <span className="min-w-0 flex-1 break-words">{l.text}</span>
                    <span
                      className={`shrink-0 rounded px-1.5 text-[11px] ${l.result === "Applied" ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"}`}
                    >
                      {l.result}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
