import { describe, expect, it } from "vitest";
import { CONTINUE_TURN_ERROR_CODES } from "@/components/blocks/StatusBlocks";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import {
  AE_CONTINUE_CODES,
  aeStoppedFixLine,
  aeStoppedParts,
  aeStoppedRetry,
} from "@/lib/aeStoppedRow";

const stopped = (over: Partial<AeWaitingItem>): AeWaitingItem => ({
  id: "stopped:s1",
  kind: "stopped",
  text: "Notes builder: stopped with an error",
  choices: [],
  pictures: [],
  session_id: "s1",
  session_title: "Notes builder",
  asked_at: 0,
  url: "/c/s1",
  ...over,
});

describe("a stopped row's cause and Retry", () => {
  it("keeps the continue codes equal to the error banner's", () => {
    expect([...AE_CONTINUE_CODES].sort()).toEqual([...CONTINUE_TURN_ERROR_CODES].sort());
  });

  it.each([
    ["transient_upstream_error", "model service error", "continue"],
    ["rate_limit_exceeded", "hit a rate limit", "continue"],
    ["runner_unavailable", "lost its runner", "resume"],
    ["native_turn_error", "stopped with an error", "resume"],
    ["context_length_exceeded", "ran out of context", null],
    ["budget_exhausted", "hit its budget", null],
  ])("code %s (%s) retries by %s", (code, reason, how) => {
    expect(aeStoppedRetry(stopped({ code, reason }))).toBe(how);
  });

  it("reads an older server's text, which has no code or reason", () => {
    const old = stopped({ text: "Notes builder: ran out of context" });
    expect(aeStoppedParts(old)).toEqual({ title: "Notes builder", cause: "ran out of context" });
    expect(aeStoppedRetry(old)).toBeNull();
    expect(aeStoppedRetry(stopped({ text: "Notes builder: hit a rate limit" }))).toBe("continue");
    expect(aeStoppedParts(stopped({ session_title: null, text: "Odd" }))).toEqual({
      title: "Odd",
      cause: "stopped with an error",
    });
  });

  it("asks for the root cause, naming and linking the chat", () => {
    expect(aeStoppedFixLine(stopped({ reason: "lost its runner" }))).toBe(
      'The chat "Notes builder" (/c/s1) stopped: lost its runner. Find the root cause of why it ' +
        "stopped, name it, and fix it.",
    );
  });
});
