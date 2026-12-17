// The vault card in the chat (omnigent-ae, 2026-12-16): the owner pastes a key an agent asked
// for and it goes to the vault in one request. The typed value is only ever in the input element
// itself: the field is uncontrolled, so React keeps no copy and writes no `value` attribute, and
// this component's state holds just its length. Rules in AeSecret.css.

import { QueryClientContext, useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { aeAgentLabel } from "@/components/aeSessionContext";
import { AE_ICON_CHEVRON_RIGHT } from "@/lib/aeAgentsIcons";
import { AE_ICON_CHECK } from "@/lib/aePrIcons";
import { aeClock } from "@/lib/aeProgress";
import {
  AE_ICON_INFO,
  AE_ICON_KEY,
  AE_ICON_LOCK,
  AE_SECRET_ENDED,
  type AeSecretEnded,
  type AeSecretRequest,
  aeIsSecretResultOf,
  aeSecretCardMounted,
  aeSecretDay,
  aeSecretJustEnded,
  aeSecretOpen,
  declineAeSecret,
  reloadAeSecretRequests,
  saveAeSecret,
  useAeSecretRequests,
} from "@/lib/aeSecretRequest";
import { AeTablerSvg } from "@/lib/aeTablerIcon";
import { isImeCompositionKeyEvent } from "@/lib/ime";
import { ApiError } from "@/lib/sessionsApi";
import { useChatStore } from "@/store/chatStore";
import "./AeSecret.css";

/** How long the red "Tap again" stands before it goes back. */
export const AE_SECRET_ARM_MS = 5_000;
/** A second press sooner than this is the same double click, not a second decision. */
export const AE_SECRET_DOUBLE_MS = 350;

/** Failures after which the typed key is still the right one to send. */
const KEEPS_VALUE = new Set(["confirm_replace", "changed", "not_reachable"]);
const LOST = "The connection was lost. Not sure it was stored.";
const LOST_OPEN =
  "The connection was lost and this request is still open. Check the key, then save it again.";

/** "Claude" for every Claude harness, else the agent's own name. */
function agentName(harness: string | null): string {
  const label = aeAgentLabel(harness);
  return label?.startsWith("Claude ") ? "Claude" : (label ?? "The agent");
}

function Tile({ who, what }: { who: string; what: string }) {
  return (
    <div className="ae-secret-tile">
      <b>{who}</b>
      <span>{what}</span>
    </div>
  );
}

export function AeSecretCard({
  request,
  sessionId,
}: {
  request: AeSecretRequest;
  sessionId: string;
}) {
  const queryClient = useQueryClient();
  const agent = agentName(useChatStore((s) => s.sessionHarness));
  // What the card showed is what it sends, whatever a newer list says.
  const [{ id, name }] = useState(request);
  const titleId = useId();
  const noteId = useId();
  const errorId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [length, setLength] = useState(0);
  const [busy, setBusy] = useState<"save" | "decline" | null>(null);
  /** Set in the same tick as the press, so a second one cannot send before the next render. */
  const sending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  /** The server said the name is taken, even if the list does not say so yet. */
  const [taken, setTaken] = useState(false);
  const [armed, setArmed] = useState(false);
  const armedAt = useRef(0);

  const replacing = taken || request.replaces !== null;
  const saved = request.replaces?.updatedAt ?? null;
  const locked = busy !== null || request.state === "saving";
  const saving = busy === "save" || request.state === "saving";

  const clear = useCallback(() => {
    if (field.current) field.current.value = "";
    setLength(0);
    setArmed(false);
  }, []);

  // The element can outlive the card in a detached tree, so it is emptied as the card goes.
  useLayoutEffect(() => {
    const el = field.current;
    return () => {
      if (el) el.value = "";
    };
  }, []);
  useEffect(() => aeSecretCardMounted(id), [id]);

  // Someone else's save, or the server's own: what is typed here has no request to go to.
  useEffect(() => {
    if (!busy && request.state !== "open") clear();
  }, [busy, request.state, clear]);

  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), AE_SECRET_ARM_MS);
    return () => window.clearTimeout(timer);
  }, [armed]);
  // The first tap was about the key that stood there then.
  useEffect(() => setArmed(false), [saved, replacing]);

  const save = async () => {
    const value = field.current?.value ?? "";
    sending.current = true;
    setBusy("save");
    setError(null);
    setArmed(false);
    let failed: unknown = null;
    try {
      await saveAeSecret({ id, name }, value, replacing);
    } catch (caught) {
      failed = caught ?? true;
    }
    const code = failed instanceof ApiError ? failed.code : null;
    // No answer, or a proxy's error page instead of one: the key may or may not have arrived.
    const lost = failed !== null && !code && !(failed instanceof ApiError && failed.status < 500);
    if (!lost && !(code && KEEPS_VALUE.has(code))) clear();
    if (code === "confirm_replace") setTaken(true);
    if (failed) setError(lost ? LOST : (failed as ApiError).message);
    const list = await reloadAeSecretRequests(queryClient, sessionId);
    if (lost && list?.find((r) => r.id === id)?.state === "open") setError(LOST_OPEN);
    sending.current = false;
    setBusy(null);
    if (failed) field.current?.focus();
  };

  const press = () => {
    if (sending.current || locked || !field.current?.value) return;
    if (!replacing) return void save();
    if (!armed) {
      armedAt.current = Date.now();
      setArmed(true);
    } else if (Date.now() - armedAt.current >= AE_SECRET_DOUBLE_MS) void save();
  };

  const decline = async () => {
    if (sending.current || locked) return;
    sending.current = true;
    clear();
    setBusy("decline");
    setError(null);
    try {
      await declineAeSecret(id);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "The connection was lost. Not sure the request was closed.",
      );
    }
    await reloadAeSecretRequests(queryClient, sessionId);
    sending.current = false;
    setBusy(null);
  };

  return (
    <div className="ae-secret-box">
      <section
        className="ae-secret"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-ae-secret={id}
        data-state={request.state}
        data-testid="ae-secret-card"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setArmed(false);
        }}
      >
        <div className="ae-secret-bar">
          <AeTablerSvg node={AE_ICON_KEY} />
          <span>Key for the vault</span>
          <span className="ae-secret-when">asked {aeClock(request.askedAt)}</span>
        </div>
        <div className="ae-secret-in">
          <h3 id={titleId}>
            <span className="sr-only">Key for the vault: </span>
            <code>{name}</code>
          </h3>
          {request.reason && (
            <p className="ae-secret-why">
              <b>{agent} says:</b> {request.reason}
            </p>
          )}
          <div className="ae-secret-path">
            <Tile who="You" what="paste it once" />
            <AeTablerSvg node={AE_ICON_CHEVRON_RIGHT} />
            <Tile
              who="Vault"
              what={
                !replacing
                  ? "new key"
                  : saved === null
                    ? "replaces the saved key"
                    : `replaces ${aeSecretDay(saved)}`
              }
            />
            <AeTablerSvg node={AE_ICON_CHEVRON_RIGHT} />
            <Tile who="Every agent" what="can use it" />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="ae-secret-field" data-locked={locked ? "" : undefined}>
              <AeTablerSvg node={AE_ICON_LOCK} />
              <input
                ref={field}
                type="password"
                placeholder="Paste the key here"
                aria-label={`Key for ${name}`}
                aria-describedby={error ? `${errorId} ${noteId}` : noteId}
                aria-invalid={error ? true : undefined}
                readOnly={locked}
                // Off for the browser; the rest are the opt-outs 1Password, LastPass, Bitwarden,
                // Dashlane and Proton Pass read. No form and no `name`, so nothing is submitted.
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                data-1p-ignore=""
                data-lpignore="true"
                data-bwignore=""
                data-form-type="other"
                data-protonpass-ignore="true"
                onChange={(event) => {
                  setLength(event.target.value.length);
                  setArmed(false);
                  setError(null);
                }}
                // The page's own paste and drop handlers fill the composer; this one stays here.
                onPaste={(event) => event.stopPropagation()}
                onDrop={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                  // While an input method is composing, Enter only accepts its text.
                  if (event.key !== "Enter" || isImeCompositionKeyEvent(event)) return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (!event.repeat) press();
                }}
                data-testid="ae-secret-field"
              />
              {length > 0 && (
                <em>
                  {length} {length === 1 ? "character" : "characters"}
                </em>
              )}
            </label>
            {error && (
              <p id={errorId} role="alert" className="ae-secret-error">
                {error}
              </p>
            )}
          </div>
          <p id={noteId} className="ae-secret-note">
            <AeTablerSvg node={AE_ICON_INFO} />
            <span>This chat never sees it. Never paste an owner or admin key.</span>
          </p>
          <div className="ae-secret-buttons">
            <button
              type="button"
              className="ae-secret-go"
              data-armed={armed ? "" : undefined}
              disabled={locked || length === 0}
              onClick={press}
            >
              {saving
                ? "Saving"
                : armed
                  ? "Tap again to replace"
                  : replacing
                    ? `Replace ${name}`
                    : "Save to vault"}
            </button>
            <button
              type="button"
              className="ae-secret-no"
              disabled={locked}
              onClick={() => void decline()}
            >
              Not now
            </button>
          </div>
          <span role="status" className="sr-only">
            {armed ? `Press again to replace ${name}.` : saving ? `Saving ${name}.` : ""}
          </span>
        </div>
      </section>
    </div>
  );
}

/** How a request ended, as one quiet row. */
export function AeSecretEndedRow({ name, state }: { name: string; state: AeSecretEnded }) {
  const words = AE_SECRET_ENDED[state];
  return (
    <div className="ae-secret-ended" data-testid="ae-secret-ended" data-state={state}>
      <AeTablerSvg node={state === "stored" ? AE_ICON_CHECK : AE_ICON_KEY} />
      <span>
        {words.before}
        <b>{name}</b>
        {words.after}
      </span>
    </div>
  );
}

function Cards({ sessionId }: { sessionId: string }) {
  const requests = useAeSecretRequests(sessionId);
  // The ids whose posted line the chat already holds, as one string so streaming does not redraw.
  const told = useChatStore((s) =>
    requests
      .filter(
        (r) =>
          !aeSecretOpen(r) &&
          s.blocks.some(
            (b) =>
              b.type === "user_message" &&
              b.content.some((c) => c.type === "input_text" && aeIsSecretResultOf(c.text, r.id)),
          ),
      )
      .map((r) => r.id)
      .join(" "),
  ).split(" ");
  const shown = requests
    .filter((r) => aeSecretOpen(r) || (aeSecretJustEnded(r) && !told.includes(r.id)))
    .sort((a, b) => a.askedAt - b.askedAt);
  const newest = shown.findLast(aeSecretOpen);
  return (
    <>
      <span role="status" className="sr-only">
        {newest ? `A key is asked for: ${newest.name}` : ""}
      </span>
      {shown.map((r) =>
        aeSecretOpen(r) ? (
          <AeSecretCard key={r.id} request={r} sessionId={sessionId} />
        ) : (
          <AeSecretEndedRow key={r.id} name={r.name} state={r.state as AeSecretEnded} />
        ),
      )}
    </>
  );
}

/**
 * A chat's requests, below the windowed transcript: a row that scrolls out of that list is
 * unmounted, and a half-typed key would go with it.
 */
export function AeSecretCards({ sessionId }: { sessionId: string | null | undefined }) {
  const client = useContext(QueryClientContext);
  // The key empties every field when the chat changes.
  return client && sessionId ? <Cards key={sessionId} sessionId={sessionId} /> : null;
}
