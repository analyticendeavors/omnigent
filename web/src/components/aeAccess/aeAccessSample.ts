// Made-up access requests for the story and the tests. Every name here is an example.

import type { AeWaitingItem } from "@/lib/aeWaitingCards";

export const AE_ACCESS_SAMPLE_SESSION = "conv_access_sample";
export const AE_ACCESS_SAMPLE_ID = "acc-sample-1";
/** Dec 24 2026, 4:52 PM, in the reader's own time zone. */
export const AE_ACCESS_SAMPLE_NOW = new Date(2026, 11, 24, 16, 52).getTime() / 1000;
const NOW = AE_ACCESS_SAMPLE_NOW;

const JOBS: Record<string, Record<string, unknown>> = {
  store_key: {
    reason: "the new HubSpot key is in your main vault, the website still uses the old one.",
    secret: "example-access-token",
    source_label: "main vault",
    target_label: "the website's vault",
    source_updated_at: NOW - 3_600,
  },
  set_limit: {
    reason: "yesterday's event filled the 200 bookings a day, so visitors got an error.",
    setting: "EXAMPLE_LIMIT",
    setting_label: "Bookings a day",
    old_value: "200",
    default_value: 200,
    new_value: 300,
  },
  restart: {
    reason: "the booking page hangs, a restart should clear it. It may take two tries.",
  },
};

/** One wire row, open and asked just now. */
export function aeAccessSample(
  job: "store_key" | "set_limit" | "restart" = "store_key",
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: AE_ACCESS_SAMPLE_ID,
    job,
    state: "open",
    asked_at: NOW,
    closes_at: NOW + 86_400,
    ended_at: null,
    error: null,
    code: null,
    app: "example-app",
    app_label: "the website app",
    secret: null,
    source_label: null,
    target_label: null,
    source_updated_at: null,
    setting: null,
    setting_label: null,
    old_value: null,
    default_value: null,
    new_value: null,
    max_minutes: 60,
    max_restarts: 5,
    window: null,
    steps: [],
    ...JOBS[job],
    ...over,
  };
}

/** An open restart window with 47:12 left and one restart used. */
export const aeAccessSampleWindow = (over: Record<string, unknown> = {}) => ({
  opened_at: NOW + 2_832 - 3_600,
  expires_at: NOW + 2_832,
  ended_at: null,
  ended_by: null,
  restarts: 1,
  ...over,
});

export function aeAccessSampleItem(over: Partial<AeWaitingItem> = {}): AeWaitingItem {
  return {
    id: `access:${AE_ACCESS_SAMPLE_ID}`,
    kind: "access",
    text: "Store example-access-token in the website's vault",
    choices: [],
    choice_details: [],
    session_id: AE_ACCESS_SAMPLE_SESSION,
    session_title: "Website booking page",
    asked_at: NOW,
    url: `/c/${AE_ACCESS_SAMPLE_SESSION}`,
    ...over,
  } as AeWaitingItem;
}
