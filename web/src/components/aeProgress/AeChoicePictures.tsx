// Pictures on a waiting card (omnigent-ae, 2026-12-10, waiting cards round 2): a picture per
// choice draws on that choice's tile at 150 px, and a tap opens it full size with the choice's
// Pick button; plain pictures that do not map to choices draw as a numbered strip that opens the
// same viewer without Pick. Pictures load through the chat's image cache.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChatImageResult } from "@/lib/aeChatImageCache";
import {
  type AeWaitingPicture,
  aeAcquireWaitingPicture,
  aeWaitingPictureName,
} from "@/lib/aeWaitingCards";
import { cn } from "@/lib/utils";

const PRIMARY_44 =
  "inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-brand-accent bg-brand-accent px-4 text-[14px] font-semibold text-white hover:bg-brand-accent/85 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50";
const ROUND =
  "flex cursor-pointer items-center justify-center border border-[#4a4d57] bg-[#1f2026] text-[#f1f1f3] hover:bg-[#2b2d35] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";
const ZOOM =
  "pointer-events-none absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-[7px] border border-[#4a4d57] bg-[#0e1013]/80 px-[7px] py-0.5 text-[11.5px] font-semibold text-[#f1f1f3]";
const NUM =
  "inline-flex size-5 flex-none items-center justify-center rounded-full bg-[#f1f1f3] text-xs font-bold text-[#11171c]";

/** A picture read through the chat's image cache; its entry is released on unmount. */
export function useAeWaitingPicture(picture: AeWaitingPicture): ChatImageResult | null {
  const [state, setState] = useState<ChatImageResult | null>(null);
  const { session_id: sessionId, path } = picture;
  // Keyed by chat and path, so a poll's fresh copy of the same picture reads nothing again.
  useEffect(() => {
    let cancelled = false;
    const use = aeAcquireWaitingPicture({ session_id: sessionId, path });
    void use.promise.then((result) => {
      if (!cancelled) setState(result);
    });
    return () => {
      cancelled = true;
      use.release();
    };
  }, [sessionId, path]);
  return state;
}

/** The picture itself, cropped to the top at a set height, or a placeholder while it loads. */
function Thumb({ picture, height }: { picture: AeWaitingPicture; height: number }) {
  const state = useAeWaitingPicture(picture);
  const name = aeWaitingPictureName(picture.path);
  if (state?.kind === "ready") {
    return (
      <img
        src={state.src}
        alt={name}
        style={{ height }}
        className="block w-full rounded-md border border-white/[0.12] object-cover object-top"
        data-testid="ae-q-thumb"
      />
    );
  }
  return (
    <span
      style={{ height }}
      className="flex w-full items-center justify-center rounded-md border border-border bg-muted/40 text-[11px] text-muted-foreground"
    >
      {state === null ? "…" : "No preview"}
    </span>
  );
}

/** A tap target over a picture that opens it full size; the "Full size" mark sits on it. */
export function AePictureButton({
  picture,
  height,
  label,
  number,
  onOpen,
  disabled,
}: {
  picture: AeWaitingPicture;
  height: number;
  /** What the picture shows, for its accessible name. */
  label: string;
  /** The strip's number badge, bottom left. */
  number?: number;
  onOpen: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="relative block w-full cursor-zoom-in rounded-md focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default"
      aria-label={`Open full size: ${label}`}
      disabled={disabled}
      onClick={(event) => {
        // Safari leaves a clicked button unfocused; the viewer gives focus back to it on close.
        event.currentTarget.focus();
        onOpen();
      }}
      data-testid="ae-q-picture"
    >
      <Thumb picture={picture} height={height} />
      <span aria-hidden="true" className={ZOOM}>
        ⤢ Full size
      </span>
      {number !== undefined && (
        <span aria-hidden="true" className={cn(NUM, "absolute bottom-1.5 left-1.5")}>
          {number}
        </span>
      )}
    </button>
  );
}

/** Plain pictures as a numbered strip, each opening the viewer; they wrap on a narrow card. */
export function AePictureStrip({
  pictures,
  onOpen,
}: {
  pictures: readonly AeWaitingPicture[];
  onOpen: (index: number) => void;
}) {
  return (
    <div className="mt-1 mb-2 flex flex-wrap gap-2" data-testid="ae-q-strip">
      {pictures.map((picture, index) => {
        const name = aeWaitingPictureName(picture.path);
        return (
          // oxlint-disable-next-line no-array-index-key -- the card's own order, never reordered
          <figure key={index} className="m-0 max-w-full min-w-[140px] flex-1" title={picture.path}>
            <AePictureButton
              picture={picture}
              height={170}
              label={`picture ${index + 1}, ${name}`}
              number={index + 1}
              onOpen={() => onOpen(index)}
            />
            <figcaption className="mt-1 text-[11.5px] wrap-anywhere text-muted-foreground">
              {name}
            </figcaption>
          </figure>
        );
      })}
    </div>
  );
}

/**
 * The full-size viewer: the picture as large as the window allows, ‹ › between the card's
 * pictures, its number and caption, and Pick when the pictures belong to choices. A modal: the
 * page behind is inert, Tab and Shift+Tab cycle inside, and its keys (Escape, the arrows, Tab)
 * are read on the window before anything else, so a click on the picture cannot hand Escape to
 * the dock (which would close the whole tray). Escape, × or a tap on the backdrop closes it, and
 * the focus goes back to what opened it.
 */
export function AePictureViewer({
  pictures,
  captions,
  index,
  onIndex,
  onClose,
  onPick,
}: {
  pictures: readonly AeWaitingPicture[];
  /** A caption per picture: the choice it belongs to, or its file name. */
  captions: readonly string[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** Pick the shown picture's choice; left out for pictures that are not choices. */
  onPick?: (index: number) => void;
}) {
  const opener = useRef<Element | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const many = pictures.length > 1;
  const go = (step: number) => onIndex((index + step + pictures.length) % pictures.length);
  // The latest handlers for the window listener, which is added once.
  const keys = useRef({ go, onClose, many });
  keys.current = { go, onClose, many };
  useEffect(() => {
    opener.current = document.activeElement;
    (first.current ?? closeRef.current)?.focus();
    // Everything else on the page goes inert while the viewer is open.
    const others = [...document.body.children].filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && !el.contains(dialog.current) && !el.inert,
    );
    for (const el of others) el.inert = true;
    const onKey = (event: KeyboardEvent) => {
      const box = dialog.current;
      if (!box) return;
      const { go: step, onClose: close, many: several } = keys.current;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
      } else if (several && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        step(event.key === "ArrowRight" ? 1 : -1);
      } else if (event.key === "Tab") {
        const stops = [...box.querySelectorAll<HTMLElement>("button:not([disabled])")];
        if (stops.length === 0) return;
        const at = stops.indexOf(document.activeElement as HTMLElement);
        const next = event.shiftKey
          ? at <= 0
            ? stops.length - 1
            : at - 1
          : at < 0 || at === stops.length - 1
            ? 0
            : at + 1;
        event.preventDefault();
        stops[next]!.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      for (const el of others) el.inert = false;
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, []);
  const picture = pictures[index];
  if (!picture) return null;
  const caption = captions[index] ?? aeWaitingPictureName(picture.path);
  return createPortal(
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      // A click on the picture or the caption keeps the focus in the dialog, never on the page.
      tabIndex={-1}
      aria-label={`Picture ${index + 1} of ${pictures.length}: ${caption}`}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-2.5 bg-[#050608]/90 p-4 text-[#f1f1f3] outline-none"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      data-testid="ae-q-viewer"
    >
      <button
        ref={closeRef}
        type="button"
        aria-label="Close the picture"
        className={cn(ROUND, "absolute top-3 right-3.5 size-11 rounded-full text-lg")}
        onClick={onClose}
        data-testid="ae-q-viewer-close"
      >
        ×
      </button>
      {many && (
        <>
          <button
            type="button"
            aria-label="Previous picture"
            className={cn(ROUND, "absolute top-[45%] left-3.5 h-16 w-11 rounded-[10px] text-2xl")}
            onClick={() => go(-1)}
            data-testid="ae-q-viewer-prev"
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="Next picture"
            className={cn(ROUND, "absolute top-[45%] right-3.5 h-16 w-11 rounded-[10px] text-2xl")}
            onClick={() => go(1)}
            data-testid="ae-q-viewer-next"
          >
            ›
          </button>
        </>
      )}
      <ViewerImage key={`${index}:${picture.path}`} picture={picture} />
      <div className="flex items-center gap-2.5 text-[13px]">
        <span className={NUM}>{index + 1}</span>
        <b className="wrap-anywhere">{caption}</b>
        {many && (
          <span className="whitespace-nowrap text-[#b3b8c1]">
            · {index + 1} of {pictures.length}
          </span>
        )}
      </div>
      {onPick && (
        <button
          ref={first}
          type="button"
          className={PRIMARY_44}
          onClick={() => onPick(index)}
          data-testid="ae-q-viewer-pick"
        >
          Pick {caption}
        </button>
      )}
    </div>,
    document.body,
  );
}

function ViewerImage({ picture }: { picture: AeWaitingPicture }) {
  const state = useAeWaitingPicture(picture);
  const name = aeWaitingPictureName(picture.path);
  return state?.kind === "ready" ? (
    <img
      src={state.src}
      alt={name}
      className="max-h-[72%] max-w-[92%] rounded-lg border border-[#4a4d57] object-contain"
      data-testid="ae-q-viewer-img"
    />
  ) : (
    <span className="text-[13px] text-[#b3b8c1]">{state === null ? "Loading…" : "No preview"}</span>
  );
}
