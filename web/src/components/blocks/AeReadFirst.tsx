// What to read before answering a question pop-up (omnigent-ae, 2026-11-30): the reading a
// question string carries above its `Question:` line, drawn as markdown over the choices. A
// long reading scrolls inside the box; a wide table or code line scrolls sideways in it.
// 2026-12-01: choice and plan cards use the same box (`plain`, `tall`, `label`, `children`).
// 2026-12-01: a question's reading (`question`) flows at full height, since on a phone the
// capped box scrolled inside the scrolling chat. Its tables wrap with no toolbar
// (AeReadFirst.css) and a pill jumps to the question; the card itself opens at its top
// (useAeRevealTop in ApprovalCard).

import "./AeReadFirst.css";
import { ArrowDownIcon } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { scrollParent } from "@/hooks/useAeRevealTop";
import { aeChatViewBottom, aeQuestionBelowView } from "@/lib/aeJumpPill";
import { aeLabelReadingTables } from "@/lib/aeReadingLayout";
import { cn } from "@/lib/utils";
import { AeReadingToggle, useAeReadingFold } from "./AeReadingFold";
import { AeSafeMarkdown } from "./AeSafeMarkdown";
import { FilePathAwareMessageResponse } from "./ChatMarkdown";

const NO_TABLE_TOOLBAR = { table: false } as const;

function JumpToQuestion() {
  const anchor = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [offScreen, setOffScreen] = useState(false);
  useLayoutEffect(() => {
    const next = anchor.current?.nextElementSibling;
    setTarget(next instanceof HTMLElement ? next : null);
  }, []);
  useEffect(() => {
    if (!target) return;
    const el = target;
    let scroller: HTMLElement | null = null;
    let frame = 0;
    let queued = false;
    let ro: ResizeObserver | null = null;
    const schedule = () => {
      if (queued) return;
      queued = true;
      frame = requestAnimationFrame(measure);
    };
    // The scroller can be hidden or absent at mount (a sidebar drag); look again until found,
    // then move the scroll listener from the window to it.
    const bind = () => {
      if (scroller?.isConnected) return;
      const found = scrollParent(el);
      if (!found || found === scroller) return;
      window.removeEventListener("scroll", schedule);
      scroller?.removeEventListener("scroll", schedule);
      scroller = found;
      scroller.addEventListener("scroll", schedule, { passive: true });
      ro?.observe(scroller);
    };
    // Geometry, not observer entries: the oldest entry of a batch can be stale. A question
    // scrolled past above needs no pill.
    function measure() {
      queued = false;
      bind();
      const viewBottom = scroller
        ? aeChatViewBottom(scroller.getBoundingClientRect().bottom)
        : window.innerHeight;
      setOffScreen(aeQuestionBelowView({ targetTop: el.getBoundingClientRect().top, viewBottom }));
    }
    window.addEventListener("scroll", schedule, { passive: true });
    const io =
      typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(schedule);
    io?.observe(el);
    ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    if (el.parentElement) ro?.observe(el.parentElement);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      scroller?.removeEventListener("scroll", schedule);
      io?.disconnect();
      ro?.disconnect();
    };
  }, [target]);
  return (
    // Zero height and sticky, so the pill floats at the bottom of the chat without taking space.
    <div ref={anchor} className="pointer-events-none sticky bottom-0 z-10 -mt-2 h-0">
      {offScreen && target && (
        <button
          type="button"
          onClick={() => target.scrollIntoView({ block: "start", behavior: "smooth" })}
          data-testid="ask-user-question-jump"
          className="pointer-events-auto absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-foreground px-3.5 py-2 text-sm font-semibold text-background shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Jump to the question
          <ArrowDownIcon className="size-4" />
        </button>
      )}
    </div>
  );
}

export function AeReadFirst({
  reading,
  plain = false,
  safe = false,
  tall = false,
  label = "Read first",
  question = false,
  fold = false,
  children,
}: {
  reading: string;
  /** Draw the text as it is: no markdown, no links, no images. */
  plain?: boolean;
  /** The server checked this reading: draw formatting that can never be pressed. */
  safe?: boolean;
  /** A taller cap, for a plan. */
  tall?: boolean;
  /** Replaces the "Read first" heading. */
  label?: string;
  /** A question's reading: it flows uncapped, with the jump pill. */
  question?: boolean;
  /** Start a long reading folded to its first block, with a "Show the rest" button. */
  fold?: boolean;
  /** Drawn in place of the text, for content with its own renderer. */
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const flows = question;
  const f = useAeReadingFold(fold, box);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    aeLabelReadingTables(el);
    const observer = new MutationObserver(() => aeLabelReadingTables(el));
    observer.observe(el, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [reading]);
  return (
    <>
      <div
        ref={box}
        role="region"
        aria-label={label}
        // Focusable so the keyboard can scroll a long reading.
        tabIndex={flows ? undefined : 0}
        data-testid="ask-user-question-reading"
        className={cn(
          "mb-1 flex min-w-0 flex-col gap-2 rounded-lg border border-l-[3px] border-l-primary bg-muted/40 px-4 py-3",
          // The narrow-card table styles also go on a formatted reading in the answered card.
          (flows || safe) && "ae-read-first",
          !flows &&
            "overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          !flows && (tall ? "max-h-[min(65vh,40rem)]" : "max-h-[min(50vh,26rem)]"),
        )}
      >
        <span className="shrink-0 text-xs font-bold tracking-wider text-primary uppercase">
          {label}
        </span>
        <div
          ref={f.content}
          className={cn(
            "min-w-0 text-ui text-foreground [overflow-wrap:anywhere]",
            f.contentClassName,
          )}
          style={f.contentStyle}
          onFocusCapture={f.onFocusCapture}
        >
          {children ??
            (safe ? (
              <AeSafeMarkdown text={reading} />
            ) : plain ? (
              <div className="break-words whitespace-pre-wrap">{reading}</div>
            ) : (
              // A question card's reading fetches no image, local or embedded.
              <FilePathAwareMessageResponse
                controls={flows ? NO_TABLE_TOOLBAR : undefined}
                images={false}
              >
                {reading}
              </FilePathAwareMessageResponse>
            ))}
        </div>
        {(f.folded || f.expanded) && <AeReadingToggle expanded={f.expanded} onClick={f.toggle} />}
      </div>
      {flows && <JumpToQuestion />}
    </>
  );
}
