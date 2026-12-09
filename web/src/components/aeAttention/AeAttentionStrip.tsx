// The "wait on you" strip above the composer in every chat (omnigent-ae, 2026-12-09): the
// count and the first names of everything that waits on the owner, across chats. Open, a
// panel grows up from it: the oldest question in full (pictures, choices, a reply box, Jump),
// then one row per other item. Answering posts into the asking chat; the list then refetches.

import {
  QueryClientContext,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  Fragment,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useInRouterContext } from "react-router-dom";
import { ConfirmMerge } from "@/components/AePrCards";
import { type AeBranchUpdate, aeBranchUpdatePending } from "@/lib/aeActionDock";
import type { ChatImageResult } from "@/lib/aeChatImageCache";
import { AePrError, AE_PR_NOT_CONFIGURED, fetchAePrCard } from "@/lib/aePrs";
import {
  AE_WAITING_QUERY_KEY,
  type AeWaitingItem,
  type AeWaitingPicture,
  AeCardAnswerError,
  aeAcquireWaitingPicture,
  aeStripParts,
  aeWaitingIsCard,
  aeWaitingKindLabel,
  aeWaitingOrder,
  aeWaitingPictureName,
  aeWaitingPr,
  aeWaitingSub,
  aeWaitingTitle,
  aeWaitingWhen,
  aeOpenWaitingItem,
  AE_CARD_ANSWER_MAX,
  aeCardAnswerPending,
  answerAeCardOnce,
  useAeOpenWaitingItem,
  useAeWaitingList,
} from "@/lib/aeWaitingCards";
import { useNavigate } from "@/lib/routing";
import { cn } from "@/lib/utils";

const AMBER_TEXT = "text-amber-700 dark:text-amber-400";
const LINK =
  "shrink-0 cursor-pointer whitespace-nowrap text-[12.5px] text-blue-600 hover:underline dark:text-blue-400";
// A choice wraps inside the card rather than running past a phone's edge.
const CHOICE =
  "inline-flex h-auto min-h-[26px] max-w-full cursor-pointer items-center rounded-lg border border-border bg-foreground/5 px-2.5 py-0.5 text-left text-[12.5px] font-semibold whitespace-normal wrap-anywhere text-foreground hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50";
const BTN =
  "inline-flex h-[26px] shrink-0 cursor-pointer items-center rounded-lg border border-border bg-foreground/5 px-2.5 text-[12.5px] font-semibold whitespace-nowrap text-foreground hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50";

const KIND_TONE: Record<string, string> = {
  decide: "border-amber-500 text-amber-700 dark:text-amber-400",
  task: "border-amber-500 text-amber-700 dark:text-amber-400",
  look: "border-blue-500 text-blue-600 dark:text-blue-400",
  merge: "border-emerald-600 text-emerald-600 dark:text-emerald-400",
  stopped: "border-red-500 text-red-600 dark:text-red-400",
};

function KindTag({ kind }: { kind: string }) {
  return (
    <span
      className={cn(
        "mr-1.5 inline-block rounded-[5px] border px-[5px] align-[1px] text-[10.5px] leading-4 font-bold tracking-[0.06em]",
        KIND_TONE[kind] ?? "border-border text-muted-foreground",
      )}
      data-testid="ae-wait-kind"
    >
      {aeWaitingKindLabel(kind)}
    </span>
  );
}

// A composer mounted without a query client or a router (a bare test harness) shows no strip.
export function AeAttentionStrip() {
  const inRouter = useInRouterContext();
  return useContext(QueryClientContext) && inRouter ? <Strip /> : null;
}

function Strip() {
  const { data } = useAeWaitingList();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  // The card opened in full, pinned on open so a poll never swaps it under the reader.
  const [selected, setSelected] = useState<string | null>(null);
  // Typed replies by card id, kept across remounts, polls, closing and reopening.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // The last card shown live: kept read-only when answered elsewhere under a typed reply.
  const lastShown = useRef<AeWaitingItem | null>(null);
  // A row asked for from the timeline that is not a card: scrolled to and marked.
  const [marked, setMarked] = useState<string | null>(null);
  // A card kept on screen after the server refused its answer (a parked or archived chat),
  // so the refusal stays readable once the refetch drops the card.
  const [kept, setKept] = useState<string | null>(null);
  const panelId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const items = aeWaitingOrder(data?.items ?? []);
  const total = data?.total ?? items.length;
  const strip = aeStripParts(items, total);

  useAeOpenWaitingItem((itemId) => {
    const item = itemId === null ? undefined : items.find((i) => i.id === itemId);
    if (!item) return;
    setOpen(true);
    setKept(null);
    if (aeWaitingIsCard(item)) {
      setSelected(item.id);
      setMarked(null);
    } else setMarked(item.id);
  });

  // However the panel closes (toggle, outside click, Escape, Jump, an emptied list), a refused
  // card is forgotten, so the next open starts fresh.
  useEffect(() => {
    if (!open) setKept(null);
  }, [open]);

  // A click outside the strip and its panel closes the panel.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  useEffect(() => {
    if (!open || !marked) return;
    wrapRef.current
      ?.querySelector<HTMLElement>(`[data-item="${CSS.escape(marked)}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [open, marked]);

  const cards = items.filter(aeWaitingIsCard);
  const live = cards.find((c) => c.id === selected) ?? null;
  const stale = lastShown.current;
  // The pinned card left the list (answered elsewhere): stay on it while a reply is typed,
  // else move to the next card.
  const gone =
    !live &&
    selected !== null &&
    stale?.id === selected &&
    (Boolean(drafts[selected]?.trim()) || kept === selected);
  const full = live ?? (gone ? stale : (cards[0] ?? null));
  const rest = items.filter((item) => item.id !== full?.id);
  useEffect(() => {
    if (live) lastShown.current = live;
    // Pin the card the panel moved to, so the next poll keeps it.
    if (open && full && !gone && full.id !== selected) setSelected(full.id);
  }, [live, open, full, gone, selected]);

  const empty = total === 0 || items.length === 0;
  // An emptied list must not reopen the panel by itself when items come back.
  useEffect(() => {
    if (empty) setOpen(false);
  }, [empty]);
  if (empty) return null;
  const setDraft = (id: string, text: string) =>
    setDrafts((was) => {
      if (text) return { ...was, [id]: text };
      const { [id]: _dropped, ...others } = was;
      return others;
    });
  const jump = (url: string) => {
    setOpen(false);
    navigate(url);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || !open) return;
    event.stopPropagation();
    setOpen(false);
    toggleRef.current?.focus();
  };

  return (
    // The strip sits inside the composer's form: every button is type="button".
    <div ref={wrapRef} className="relative mb-2" onKeyDown={onKeyDown} data-testid="ae-wait">
      <div
        className="flex items-center gap-2.5 rounded-xl border border-amber-500/55 bg-amber-500/[0.08] px-3 py-[7px] text-[13px]"
        data-testid="ae-wait-strip"
      >
        <span className={cn("shrink-0 font-semibold whitespace-nowrap", AMBER_TEXT)}>
          {total} wait on you
        </span>
        {/* Each name cut by CSS alone (no hand-cut "…"), so a name never shows two ellipses. */}
        <span
          className="@container flex min-w-0 flex-1 whitespace-nowrap text-foreground/85"
          data-testid="ae-wait-names"
        >
          {/* Names clip in their own box, so "+K" always shows on the narrowest phone. */}
          <span className="flex min-w-0 overflow-hidden">
            {strip.names.map((name, index) => (
              <Fragment key={name.id}>
                {index > 0 && (
                  <span className={cn("shrink-0 whitespace-pre", NAME_GONE[index])}>{" · "}</span>
                )}
                {/* min-w keeps a few letters of each name on a phone, never a lone "P…". */}
                <span
                  className={cn("max-w-[28ch] min-w-[5ch] truncate", NAME_GONE[index])}
                  data-testid="ae-wait-name"
                >
                  {name.text}
                </span>
              </Fragment>
            ))}
          </span>
          {/* One "+K" per width step, counting the names that step hides; one shows at a time. */}
          {MORE_AT.map(({ names, className }) => {
            const more = strip.more + Math.max(0, strip.names.length - names);
            return (
              more > 0 && (
                <span
                  key={names}
                  className={cn("shrink-0 whitespace-pre", className)}
                  data-testid={`ae-wait-more-${names}`}
                >
                  {` · +${more}`}
                </span>
              )
            );
          })}
        </span>
        <button
          ref={toggleRef}
          type="button"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          className={cn(BTN, "border-amber-500 bg-amber-500/10 hover:bg-amber-500/20", AMBER_TEXT)}
          onClick={() => {
            if (!open) {
              setSelected(cards[0]?.id ?? null);
              setKept(null);
              setMarked(null);
              aeOpenWaitingItem(null);
            }
            setOpen(!open);
          }}
          data-testid="ae-wait-toggle"
        >
          {open ? "Close" : "Open"}
        </button>
      </div>
      {/* After the strip in the DOM so Tab from the toggle enters it; drawn above it. */}
      {open && (
        <section
          id={panelId}
          role="region"
          aria-label="Waiting on you"
          className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-[60dvh] overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl border border-border bg-popover px-3 pt-2.5 pb-2 text-popover-foreground shadow-[0_-10px_40px_rgb(0_0_0/0.55)]"
          data-testid="ae-wait-panel"
        >
          {full && (
            <FullCard
              key={full.id}
              item={full}
              gone={gone}
              reply={drafts[full.id] ?? ""}
              onReply={(text) => setDraft(full.id, text)}
              onKeep={() => setKept(full.id)}
              onJump={() => jump(full.url)}
            />
          )}
          {rest.length > 0 && (
            <>
              <h3
                className={cn(
                  "mb-0.5 text-[11px] font-normal tracking-[0.08em] text-muted-foreground uppercase",
                  full ? "mt-2.5" : "mt-0.5",
                )}
              >
                {full ? "Also waiting" : "Waiting"}
              </h3>
              <ul>
                {rest.map((item) => (
                  <Row
                    key={item.id}
                    item={item}
                    marked={item.id === marked}
                    onAnswer={() => {
                      setSelected(item.id);
                      setMarked(null);
                      wrapRef.current
                        ?.querySelector("[data-testid=ae-wait-panel]")
                        ?.scrollTo?.({ top: 0 });
                    }}
                    onJump={() => jump(item.url)}
                  />
                ))}
              </ul>
            </>
          )}
          {data && data.degraded.length > 0 && (
            <p className="mt-1.5 text-xs text-muted-foreground" data-testid="ae-wait-degraded">
              Some items could not be read
            </p>
          )}
        </section>
      )}
    </div>
  );
}

// The closed strip's names box holds three names at 5ch each from about 157px and two from
// about 110px (measured: 178px at a 390px window, 108px at 320px). Below each step a name
// gives way, and the "+K" for that step counts it.
const NAME_GONE = ["", "@max-[120px]:hidden", "@max-[168px]:hidden"];
const MORE_AT = [
  { names: 3, className: "@max-[168px]:hidden" },
  { names: 2, className: "hidden @max-[168px]:inline @max-[120px]:hidden" },
  { names: 1, className: "hidden @max-[120px]:inline" },
];

/** The question in full: kind, chat, time, words, pictures, choices, reply box and Jump. */
function FullCard({
  item,
  gone,
  reply,
  onReply,
  onKeep,
  onJump,
}: {
  item: AeWaitingItem;
  /** Answered elsewhere: shown read-only under the reply typed for it. */
  gone: boolean;
  reply: string;
  onReply: (text: string) => void;
  /** Keep this card on screen with its refusal after the list drops it. */
  onKeep: () => void;
  onJump: () => void;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState<string | null>(null);
  // Skipped posts resolve as "skipped" so they neither clear the reply nor show an error.
  const answer = useMutation({
    mutationKey: ["ae-card-answer", item.id],
    mutationFn: async (text: string) => {
      const post = answerAeCardOnce(item.id, text);
      if (!post) return "skipped" as const;
      await post;
      return "posted" as const;
    },
    onSuccess: (result) => {
      if (result !== "posted") return;
      onReply("");
      void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
    },
    onError: (error) => {
      setNote(
        error instanceof AeCardAnswerError
          ? error.message
          : "Could not post the answer; try again.",
      );
      // Keep the card only for a refusal that stands (a parked or archived chat, a removed
      // card); a server or network error may be retried and must not pin it.
      if (
        error instanceof AeCardAnswerError &&
        (error.status === 409 || error.status === 404) &&
        !error.answered
      ) {
        onKeep();
      }
      if (error instanceof AeCardAnswerError && (error.status === 409 || error.status === 404)) {
        void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
      }
    },
  });
  // An answer to this card still out from an earlier mount (closed and reopened, or another
  // card opened in between) keeps this one busy too.
  const elsewhere = useIsMutating({ mutationKey: ["ae-card-answer", item.id] }) > 0;
  const send = (text: string) => {
    const clean = text.trim();
    if (!clean || gone || aeCardAnswerPending(item.id) || answer.data === "posted") return;
    setNote(null);
    answer.mutate(clean);
  };
  const busy = gone || elsewhere || answer.isPending || answer.data === "posted";
  const when = aeWaitingWhen(item.asked_at);
  return (
    <article
      className="rounded-[14px] border border-amber-500/55 bg-amber-500/[0.06] px-3 py-2.5"
      aria-label={`Question from ${item.session_title ?? "a chat"}`}
      data-testid="ae-wait-card"
      data-item={item.id}
    >
      <div className="flex justify-between gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">
          <KindTag kind={item.kind} />
          <span className="font-semibold text-foreground/80">{item.session_title}</span>
        </span>
        {when && <span className="shrink-0 whitespace-nowrap">{when}</span>}
      </div>
      <p className="mt-1 mb-2 text-sm wrap-anywhere text-foreground" data-testid="ae-wait-text">
        {item.text}
      </p>
      {item.pictures.length > 0 && (
        <div className="mt-0.5 mb-2 flex flex-wrap gap-1.5">
          {pictureKeys(item.pictures).map(([key, picture]) => (
            <Picture key={key} picture={picture} />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {item.choices.map((choice, index) => (
          <button
            key={choice}
            type="button"
            disabled={busy}
            className={cn(
              CHOICE,
              index === 0 &&
                "border-primary bg-primary text-primary-foreground hover:bg-primary/85",
            )}
            onClick={() => send(choice)}
            data-testid="ae-wait-choice"
          >
            {choice}
          </button>
        ))}
        <input
          type="text"
          value={reply}
          disabled={busy && !gone}
          readOnly={gone}
          maxLength={AE_CARD_ANSWER_MAX}
          enterKeyHint="send"
          aria-label={`Answer: ${item.text}`}
          placeholder={item.choices.length > 0 ? "Or say what to redo…" : "Type your answer…"}
          className="h-[30px] min-w-[120px] flex-1 rounded-[10px] border border-input bg-transparent px-2.5 text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          onChange={(event) => onReply(event.target.value)}
          onKeyDown={(event) => {
            // Enter would submit the composer's form around the strip.
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            send(reply);
          }}
          data-testid="ae-wait-reply"
        />
        <button type="button" className={LINK} onClick={onJump} data-testid="ae-wait-jump">
          Jump ›
        </button>
      </div>
      {(gone || note || busy) && (
        <p
          role="status"
          className={cn("mt-1.5 text-xs", gone || note ? AMBER_TEXT : "text-muted-foreground")}
          data-testid="ae-wait-note"
        >
          {note ??
            (gone ? "Answered elsewhere" : answer.data === "posted" ? "Sent" : "Sending…")}
        </p>
      )}
    </article>
  );
}

/** A key per picture that stays unique when a card names the same file twice. */
function pictureKeys(pictures: readonly AeWaitingPicture[]): [string, AeWaitingPicture][] {
  const seen = new Map<string, number>();
  return pictures.map((picture) => {
    const n = seen.get(picture.path) ?? 0;
    seen.set(picture.path, n + 1);
    return [`${n}:${picture.path}`, picture];
  });
}

function Picture({ picture }: { picture: AeWaitingPicture }) {
  const [state, setState] = useState<ChatImageResult | null>(null);
  useEffect(() => {
    let cancelled = false;
    const use = aeAcquireWaitingPicture(picture);
    void use.promise.then((result) => {
      if (!cancelled) setState(result);
    });
    return () => {
      cancelled = true;
      use.release();
    };
  }, [picture]);
  const name = aeWaitingPictureName(picture.path);
  return (
    <figure className="m-0 text-center text-[11px] text-muted-foreground" title={picture.path}>
      {state?.kind === "ready" ? (
        <img
          src={state.src}
          alt={name}
          className="block h-16 rounded-md border border-border md:h-[84px]"
        />
      ) : (
        <span className="flex h-16 min-w-12 items-center justify-center rounded-md border border-border bg-muted/40 px-1.5 md:h-[84px]">
          {state === null ? "…" : "No preview"}
        </span>
      )}
      <figcaption>{name}</figcaption>
    </figure>
  );
}

function Row({
  item,
  marked,
  onAnswer,
  onJump,
}: {
  item: AeWaitingItem;
  marked: boolean;
  onAnswer: () => void;
  onJump: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const card = aeWaitingIsCard(item);
  const pr = aeWaitingPr(item);
  // A tap anywhere on the row does the row's own action (the phone hides Jump).
  const primary = card ? onAnswer : pr ? () => setConfirming((was) => !was) : onJump;
  const onRowClick = (event: ReactMouseEvent<HTMLLIElement>) => {
    if ((event.target as Element).closest("button, a, input, [role=group]")) return;
    primary();
  };
  return (
    // The row's buttons are the keyboard path; the row tap is a larger target for touch.
    <li
      className={cn(
        "grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-px border-t border-border/60 py-[7px]",
        marked && "-mx-2 rounded-lg bg-amber-500/10 px-2",
      )}
      onClick={onRowClick}
      data-testid="ae-wait-row"
      data-item={item.id}
    >
      <span className="col-start-1 row-start-1 truncate text-[13.5px]" title={item.text}>
        <KindTag kind={item.kind} />
        {aeWaitingTitle(item)}
      </span>
      <span className="col-start-2 row-span-2 row-start-1 flex items-center gap-1.5">
        {pr ? (
          <button
            type="button"
            aria-expanded={confirming}
            className={cn(
              BTN,
              "border-emerald-600 text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400",
            )}
            onClick={() => setConfirming((was) => !was)}
            data-testid="ae-wait-merge"
          >
            Merge
          </button>
        ) : (
          <button
            type="button"
            className={BTN}
            onClick={card ? onAnswer : onJump}
            data-testid={card ? "ae-wait-answer" : "ae-wait-open"}
          >
            {card ? (item.kind === "look" ? "Open" : "Answer") : "Open"}
          </button>
        )}
        {card && (
          <button
            type="button"
            className={cn(LINK, "hidden md:inline")}
            onClick={onJump}
            data-testid="ae-wait-row-jump"
          >
            Jump ›
          </button>
        )}
      </span>
      <span className="col-start-1 row-start-2 truncate text-xs text-muted-foreground">
        {aeWaitingSub(item)}
      </span>
      {pr && confirming && (
        <div className="col-span-2 pt-1.5">
          <MergeConfirm repo={pr.repo} number={pr.number} onDone={() => setConfirming(false)} />
        </div>
      )}
    </li>
  );
}

/** The dock's own merge confirm for a pull request (the PR card's method choice, then Confirm). */
function MergeConfirm({
  repo,
  number,
  onDone,
}: {
  repo: string;
  number: number;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const card = useQuery({
    queryKey: ["ae-pr", repo, number],
    queryFn: () => fetchAePrCard(repo, number),
    retry: false,
  });
  const updateKey = ["ae-pr-branch-update", repo, number] as const;
  const updating = useIsMutating({ mutationKey: updateKey }) > 0;
  if (card.isPending) {
    return <p className="text-xs text-muted-foreground">Reading the pull request…</p>;
  }
  if (!card.data) {
    const off = card.error instanceof AePrError && card.error.code === AE_PR_NOT_CONFIGURED;
    return (
      <p className="text-xs text-muted-foreground" data-testid="ae-wait-merge-error">
        {off
          ? "Merge is off: the server has no GitHub token."
          : "Could not read the pull request; try again."}
      </p>
    );
  }
  if (!card.data.merge.allowed) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="ae-wait-merge-error">
        {card.data.merge.reason ?? "This pull request cannot be merged now."}
      </p>
    );
  }
  const updateWaiting =
    updating ||
    aeBranchUpdatePending(
      queryClient.getQueryData<AeBranchUpdate>(updateKey),
      card.data.head_sha,
      Date.now(),
    );
  return (
    <div className="@container/aepr [&>[role=group]]:border-t-0 [&>[role=group]]:pt-0">
      <ConfirmMerge
        card={card.data}
        updateWaiting={updateWaiting}
        onCancel={onDone}
        onMerged={() => {
          onDone();
          void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
        }}
      />
    </div>
  );
}
