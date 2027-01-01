// A web address that opens one item of an extension page (omnigent-ae patch, 2027-01-01).
//
// An extension page runs in a frame and cannot see its address. `?open=<id>` on the
// page's address is sent to it as the host event `navigation.open`, at start and again
// when the address changes while the page is open. Once sent, the parameter leaves the
// address by a replace, so reload and Back do not open the item again. The id comes from
// a link anyone can write, so only a short plain one passes; any other is dropped.

import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { useSearchParams } from "@/lib/routing";

const OPEN_TARGET = /^[A-Za-z0-9:_.-]{1,200}$/;

/** *events* with the address's `?open=` added, and what to call once they were sent. */
export function useAeOpenTarget(events: Readonly<Record<string, unknown>>): {
  events: Readonly<Record<string, unknown>>;
  onEventsSent: () => void;
} {
  const [params, setParams] = useSearchParams();
  const open = params.get("open");
  const setParamsRef = useRef(setParams);
  // A layout effect: it runs before the child effect that calls onEventsSent, so the replace
  // starts from the address as it is now, not as it was at the link before.
  useLayoutEffect(() => {
    setParamsRef.current = setParams;
  }, [setParams]);
  // A new object for a dropped id too: it is then sent without it, and the address is cleaned.
  const withOpen = useMemo(
    () => ({
      ...events,
      ...(open !== null && OPEN_TARGET.test(open) ? { "navigation.open": open } : {}),
    }),
    [events, open],
  );
  const onEventsSent = useCallback(() => {
    if (open === null) return;
    setParamsRef.current(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("open");
        return next;
      },
      { replace: true },
    );
  }, [open]);
  return { events: withOpen, onEventsSent };
}
