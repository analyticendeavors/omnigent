// The credential request card in the chat (omnigent-ae, rewritten 2026-12-19 for Stage 4d). An
// agent filed a request with the off-box broker; this card says it waits there, with the same Ref
// the broker's pages show, and tells the owner to open the broker from his own bookmark. It has
// no link, host name, QR code or control that acts on the broker, on purpose: a link in a chat is
// what a misled agent could swap for a look-alike page. Its one button, Hide, only hides the card
// in this browser. Rules in AeCredential.css.

import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useEffect, useId, useRef, useState } from "react";
import {
  AE_ICON_PHONE,
  type AeCredentialEnded,
  type AeCredentialRequest,
  aeCredentialHiddenIds,
  aeCredentialHide,
  aeCredentialLeft,
  aeCredentialOpen,
  useAeCredentialRequests,
} from "@/lib/aeCredentialRequest";
import {
  AE_ICON_ALERT_CIRCLE,
  AE_ICON_CHECK,
  AE_ICON_CIRCLE_X,
  AE_ICON_CLOCK,
} from "@/lib/aePrIcons";
import { AE_ICON_LOCK } from "@/lib/aeSecretRequest";
import { AeTablerSvg } from "@/lib/aeTablerIcon";
import type { AeTablerIconNode } from "@/lib/aeTablerIconData";
import "../aeSecret/AeSecret.css";
import "./AeCredential.css";

/** The clock, read again every second while `active`, and at once when it turns active, so a
 *  card that starts counting later never shows a stale first second. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

export function AeCredentialCard({
  request,
  onHide,
}: {
  request: AeCredentialRequest;
  onHide: () => void;
}) {
  const barId = useId();
  const titleId = useId();
  const running = request.state === "running";
  const expiresAt = running ? null : request.expiresAt;
  const now = useNow(expiresAt !== null);
  return (
    <div className="ae-secret-box">
      <section
        className="ae-secret ae-cred"
        aria-labelledby={`${barId} ${titleId}`}
        tabIndex={-1}
        data-ae-credential={request.id}
        data-state={request.state}
        data-testid="ae-credential-card"
      >
        <div className="ae-secret-bar">
          <AeTablerSvg node={AE_ICON_LOCK} />
          <span id={barId}>
            {running ? "Running on the broker" : "Waiting for you on the broker"}
          </span>
          {expiresAt !== null && (
            <span className="ae-secret-when" data-testid="ae-credential-left">
              <AeTablerSvg node={AE_ICON_CLOCK} />
              {aeCredentialLeft(expiresAt, now)}
            </span>
          )}
        </div>
        <div className="ae-secret-in">
          <h3 id={titleId}>{request.title}</h3>
          <div className="ae-cred-refrow">
            <span className="ae-cred-ref">
              Ref <b>{request.ref}</b>
            </span>
            <span className="ae-cred-by">Filed by this chat</span>
          </div>
          {request.reason && (
            <div className="ae-cred-said" data-testid="ae-credential-reason">
              <span className="ae-cred-said-k">From the agent, not checked</span>
              <p>{request.reason}</p>
            </div>
          )}
          <p className="ae-cred-how">
            <AeTablerSvg node={AE_ICON_PHONE} />
            <span>
              Open the broker from your own bookmark, sign in, and find <b>Ref {request.ref}</b>.
              This card has no link on purpose.
            </span>
          </p>
          <div className="ae-cred-hide">
            <button
              type="button"
              className="ae-cred-quiet"
              title="Hide this card in this browser only. The request stays on the broker."
              onClick={onHide}
            >
              Hide
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

const ENDED: Record<AeCredentialEnded, { words: string; icon: AeTablerIconNode }> = {
  done: { words: "Done on the broker", icon: AE_ICON_CHECK },
  declined: { words: "Declined", icon: AE_ICON_CIRCLE_X },
  expired: { words: "Expired", icon: AE_ICON_CLOCK },
  failed: { words: "Did not finish", icon: AE_ICON_ALERT_CIRCLE },
  unknown: { words: "Unknown: check the broker page", icon: AE_ICON_ALERT_CIRCLE },
  void: { words: "Unknown: check the broker page", icon: AE_ICON_ALERT_CIRCLE },
};

/** How a request ended, as one quiet row. */
export function AeCredentialEndedRow({ request }: { request: AeCredentialRequest }) {
  const state = request.state as AeCredentialEnded;
  const { words, icon } = ENDED[state];
  return (
    <div
      className="ae-secret-ended ae-cred-ended"
      data-testid="ae-credential-ended"
      data-state={state}
    >
      <AeTablerSvg node={icon} />
      <span>
        {words}: <b>{request.title}</b>, Ref {request.ref}
      </span>
    </div>
  );
}

function Cards({ sessionId }: { sessionId: string }) {
  const requests = useAeCredentialRequests(sessionId);
  const [hidden, setHidden] = useState(aeCredentialHiddenIds);
  // Requests ended before this chat was opened stay out of the way; one that ends while it is
  // open keeps a quiet row so the owner sees what happened.
  const seenOpen = useRef(new Set<string>());
  for (const r of requests) if (aeCredentialOpen(r)) seenOpen.current.add(r.id);
  const shown = requests.filter(
    (r) => !hidden.has(r.id) && (aeCredentialOpen(r) || seenOpen.current.has(r.id)),
  );
  const newest = shown.findLast((r) => r.state === "waiting");
  const hide = (id: string) => {
    aeCredentialHide(id);
    setHidden((prev) => new Set(prev).add(id));
  };
  return (
    <>
      <span role="status" className="sr-only">
        {newest ? `Waiting for you on the broker: ${newest.title}, Ref ${newest.ref}` : ""}
      </span>
      {shown.map((r) =>
        aeCredentialOpen(r) ? (
          <AeCredentialCard key={r.id} request={r} onHide={() => hide(r.id)} />
        ) : (
          <AeCredentialEndedRow key={r.id} request={r} />
        ),
      )}
    </>
  );
}

/** A chat's credential requests, below the windowed transcript like the vault card. */
export function AeCredentialCards({ sessionId }: { sessionId: string | null | undefined }) {
  const client = useContext(QueryClientContext);
  return client && sessionId ? <Cards key={sessionId} sessionId={sessionId} /> : null;
}
