// The master chat's live status card (omnigent-ae, 2026-12-03), pinned above the thread. The
// server draws the data (`GET /v1/ae/fleet-state?view=card`); this only lays it out. Every string
// is a plain text node, and a link exists only for a GitHub pull request address or the box's own
// /c/<id> path (`@/lib/aeMasterLive`). Resume uses the same runner retry the error card uses.

import { ChevronDownIcon, RadioIcon } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAeMasterChatIdIfCached } from "@/lib/aeMasterCard";
import {
  AE_LIVE_QUERY_KEY,
  aeLiveClock,
  aeLivePrLink,
  aeLiveResumeLabel,
  aeLiveSessionPath,
  aeLiveSummaryFields,
  type AeLiveCardData,
  type AeLiveCi,
  type AeLivePull,
  useAeLiveCard,
  useAeLiveCollapsed,
} from "@/lib/aeMasterLive";
import { Link } from "@/lib/routing";
import { retrySession } from "@/lib/sessionsApi";
import { useChatStore } from "@/store/chatStore";
import { cn } from "@/lib/utils";

const WRAP = "[overflow-wrap:anywhere]";
// On a phone a title wraps so the whole name shows; wider screens keep one line per title
// with the full title in the tooltip.
const TITLE = "md:inline-block md:max-w-[22rem] md:truncate md:align-bottom";
const LINK = "underline underline-offset-4 decoration-muted-foreground";
const DOT: Record<string, string> = {
  work: "bg-warning",
  stop: "bg-destructive",
  deploy: "bg-status-blue",
  pass: "bg-success",
  fail: "bg-destructive",
  pending: "bg-warning",
  unknown: "bg-muted-foreground",
};

function Row({
  dot,
  testId,
  children,
  action,
}: {
  dot: string;
  testId: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <li data-testid={testId} className="flex min-w-0 items-start gap-2 text-ui">
      <span aria-hidden="true" className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[dot])} />
      <span className={cn(WRAP, "min-w-0 flex-1")}>{children}</span>
      {action}
    </li>
  );
}

function PrRef({ pull }: { pull: AeLivePull }) {
  const href = aeLivePrLink(pull.url);
  const label = `#${pull.n}`;
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
      {label}
    </a>
  ) : (
    <span>{label}</span>
  );
}

const CI_WORD: Record<AeLiveCi, string> = {
  pass: "green",
  fail: "failing",
  pending: "running",
  unknown: "no checks read",
};

function PrList({ items, more }: { items: AeLivePull[]; more: number }) {
  return (
    <>
      {items.map((p, i) => (
        <span key={`${p.url ?? ""}#${p.n}`}>
          {i > 0 && ", "}
          <PrRef pull={p} />
        </span>
      ))}
      {more > 0 && `, ${more} more`}
    </>
  );
}

function Rows({ card }: { card: AeLiveCardData }) {
  const queryClient = useQueryClient();
  const [resuming, setResuming] = useState<
    { phase: "idle" | "busy" } | { phase: "failed"; text: string }
  >({
    phase: "idle",
  });
  const resume = async () => {
    if (resuming.phase === "busy") return;
    setResuming({ phase: "busy" });
    const results = await Promise.allSettled(card.stopped.map((s) => retrySession(s.id)));
    const failed = results.filter((r) => r.status === "rejected").length;
    setResuming(
      failed
        ? {
            phase: "failed",
            text: `${results.length - failed} of ${results.length} resumed, ${failed} could not be.`,
          }
        : { phase: "idle" },
    );
    await queryClient.invalidateQueries({ queryKey: AE_LIVE_QUERY_KEY });
  };
  const { working, deploy } = card;
  return (
    <ul className="flex min-w-0 flex-col gap-1.5">
      <Row dot="work" testId="ae-live-working">
        {`Working ${working.n}`}
        {working.limit > 0 &&
          (working.over ? ` · over the limit of ${working.limit}` : ` of ${working.limit}`)}
      </Row>
      {card.stopped.length > 0 && (
        <Row
          dot="stop"
          testId="ae-live-stopped"
          action={
            <Button
              size="sm"
              variant="outline"
              className="h-7 shrink-0"
              disabled={resuming.phase === "busy"}
              onClick={() => void resume()}
            >
              {aeLiveResumeLabel(card.stopped.length, card.stoppedMore)}
            </Button>
          }
        >
          {`Stopped ${card.stopped.length + card.stoppedMore}: `}
          {card.stopped.map((s, i) => {
            const path = aeLiveSessionPath(s.id);
            return (
              <span key={s.id}>
                {i > 0 && ", "}
                {path ? (
                  <Link
                    to={path}
                    componentId="master_live.open_session"
                    title={s.title}
                    className={cn(LINK, TITLE)}
                  >
                    {s.title}
                  </Link>
                ) : (
                  <span title={s.title} className={TITLE}>
                    {s.title}
                  </span>
                )}
              </span>
            );
          })}
          {card.stoppedMore > 0 && `, ${card.stoppedMore} more`}
          {resuming.phase === "failed" && (
            <span role="alert" className="block text-xs text-destructive">
              {resuming.text}
            </span>
          )}
        </Row>
      )}
      <Row dot="deploy" testId="ae-live-deploy">
        {deploy.held
          ? `Deploy held${deploy.until ? ` to ${aeLiveClock(deploy.until) ?? deploy.until}` : ""}`
          : deploy.running
            ? `Deploy ${deploy.running} running`
            : "Deploy"}
        {deploy.held && deploy.merged.length + deploy.mergedMore > 0 && (
          <>
            {` · ${deploy.merged.length + deploy.mergedMore} merged waiting: `}
            <PrList items={deploy.merged} more={deploy.mergedMore} />
          </>
        )}
      </Row>
      {card.prs.length > 0 && (
        <Row dot={card.prs.some((p) => p.ci === "fail") ? "fail" : "pass"} testId="ae-live-prs">
          {"Pull requests: "}
          {card.prs.map((p, i) => (
            <span key={`${p.url ?? ""}#${p.n}`}>
              {i > 0 && ", "}
              <PrRef pull={p} />
              {` ${CI_WORD[p.ci]}`}
            </span>
          ))}
          {card.prsMore > 0 && `, ${card.prsMore} more`}
        </Row>
      )}
      {card.sources.length > 0 && (
        <Row dot="fail" testId="ae-live-sources">
          {`Reads failed, counts low: ${card.sources.join("; ")}`}
        </Row>
      )}
      {card.waiting > 0 && (
        <Row dot="work" testId="ae-live-waiting">
          {`${card.waiting} waiting on you`}
        </Row>
      )}
    </ul>
  );
}

export function AeMasterLiveCard({ className }: { className?: string }) {
  const conversationId = useChatStore((s) => s.conversationId);
  const { data } = useAeLiveCard(conversationId);
  const masterId = useAeMasterChatIdIfCached();
  const [collapsed, setCollapsed] = useAeLiveCollapsed();
  const card = conversationId && conversationId === masterId ? data : undefined;
  if (!card) return null;
  const clock = aeLiveClock(card.asOf);
  return (
    <div className={cn("shrink-0 px-3 md:px-4", className)}>
      <section
        aria-label="Master chat status"
        data-testid="ae-live-card"
        data-collapsed={collapsed ? "true" : "false"}
        className="mx-auto mb-1 flex max-w-3xl min-w-0 flex-col gap-2 overflow-hidden rounded-xl border bg-card px-3 py-2 text-card-foreground shadow-sm"
      >
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
          className="flex min-w-0 items-center gap-2 text-left text-ui"
        >
          <RadioIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="font-semibold">Now</span>
          {collapsed ? (
            <span
              data-testid="ae-live-summary"
              className="flex h-5 min-w-0 flex-1 flex-wrap gap-x-1.5 overflow-hidden text-muted-foreground"
            >
              {aeLiveSummaryFields(card).map((field, i) => (
                <span key={field} className="whitespace-nowrap">
                  {i > 0 && "· "}
                  {field}
                </span>
              ))}
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {clock ? `as of ${clock}, updates itself` : "updates itself"}
            </span>
          )}
          <ChevronDownIcon
            className={cn("size-4 shrink-0 transition-transform", !collapsed && "rotate-180")}
            aria-hidden="true"
          />
        </button>
        {!collapsed && <Rows card={card} />}
      </section>
    </div>
  );
}
