import { beforeEach, describe, expect, it } from "vitest";
import {
  AE_STOPPED_HOLD_MS,
  aeMarkStoppedFixed,
  aeMarkStoppedSent,
  aeResetStoppedSent,
  aeStoppedFixedAt,
  aeStoppedHeldCount,
  aeStoppedPrune,
  aeStoppedSentAt,
} from "@/lib/aeStoppedSent";

const stopped = (session_id: string) => ({ kind: "stopped", session_id });

describe("a stopped row's held state", () => {
  beforeEach(() => aeResetStoppedSent());

  it("holds by chat until the hold ends, then drops the entry", () => {
    aeMarkStoppedSent("s1", 1_000);
    aeMarkStoppedFixed("s1", 2_000);
    expect(aeStoppedSentAt("s1", 1_000 + AE_STOPPED_HOLD_MS - 1)).toBe(1_000);
    expect(aeStoppedSentAt("s1", 1_000 + AE_STOPPED_HOLD_MS)).toBeNull();
    expect(aeStoppedFixedAt("s1", 2_000 + AE_STOPPED_HOLD_MS)).toBeNull();
    expect(aeStoppedHeldCount()).toBe(0);
  });

  it("forgets a chat whose stopped item left a full list, and keeps the rest", () => {
    aeMarkStoppedSent("s1");
    aeMarkStoppedFixed("s2");
    aeStoppedPrune({ items: [stopped("s2"), { kind: "decide", session_id: "s1" }], degraded: [] });
    expect(aeStoppedSentAt("s1")).toBeNull();
    expect(aeStoppedFixedAt("s2")).not.toBeNull();
    expect(aeStoppedHeldCount()).toBe(1);
  });

  it("clears nothing when the list's stopped part could not be read", () => {
    aeMarkStoppedSent("s1");
    aeStoppedPrune({ items: [], degraded: ["stopped"] });
    expect(aeStoppedSentAt("s1")).not.toBeNull();
  });
});
