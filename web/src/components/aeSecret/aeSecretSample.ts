// Made-up secret requests for the story and the tests. No value here is, or looks like, a key.

import type { AeWaitingItem } from "@/lib/aeWaitingCards";

export const AE_SECRET_SAMPLE_SESSION = "conv_secret_sample";
export const AE_SECRET_SAMPLE_ID = "req-sample-1";
/** Apr 23 and Dec 16 2026, 4:52 PM, in the reader's own time zone. */
const SAVED_AT = new Date(2026, 3, 23, 9, 0).getTime() / 1000;
export const AE_SECRET_SAMPLE_ASKED_AT = new Date(2026, 11, 16, 16, 52).getTime() / 1000;
export const AE_SECRET_SAMPLE_VALUE = "not-a-real-key-only-words-for-a-test";

/** One wire row: a key that replaces the one saved on Apr 23. */
export function aeSecretSample(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: AE_SECRET_SAMPLE_ID,
    name: "smartlead-api-key",
    reason: "SmartLead turned off the old key, so three workflows fail.",
    state: "open",
    replaces: { updated_at: SAVED_AT },
    asked_at: AE_SECRET_SAMPLE_ASKED_AT,
    ended_at: null,
    error: null,
    ...over,
  };
}

export function aeSecretSampleItem(over: Partial<AeWaitingItem> = {}): AeWaitingItem {
  return {
    id: `secret:${AE_SECRET_SAMPLE_ID}`,
    kind: "secret",
    text: "Paste smartlead-api-key",
    choices: [],
    choice_details: [],
    session_id: AE_SECRET_SAMPLE_SESSION,
    session_title: "Outbound issue 2288",
    asked_at: AE_SECRET_SAMPLE_ASKED_AT,
    url: `/c/${AE_SECRET_SAMPLE_SESSION}`,
    ...over,
  } as AeWaitingItem;
}
