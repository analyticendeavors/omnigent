// The "Session Dashboard n/3" row ("Dashboard" until 2026-10-17) in the
// sidebar's primary navigation (the "Slots n/3" pill until 2026-09-24, when
// omnigent-ae merged its Parking Lot and Your move pages into one Dashboard
// and this row became the one nav entry for it,
// docs/design/dashboard-review.md in omnigent-ae): how many sessions
// hold a slot, the server's `slots_used` (`lib/aeSlotsUsed.ts`). Red at the limit. Links to
// the Parking Lot page (an extension, Phase 3 of omnigent-ae; the route is
// fixed so the link ships before the page).
//
// Until the server first answers, the count is the browser's own from the
// `["conversations"]` cache the sidebar keeps warm.

import { LayoutDashboardIcon } from "lucide-react";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { type MouseEvent, useCallback, useEffect, useSyncExternalStore } from "react";
import { AE_PARKING_LOT_PATH, countAeSlots, isAeDashboardPath } from "@/lib/aeLabels";
import {
  AE_HELPERS_COUNT_QUERY_KEY,
  AE_SLOTS_USED_QUERY_KEY,
  readAeHelpersCount,
  readAeSlotsUsed,
  useAeHelpersCount,
  useAeSlotLimit,
} from "@/lib/aeSlotLimit";
import { AE_MASTER_CHAT_QUERY_KEY, readAeMasterChatId } from "@/lib/aeMasterChat";
import { subscribeToQueryKeys } from "@/lib/aeQueryCacheSubscribe";
import { useAeServerSlots } from "@/lib/aeSlotsUsed";
import { syncAeAppBadge } from "@/lib/aeAppBadge";
import { aeCachedConversationRows, useAeBadgeCount } from "@/lib/aeBadgeScope";
import { AE_COUNT_PILL, AE_COUNT_PILL_ALERT, AE_COUNT_PILL_QUIET } from "@/lib/aeCountPill";
import { useLocation } from "@/lib/routing";
import { cn } from "@/lib/utils";
import { PrimaryNavLink } from "@/shell/PrimaryNavLink";

/**
 * Slots held: the server's count, else (until it first answers) the one across
 * every cached `["conversations", ...]` list, deduped by id.
 */
export function readAeSlotCount(queryClient: QueryClient): number {
  const server = readAeSlotsUsed(queryClient);
  if (server !== null) return server;
  return countAeSlots(
    aeCachedConversationRows(queryClient),
    readAeHelpersCount(queryClient),
    readAeMasterChatId(queryClient),
  );
}

/** Subscribes to the server count, list and helpers-count queries; the snapshot is a number, so React skips unchanged counts. */
export function useAeSlotCount(): number {
  const queryClient = useQueryClient();
  const subscribe = useCallback(
    (onChange: () => void) =>
      subscribeToQueryKeys(
        queryClient,
        [
          ["conversations"],
          AE_SLOTS_USED_QUERY_KEY,
          AE_HELPERS_COUNT_QUERY_KEY,
          AE_MASTER_CHAT_QUERY_KEY,
        ],
        onChange,
      ),
    [queryClient],
  );
  const read = useCallback(() => readAeSlotCount(queryClient), [queryClient]);
  return useSyncExternalStore(subscribe, read, read);
}

export interface AeSlotsPillProps {
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>) => void;
}

export function AeSlotsPill({ onNavigate }: AeSlotsPillProps) {
  useAeHelpersCount();
  useAeServerSlots();
  const count = useAeSlotCount();
  const badge = useAeBadgeCount();
  const limit = useAeSlotLimit();
  const full = count >= limit;
  const { pathname } = useLocation();
  // The sidebar is mounted on every page (open or not), so this row keeps the
  // installed app's icon badge in step with the badge scope's count.
  useEffect(() => syncAeAppBadge(badge), [badge]);
  return (
    <PrimaryNavLink
      to={AE_PARKING_LOT_PATH}
      label="Session Dashboard"
      icon={LayoutDashboardIcon}
      active={isAeDashboardPath(pathname)}
      onClick={onNavigate}
      componentId="sidebar.ae-slots"
      testId="ae-slots-pill"
      trailing={
        // The space keeps the link's accessible name reading "Session Dashboard n/3";
        // a bare text node in the flex row takes no room.
        <>
          {" "}
          <span
            data-testid="ae-slots-count"
            data-full={full ? "true" : "false"}
            className={cn(AE_COUNT_PILL, full ? AE_COUNT_PILL_ALERT : AE_COUNT_PILL_QUIET)}
          >
            {count}/{limit}
          </span>
        </>
      }
    />
  );
}
