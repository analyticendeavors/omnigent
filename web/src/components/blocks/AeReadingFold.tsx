// A question's long reading starts folded (omnigent-ae, 2026-12-02). The first render is clipped
// at 8 lines so a long reading never paints in full; a layout effect then measures once per
// mount and either sets the real fold height or unfolds, before paint. The decision never
// repeats: a reading that grows later stays as it is, and the toggle wins from then on.

import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { type CSSProperties, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { releaseConversationScrollLock } from "@/components/ai-elements/conversation";
import { scrollParent } from "@/hooks/useAeRevealTop";
import { AE_FOLD_MAX_LINES, aeReadingFold } from "@/lib/aeReadingFold";

type Phase = "pending" | "folded" | "open";

const BLOCK = "p, ul, ol, table, pre, blockquote, h1, h2, h3, h4, h5, h6, hr, [data-streamdown]";
/** How long scroll anchoring stays off after an open, as the reveal hold does. */
const ANCHOR_HOLD_MS = 400;

/**
 * The reading's first block: step through the renderer's own plain wrapper divs, stop at the first
 * block (a paragraph, list, table or its wrapper, code, quote, heading) and never step into it.
 */
export function firstBlock(content: HTMLElement): HTMLElement {
  let el: HTMLElement = content;
  for (;;) {
    const first = el.firstElementChild;
    if (!first) return el;
    if (first.matches(BLOCK) || first.tagName !== "DIV") return first as HTMLElement;
    el = first as HTMLElement;
  }
}

export function useAeReadingFold(enabled: boolean, box: RefObject<HTMLElement | null>) {
  const content = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>(enabled ? "pending" : "open");
  const [foldHeight, setFoldHeight] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const decided = useRef(false);
  const collapsing = useRef(false);
  /** The box top on screen just before an open, so the text keeps its place. */
  const anchorTop = useRef<number | null>(null);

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

  // After an open: the chat pins to the bottom while content grows, so put the scroll back until
  // the box top is where it was (the reader keeps their place; the lock is released as the reveal hold does).
  useLayoutEffect(() => {
    const el = box.current;
    const was = anchorTop.current;
    if (!expanded || was === null || !el) return;
    anchorTop.current = null;
    const scroller = scrollParent(el);
    if (!scroller) return;
    const delta = el.getBoundingClientRect().top - was;
    if (delta) scroller.scrollTop += delta;
    releaseConversationScrollLock();
    window.setTimeout(() => {
      scroller.style.overflowAnchor = "";
    }, ANCHOR_HOLD_MS);
  }, [expanded, box]);

  const open = () => {
    const el = box.current;
    const scroller = el ? scrollParent(el) : null;
    if (el && scroller) {
      anchorTop.current = el.getBoundingClientRect().top;
      releaseConversationScrollLock();
      scroller.style.overflowAnchor = "none";
    }
    setExpanded(true);
  };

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
    onFocusCapture: clipped ? open : undefined,
    toggle: () => {
      if (!expanded) return open();
      collapsing.current = true;
      setExpanded(false);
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
