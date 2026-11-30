// claude.ai account connectors: how to tell one apart and where to sign it in.

/** Fixed on purpose: never build this from a connector name or server data. */
export const CLAUDE_AI_CONNECTORS_URL = "https://claude.ai/customize/connectors";

/** Claude Code names account connectors "claude.ai <name>"; status data carries only the name. */
export function isClaudeAiConnector(name: string): boolean {
  return name.startsWith("claude.ai ");
}
