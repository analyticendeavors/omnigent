// The details of one choice, drawn as markdown inside its tile (omnigent-ae, 2026-12-02). It is
// the question reading's table look (AeReadFirst.css) with no toolbar, and it is its own `askq`
// container, so a table lays out by the tile's width rather than the card's.

import "./AeReadFirst.css";
import { useLayoutEffect, useRef } from "react";
import { aeLabelReadingTables } from "@/lib/aeReadingLayout";
import { FilePathAwareMessageResponse } from "./ChatMarkdown";

const NO_TABLE_TOOLBAR = { table: false } as const;

export function AeOptionDetails({ id, details }: { id: string; details: string }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    aeLabelReadingTables(el);
    const observer = new MutationObserver(() => aeLabelReadingTables(el));
    observer.observe(el, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [details]);
  return (
    <div
      ref={box}
      id={id}
      data-testid="ask-user-question-option-details"
      className="@container/askq ae-read-first w-full min-w-0 cursor-auto border-t px-3 py-2.5 text-sm text-foreground [overflow-wrap:anywhere]"
    >
      <FilePathAwareMessageResponse controls={NO_TABLE_TOOLBAR}>
        {details}
      </FilePathAwareMessageResponse>
    </div>
  );
}
