// A question's long reading starts folded (omnigent-ae, 2026-12-02). The first render is clipped
// at 8 lines so a long reading never paints in full; a layout effect then measures once per
// mount and either sets the real fold height or unfolds, before paint. The decision never
// repeats: a reading that grows later stays as it is, and the toggle wins from then on.

import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { type CSSProperties, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { scrollParent } from "@/hooks/useAeRevealTop";
import { AE_FOLD_MAX_LINES, aeReadingFold } from "@/lib/aeReadingFold";

type Phase = "pending" | "folded" | "open";

/** First block of the rendered markdown: step into single-child wrappers. */
function firstBlock(content: HTMLElement): HTMLElement {
  let el: Element = content;
  while (el.children.length === 1 && el.firstElementChild) el = el.firstElementChild;
  return (el.firstElementChild ?? el) as HTMLElement;
}

export function useAeReadingFold(enabled: boolean, box: RefObject<HTMLElement | null>) {
  const content = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>(enabled ? "pending" : "open");
  const [foldHeight, setFoldHeight] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const decided = useRef(false);
  const collapsing = useRef(false);

  useLayoutEffect(() => {
    const el = content.current;
    if (!enabled || !el || decided.current) return;
    decided.current = true;
    const lineHeight = Number.parseFloat(getComputedStyle(el).lineHeight);
    const view = box.current ? scrollParent(box.current) : null;
    const answer = aeReadingFold({
      fullHeight: el.scrollHeight,
      firstBlockHeight: firstBlock(el).getBoundingClientRect().height,
      lineHeight,
      viewHeight: view ? view.clientHeight : window.innerHeight,
    });
    if (answer === "open") {
      setPhase("open");
    } else {
      setFoldHeight(answer);
      setPhase("folded");
    }
  }, [enabled, box]);

  // After "Show less", bring the box top back if it scrolled above the visible chat.
  useLayoutEffect(() => {
    if (!collapsing.current || expanded) return;
    collapsing.current = false;
    const el = box.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const viewTop = (scrollParent(el) ?? document.documentElement).getBoundingClientRect().top;
    if (top < Math.max(viewTop, 0)) el.scrollIntoView({ block: "start" });
  }, [expanded, box]);

  const clipped = enabled && phase !== "open" && !expanded;
  const style: CSSProperties | undefined = clipped
    ? { maxHeight: phase === "folded" ? foldHeight : `${AE_FOLD_MAX_LINES}lh`, overflow: "hidden" }
    : undefined;
  return {
    content,
    folded: enabled && phase === "folded",
    expanded,
    contentClassName: clipped ? "ae-read-clipped" : undefined,
    contentStyle: style,
    onFocusCapture: clipped ? () => setExpanded(true) : undefined,
    toggle: () => {
      if (expanded) collapsing.current = true;
      setExpanded(!expanded);
    },
  };
}

export function AeReadingToggle({ expanded, onClick }: { expanded: boolean; onClick: () => void }) {
  const Icon = expanded ? ChevronUpIcon : ChevronDownIcon;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      data-testid="ask-user-question-reading-toggle"
      className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {expanded ? "Show less" : "Show the rest"}
      <Icon className="size-4" />
    </button>
  );
}
