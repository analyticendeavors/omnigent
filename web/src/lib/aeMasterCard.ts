// The master chat's question card (omnigent-ae, 2026-11-29). The server builds the whole pop-up,
// card data included, and records a pick only when the pending pop-up's message and schema equal
// the ones it built (`ae_omni_policies.owner_confirm`). So the data read here is the server's
// own, and this parser still refuses anything that is not exactly its shape: a pop-up from
// another tool server that borrows the key must not borrow the look, and a card whose parts
// disagree must not be drawn at all. `null` means "draw today's plain card".
//
// Kept out of the component files (the thin-fork rule): a constant two files share lives here.

import { useContext, useSyncExternalStore } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { isSessionPath } from "@/lib/aeSessionLinks";
import { readAeMasterChatId } from "@/lib/aeMasterChat";

/** The key of the card's data inside the pop-up's `requestedSchema`. */
export const AE_CARD_KEY = "x-ae-card";
/** The one field the pop-up carries. */
export const AE_CARD_FIELD = "choice";
/** The words a recommended choice's value ends with; the tile shows a tag instead. */
export const AE_RECOMMENDS_SUFFIX = " (the session recommends)";
export const AE_CARD_MAX_CHOICES = 4;
/** Progress pips are drawn for up to this many questions. */
export const AE_CARD_MAX_PIPS = 12;

const CAPS = {
  title: 80,
  topic: 80,
  question: 400,
  label: 120,
  means: 200,
  quote: 240,
  footer: 40,
  waited: 40,
  ref: 8,
  value: 200,
} as const;

export interface AeCardChoice {
  value: string;
  n: number;
  label: string;
  means: string | null;
  recommended: boolean;
}

export interface AeQuestionCardData {
  ref: string;
  position: number;
  total: number;
  session: { id: string; title: string };
  waited: string;
  topic: string | null;
  quote: string | null;
  question: string;
  choices: AeCardChoice[];
  skip: { value: string; label: string };
  stop: { value: string; label: string };
}

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The object when it has exactly these keys (required ones and any of the optional), else null. */
function exact(value: unknown, required: string[], optional: string[] = []): Obj | null {
  if (!isObj(value)) return null;
  const allowed = new Set([...required, ...optional]);
  if (Object.keys(value).some((key) => !allowed.has(key))) return null;
  return required.every((key) => key in value) ? value : null;
}

/** A string of 1 to `cap` characters (code points, as the server counts them), else null. */
function text(value: unknown, cap: number): string | null {
  if (typeof value !== "string" || value === "") return null;
  return Array.from(value).length <= cap ? value : null;
}

function whole(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function parseChoice(raw: unknown, index: number): AeCardChoice | null {
  const c = exact(raw, ["value", "n", "label", "recommended"], ["means"]);
  if (!c) return null;
  const value = text(c.value, CAPS.value);
  const label = text(c.label, CAPS.label);
  const n = whole(c.n);
  if (!value || !label || n !== index + 1 || typeof c.recommended !== "boolean") return null;
  if (value !== `${n}. ${label}${c.recommended ? AE_RECOMMENDS_SUFFIX : ""}`) return null;
  let means: string | null = null;
  if ("means" in c) {
    means = text(c.means, CAPS.means);
    if (means === null) return null;
  }
  return { value, n, label, means, recommended: c.recommended };
}

function parseFooter(raw: unknown): { value: string; label: string } | null {
  const f = exact(raw, ["value", "label"]);
  const value = f && text(f.value, CAPS.value);
  const label = f && text(f.label, CAPS.footer);
  return value && label ? { value, label } : null;
}

/**
 * The question card in a pop-up's `requestedSchema`, or null unless every rule holds: the
 * version, kind and field types; position within total; a session id the app links to; one to
 * four choices whose numbers, labels and values agree with the schema's own enum; at most one
 * recommended; Skip and Stop as the last two enum values; every string within its cap; no
 * unknown key.
 */
export function aeMasterCardOf(
  requestedSchema: Record<string, unknown> | null | undefined,
): AeQuestionCardData | null {
  if (!requestedSchema || !(AE_CARD_KEY in requestedSchema)) return null;
  const card = exact(
    requestedSchema[AE_CARD_KEY],
    [
      "v",
      "kind",
      "ref",
      "position",
      "total",
      "session",
      "waited",
      "question",
      "choices",
      "skip",
      "stop",
    ],
    ["topic", "quote"],
  );
  if (!card || card.v !== 1 || card.kind !== "question") return null;
  const ref = text(card.ref, CAPS.ref);
  const position = whole(card.position);
  const total = whole(card.total);
  const waited = text(card.waited, CAPS.waited);
  const question = text(card.question, CAPS.question);
  if (!ref || position === null || total === null || !waited || !question) return null;
  if (position < 1 || position > total) return null;
  const session = exact(card.session, ["id", "title"]);
  const sessionId = session && text(session.id, 64);
  const title = session && text(session.title, CAPS.title);
  if (!sessionId || !title || !isSessionPath(`/c/${sessionId}`)) return null;
  let topic: string | null = null;
  if ("topic" in card && (topic = text(card.topic, CAPS.topic)) === null) return null;
  let quote: string | null = null;
  if ("quote" in card && (quote = text(card.quote, CAPS.quote)) === null) return null;
  if (!Array.isArray(card.choices)) return null;
  if (card.choices.length < 1 || card.choices.length > AE_CARD_MAX_CHOICES) return null;
  const choices: AeCardChoice[] = [];
  for (const [i, raw] of card.choices.entries()) {
    const choice = parseChoice(raw, i);
    if (!choice) return null;
    choices.push(choice);
  }
  if (choices.filter((c) => c.recommended).length > 1) return null;
  const skip = parseFooter(card.skip);
  const stop = parseFooter(card.stop);
  if (!skip || !stop) return null;
  // The schema the pop-up itself offers must list exactly these values, in this order.
  const props = requestedSchema.properties;
  const field = isObj(props) ? props[AE_CARD_FIELD] : null;
  const offered = isObj(field) && field.type === "string" ? field.enum : null;
  const expected = [...choices.map((c) => c.value), skip.value, stop.value];
  if (!Array.isArray(offered) || offered.length !== expected.length) return null;
  if (!expected.every((value, i) => offered[i] === value)) return null;
  return {
    ref,
    position,
    total,
    session: { id: sessionId, title },
    waited,
    topic,
    quote,
    question,
    choices,
    skip,
    stop,
  };
}

export type AeAnsweredKind = "pick" | "skip" | "stop" | "dismissed" | "expired" | "elsewhere";

/**
 * What an answered card says, never that anything was sent or delivered (only the server's
 * delivery knows that). `kind` tells the card whether anybody actually picked a choice.
 */
export function aeAnsweredLine(
  card: AeQuestionCardData,
  response: { action: string; reason?: string; content?: Record<string, unknown> | null },
): { text: string; kind: AeAnsweredKind } {
  if (response.action === "decline" || response.action === "cancel")
    return { text: "Dismissed", kind: "dismissed" };
  if (response.action === "auto_resolved")
    return response.reason === "unanswered"
      ? { text: "Expired, not answered", kind: "expired" }
      : { text: "Closed elsewhere", kind: "elsewhere" };
  const picked = response.content?.[AE_CARD_FIELD];
  if (picked === card.skip.value) return { text: "Skipped", kind: "skip" };
  if (picked === card.stop.value) return { text: "Stopped here", kind: "stop" };
  const choice = card.choices.find((c) => c.value === picked);
  return choice
    ? { text: `You picked "${choice.label}"`, kind: "pick" }
    : { text: "Closed elsewhere", kind: "elsewhere" };
}

/**
 * The master chat's id from the query cache, or null with no cache (a test, a bare page). It
 * follows the cache the sidebar row fills and never fetches; unlike `useAeMasterChatId` it does
 * not need a provider, because cards render in places without one.
 */
export function useAeMasterChatIdIfCached(): string | null {
  const client = useContext(QueryClientContext);
  return useSyncExternalStore(
    (notify) => (client ? client.getQueryCache().subscribe(notify) : () => {}),
    () => (client ? readAeMasterChatId(client) : null),
    () => null,
  );
}

/**
 * The card to draw for this pop-up, or null for today's plain card. It draws only for a pop-up
 * that belongs to the owner's registered master chat (the card's own conversation is the one the
 * server registered) and never for a prompt mirrored from another session. Anywhere else the
 * same data is just a pop-up another tool server made.
 */
export function useAeMasterCard(
  requestedSchema: Record<string, unknown> | null | undefined,
  conversationId: string | null | undefined,
  mirrored: boolean,
): AeQuestionCardData | null {
  const masterId = useAeMasterChatIdIfCached();
  if (mirrored || !conversationId || conversationId !== masterId) return null;
  return aeMasterCardOf(requestedSchema);
}
