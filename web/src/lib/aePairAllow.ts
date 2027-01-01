// The third choice of the "Send it" card (omnigent-ae, 2027-01-01): send this note, and let
// these two chats write to each other without asking from now on. Which card gets it, and who
// asked. The server decides whether the press turns the pair on; this file only picks the look.

import type { AeChoiceField } from "@/lib/aeChoiceButtons";

/** The tool name of AE's own MCP server: the only one whose words about a card are believed. */
export const AE_MCP_TOOL_NAME = "mcp:ae";

/** The three values in the order the server sends them (`SEND_ALWAYS` in mcp.py is the third). */
export const AE_PAIR_ALLOW_VALUE = "Send it, and always allow these two";
const PAIR_ALLOW_VALUES = ["Send it", "Do not send", AE_PAIR_ALLOW_VALUE];

export const AE_PAIR_ALLOW_DETAIL = "Later notes between them go without asking, both ways.";

/** Whether this choice card is our own server's Send card with the third choice. */
export function aeIsPairAllowCard(
  field: Pick<AeChoiceField, "choices">,
  toolName: string | null | undefined,
): boolean {
  return (
    toolName === AE_MCP_TOOL_NAME &&
    field.choices.length === PAIR_ALLOW_VALUES.length &&
    PAIR_ALLOW_VALUES.every((value, i) => field.choices[i]!.value === value)
  );
}

/**
 * Codex's MCP pop-ups carry the asking server as `server_name` and no `tool_name`
 * (`_codex_mcp_elicitation_params`). Our own server gets the name a Claude pop-up has; any
 * other server stays unnamed, so its card reads as before.
 */
export function aeCodexAskerTool(params: Record<string, unknown>): string | null {
  return params.phase === "codex_mcp_elicitation" && params.server_name === "ae"
    ? AE_MCP_TOOL_NAME
    : null;
}
