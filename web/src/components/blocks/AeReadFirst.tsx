// What to read before answering a question pop-up (omnigent-ae, 2026-11-30): the reading a
// question string carries above its `Question:` line, drawn as markdown over the choices. A
// long reading scrolls inside the box; a wide table or code line scrolls sideways in it.
// 2026-12-01: choice and plan cards use the same box (`plain`, `tall`, `label`, `children`).

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { FilePathAwareMessageResponse } from "./ChatMarkdown";

export function AeReadFirst({
  reading,
  plain = false,
  tall = false,
  label = "Read first",
  children,
}: {
  reading: string;
  /** Draw the text as it is: no markdown, no links, no images. */
  plain?: boolean;
  /** A taller cap, for a plan. */
  tall?: boolean;
  /** Replaces the "Read first" heading. */
  label?: string;
  /** Drawn in place of the text, for content with its own renderer. */
  children?: ReactNode;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      // Focusable so the keyboard can scroll a long reading.
      tabIndex={0}
      data-testid="ask-user-question-reading"
      className={cn(
        "mb-1 flex min-w-0 flex-col gap-2 overflow-auto rounded-lg border border-l-[3px] border-l-primary bg-muted/40 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        tall ? "max-h-[min(65vh,40rem)]" : "max-h-[min(50vh,26rem)]",
      )}
    >
      <span className="shrink-0 text-xs font-bold tracking-wider text-primary uppercase">
        {label}
      </span>
      <div className="min-w-0 text-ui text-foreground [overflow-wrap:anywhere]">
        {children ??
          (plain ? (
            <div className="break-words whitespace-pre-wrap">{reading}</div>
          ) : (
            <FilePathAwareMessageResponse>{reading}</FilePathAwareMessageResponse>
          ))}
      </div>
    </div>
  );
}
