// The credential approval card in the chat (omnigent-ae, 2026-12-17): an agent asks to run one
// action on one service account, and the owner approves one saved key for it. The key itself
// never reaches the page or the agent; the card sends only the chosen credential's id. Entering
// a new key is shown as not available, as the server refuses it. Rules in AeCredential.css.

import { QueryClientContext, useQueryClient } from "@tanstack/react-query";
import { useContext, useId, useRef, useState } from "react";
import { aeAgentLabel } from "@/components/aeSessionContext";
import { AE_ICON_ALERT_CIRCLE, AE_ICON_CHECK } from "@/lib/aePrIcons";
import {
  type AeCredentialEnded,
  type AeCredentialOption,
  type AeCredentialRequest,
  aeCredentialOpen,
  aeCredentialRefusedBeforeRun,
  approveAeCredential,
  declineAeCredential,
  reloadAeCredentialRequests,
  useAeCredentialRequests,
} from "@/lib/aeCredentialRequest";
import { AE_ICON_INFO, AE_ICON_KEY, AE_ICON_LOCK } from "@/lib/aeSecretRequest";
import { AeTablerSvg } from "@/lib/aeTablerIcon";
import { ApiError } from "@/lib/sessionsApi";
import { useChatStore } from "@/store/chatStore";
import "../aeSecret/AeSecret.css";
import "./AeCredential.css";

const LOST = "The connection was lost. Not sure it ran; it will not run twice.";
const NEW_KEY_OFF =
  "Not available yet: new keys are added only once the isolated key service is set up.";

/** "Claude" for every Claude harness, else the agent's own name. */
function agentName(harness: string | null): string {
  const label = aeAgentLabel(harness);
  return label?.startsWith("Claude ") ? "Claude" : (label ?? "The agent");
}

function Scope({ request }: { request: AeCredentialRequest }) {
  return (
    <dl className="ae-cred-scope">
      <div>
        <dt>Service</dt>
        <dd>{request.service}</dd>
      </div>
      <div>
        <dt>Account</dt>
        <dd>{request.account}</dd>
      </div>
      <div>
        <dt>Action</dt>
        <dd>{request.operation}</dd>
      </div>
    </dl>
  );
}

function Chip({ option }: { option: AeCredentialOption }) {
  return (
    <div className="ae-cred-chip" data-ready={option.ready ? "" : undefined}>
      <AeTablerSvg node={AE_ICON_KEY} />
      <div>
        <b>{option.label}</b>
        <span>Saved key, exact match</span>
      </div>
      {option.ready ? (
        <span className="ae-cred-pill" data-tone="ok">
          <AeTablerSvg node={AE_ICON_CHECK} />
          Matched
        </span>
      ) : (
        <span className="ae-cred-pill" data-tone="warn">
          <AeTablerSvg node={AE_ICON_ALERT_CIRCLE} />
          Not set up
        </span>
      )}
    </div>
  );
}

function unreadyWords(service: string, option: AeCredentialOption): string {
  return option.unreadyReason === "not eligible"
    ? "This saved key is turned off for this action, so it cannot be used."
    : `${service} is not connected yet, so no key can be used. Approve turns on once the service is set up.`;
}

export function AeCredentialCard({
  request,
  sessionId,
}: {
  request: AeCredentialRequest;
  sessionId: string;
}) {
  const queryClient = useQueryClient();
  const agent = agentName(useChatStore((s) => s.sessionHarness));
  const titleId = useId();
  const noteId = useId();
  const errorId = useId();
  const pickId = useId();
  const matched = request.match === "matched";
  const [chosen, setChosen] = useState<string | null>(matched ? request.matchedId : null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<"approve" | "decline" | null>(null);
  /** Set in the same tick as the press, so a second one cannot send before the next render. */
  const sending = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const running = busy === "approve" || request.state === "executing";
  const locked = busy !== null || request.state !== "open";
  // Only a candidate the server listed for this request can be sent.
  const pick = request.options.find((o) => o.id === chosen) ?? null;
  const single = matched ? request.options.find((o) => o.id === request.matchedId) : undefined;
  const canApprove = !locked && pick !== null && pick.ready;
  const settled = request.match === "missing" || (single !== undefined && !single.ready);

  const answer = async (kind: "approve" | "decline") => {
    if (sending.current || locked) return;
    if (kind === "approve" && !canApprove) return;
    sending.current = true;
    setBusy(kind);
    setError(null);
    try {
      if (kind === "approve") await approveAeCredential(request.id, pick!.id);
      else await declineAeCredential(request.id);
    } catch (caught) {
      setError(
        caught instanceof ApiError && aeCredentialRefusedBeforeRun(caught.status, caught.code)
          ? caught.message
          : kind === "approve"
            ? LOST
            : "The connection was lost. Not sure the request was closed.",
      );
    }
    await reloadAeCredentialRequests(queryClient, sessionId);
    sending.current = false;
    setBusy(null);
  };

  const radios = (
    <fieldset className="ae-cred-pick" id={pickId} disabled={locked}>
      <legend>
        {matched ? "Saved keys that fit" : `${request.options.length} saved keys fit. Choose one.`}
      </legend>
      {request.options.map((o) => (
        <label key={o.id} className="ae-cred-opt">
          <input
            type="radio"
            name={`${pickId}-key`}
            value={o.id}
            checked={chosen === o.id}
            onChange={() => {
              setChosen(o.id);
              setError(null);
            }}
          />
          <div>
            <b>{o.label}</b>
            <span>{o.ready ? "Saved key" : "Saved key, not set up yet"}</span>
          </div>
        </label>
      ))}
      {matched && <p className="ae-cred-sub">No other saved key fits this account and action.</p>}
    </fieldset>
  );

  return (
    <div className="ae-secret-box">
      <section
        className="ae-secret ae-cred"
        aria-labelledby={titleId}
        aria-busy={running || undefined}
        tabIndex={-1}
        data-ae-credential={request.id}
        data-state={request.state}
        data-match={request.match}
        data-testid="ae-credential-card"
      >
        <div className="ae-secret-bar">
          <AeTablerSvg node={AE_ICON_KEY} />
          <span id={titleId}>
            Approve a credential
            <span className="sr-only">
              {`: ${request.operation} in ${request.service} as ${request.account}`}
            </span>
          </span>
        </div>
        <div className="ae-secret-in">
          <Scope request={request} />
          {request.reason && (
            <p className="ae-secret-why">
              <b>{agent} says:</b> {request.reason}
            </p>
          )}
          {request.match === "missing" ? (
            <>
              <div className="ae-cred-chip" data-none="">
                <AeTablerSvg node={AE_ICON_ALERT_CIRCLE} />
                <div>
                  <b>No saved key for this account and action</b>
                  <span>Nothing to approve yet.</span>
                </div>
              </div>
              <div className="ae-cred-off">
                <AeTablerSvg node={AE_ICON_LOCK} />
                <div>
                  <b>Enter new key</b>
                  <span>{NEW_KEY_OFF}</span>
                </div>
              </div>
            </>
          ) : matched && single ? (
            <>
              <Chip option={single} />
              {!single.ready && (
                <p className="ae-cred-reason">{unreadyWords(request.service, single)}</p>
              )}
              {picking && radios}
            </>
          ) : (
            <>
              {radios}
              {pick && !pick.ready && (
                <p className="ae-cred-reason">{unreadyWords(request.service, pick)}</p>
              )}
            </>
          )}
          {error && (
            <p id={errorId} role="alert" className="ae-secret-error">
              {error}
            </p>
          )}
          <p id={noteId} className="ae-secret-note">
            <AeTablerSvg node={AE_ICON_INFO} />
            <span>The agent never sees the key. Approve lets it run this one action, once.</span>
          </p>
          <div className="ae-secret-buttons">
            <button
              type="button"
              className="ae-secret-go"
              disabled={!canApprove}
              aria-describedby={error ? `${errorId} ${noteId}` : noteId}
              onClick={() => void answer("approve")}
            >
              {running && <i className="ae-cred-spin" aria-hidden="true" />}
              {running ? "Running once" : "Approve once"}
            </button>
            <button
              type="button"
              className="ae-secret-no"
              disabled={locked}
              onClick={() => void answer("decline")}
            >
              {settled ? "Decline" : "Not now"}
            </button>
          </div>
          {!settled && (
            <div className="ae-cred-alts">
              {matched && (
                <>
                  <button
                    type="button"
                    className="ae-cred-link"
                    aria-expanded={picking}
                    aria-controls={pickId}
                    disabled={locked}
                    onClick={() => setPicking((v) => !v)}
                  >
                    Choose saved key
                  </button>
                  <span className="ae-cred-dot" aria-hidden="true" />
                </>
              )}
              <span className="ae-cred-offlink">Enter new key (not available yet)</span>
            </div>
          )}
          <span role="status" className="sr-only">
            {running ? `Running ${request.operation} in ${request.service} once.` : ""}
          </span>
        </div>
      </section>
    </div>
  );
}

const ENDED: Record<AeCredentialEnded, (r: AeCredentialRequest) => string> = {
  done: (r) => `Approved ${r.operation} in ${r.service} as ${r.account}. It ran once.`,
  failed: (r) => `${r.operation} in ${r.service} did not run. It will not be retried.`,
  unknown: (r) =>
    `Not sure ${r.operation} in ${r.service} ran. It will not be retried; check ${r.service} before asking again.`,
  declined: (r) => `${r.operation} in ${r.service}: not now.`,
  expired: (r) => `${r.operation} in ${r.service}: the request expired.`,
};

/** How a request ended, as one quiet row. */
export function AeCredentialEndedRow({ request }: { request: AeCredentialRequest }) {
  const state = request.state as AeCredentialEnded;
  return (
    <div className="ae-secret-ended" data-testid="ae-credential-ended" data-state={state}>
      <AeTablerSvg node={state === "done" ? AE_ICON_CHECK : AE_ICON_KEY} />
      <span>{ENDED[state](request)}</span>
    </div>
  );
}

function Cards({ sessionId }: { sessionId: string }) {
  const requests = useAeCredentialRequests(sessionId);
  // Requests ended before this chat was opened stay out of the way; one that ends while it is
  // open keeps a quiet row so the owner sees what happened.
  const seenOpen = useRef(new Set<string>());
  for (const r of requests) if (aeCredentialOpen(r)) seenOpen.current.add(r.id);
  const shown = requests.filter((r) => aeCredentialOpen(r) || seenOpen.current.has(r.id));
  const newest = shown.findLast(aeCredentialOpen);
  return (
    <>
      <span role="status" className="sr-only">
        {newest ? `Approval asked: ${newest.operation} in ${newest.service}` : ""}
      </span>
      {shown.map((r) =>
        aeCredentialOpen(r) ? (
          <AeCredentialCard key={r.id} request={r} sessionId={sessionId} />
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
