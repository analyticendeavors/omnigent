import { describe, expect, it } from "vitest";
import { aeChoiceField } from "@/lib/aeChoiceButtons";
import { aeIsPairAllowCard, AE_PAIR_ALLOW_VALUE } from "@/lib/aePairAllow";
import type { ElicitationRequest } from "./events";
import { parseEventLines } from "./sse";

const schema = (values: string[]) => ({
  type: "object",
  properties: { choice: { type: "string", title: "Send this note?", enum: values } },
  required: ["choice"],
});
const THREE = ["Send it", "Do not send", AE_PAIR_ALLOW_VALUE];

/** One card as the browser receives it: the event line, parsed by the app's own reader. */
function card(params: Record<string, unknown>): ElicitationRequest {
  const type = "response.elicitation_request";
  const data = { type, elicitation_id: "elicit_1", params: { mode: "form", ...params } };
  const out = [...parseEventLines([JSON.stringify({ event: type, data })])];
  return out[0] as ElicitationRequest;
}
// What `mcp_elicitation_params` builds for a Claude chat.
const claude = (server: string) =>
  card({
    message: `${server} asks: To: "B"`,
    phase: "pre_tool_use",
    policy_name: "claude_native_permission",
    requestedSchema: schema(THREE),
    tool_name: `mcp:${server}`,
  });
// What `_codex_mcp_elicitation_params` builds for a Codex chat: a server name, no tool name.
const codex = (server?: string, extra: Record<string, unknown> = {}) =>
  card({
    message: 'To: "B"',
    phase: "codex_mcp_elicitation",
    policy_name: "codex_native_mcp_elicitation",
    requestedSchema: schema(THREE),
    codex_method: "mcpServer/elicitation/request",
    codex_request_id: 7,
    ...(server ? { server_name: server } : {}),
    ...extra,
  });
const isPair = (c: ElicitationRequest) =>
  aeIsPairAllowCard(aeChoiceField(c.requestedSchema)!, c.toolName);

describe("who asked", () => {
  it("knows our own server in a Claude chat and in a Codex chat", () => {
    expect(claude("ae").toolName).toBe("mcp:ae");
    expect(codex("ae").toolName).toBe("mcp:ae");
    expect(isPair(claude("ae"))).toBe(true);
    expect(isPair(codex("ae"))).toBe(true);
  });

  it("believes no other server, and no server name outside a Codex MCP pop-up", () => {
    expect(isPair(claude("other"))).toBe(false);
    for (const other of [codex("other"), codex("ae2"), codex()]) {
      expect(other.toolName).toBeNull();
      expect(isPair(other)).toBe(false);
    }
    expect(codex("ae", { phase: "tool_call" }).toolName).toBeNull();
  });
});

describe("aeIsPairAllowCard", () => {
  const on = (values: string[]) => aeIsPairAllowCard(aeChoiceField(schema(values))!, "mcp:ae");
  it("wants exactly the three values in their order", () => {
    expect(on(THREE)).toBe(true);
    expect(on(THREE.slice(0, 2))).toBe(false);
    expect(on([THREE[2]!, THREE[0]!, THREE[1]!])).toBe(false);
    expect(on([...THREE, "More"])).toBe(false);
    expect(on(["Send it", "Do not send", `${AE_PAIR_ALLOW_VALUE}.`])).toBe(false);
  });
});
