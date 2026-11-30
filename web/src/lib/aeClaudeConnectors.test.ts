import { describe, expect, it } from "vitest";
import { isClaudeAiConnector } from "./aeClaudeConnectors";

describe("isClaudeAiConnector", () => {
  it("takes only the exact account connector prefix", () => {
    expect(isClaudeAiConnector("claude.ai task-store")).toBe(true);
    for (const name of ["claude.ai", "ae", "Claude.ai x", ""]) {
      expect(isClaudeAiConnector(name)).toBe(false);
    }
  });
});
