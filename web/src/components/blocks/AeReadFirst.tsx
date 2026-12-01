// What to read before answering a question pop-up (omnigent-ae, 2026-11-30): the reading a
// question string carries above its `Question:` line, drawn as markdown over the choices. A
// long reading scrolls inside the box; a wide table or code line scrolls sideways in it.

import { FilePathAwareMessageResponse } from "./ChatMarkdown";

export function AeReadFirst({ reading }: { reading: string }) {
  return (
    <div
      role="region"
      aria-label="Read first"
      // Focusable so the keyboard can scroll a long reading.
      tabIndex={0}
      data-testid="ask-user-question-reading"
      className="mb-1 flex max-h-[min(50vh,26rem)] min-w-0 flex-col gap-2 overflow-auto rounded-lg border border-l-[3px] border-l-primary bg-muted/40 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="shrink-0 text-xs font-bold tracking-wider text-primary uppercase">
        Read first
      </span>
      <div className="min-w-0 text-ui text-foreground [overflow-wrap:anywhere]">
        <FilePathAwareMessageResponse>{reading}</FilePathAwareMessageResponse>
      </div>
    </div>
  );
}
