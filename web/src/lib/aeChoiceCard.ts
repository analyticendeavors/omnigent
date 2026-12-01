// What a choice card shows above its tiles (omnigent-ae, 2026-12-01): who asks, what to read,
// and the question. The server puts `<server> asks: ` before an MCP server's message; the
// header comes from the tool name the server stamped, never from words in the message.

import { aeChoiceRepeatsMessage, type AeChoiceField } from "@/lib/aeChoiceButtons";
import { aeSplitReading } from "@/lib/aeReadFirst";

/** A message this short, on one line, is the question itself. */
const SHORT_MESSAGE_MAX = 240;
const FALLBACK_QUESTION = "Choose one:";

export interface AeChoiceCardParts {
  /** The MCP server named by `toolName` whose prefix was stripped; null otherwise. */
  server: string | null;
  /** Plain text to read first; empty when there is none. */
  reading: string;
  question: string;
}

export function aeChoiceCardParts(
  message: string,
  toolName: string | null | undefined,
  field: Pick<AeChoiceField, "title">,
): AeChoiceCardParts {
  let rest = message;
  let server: string | null = null;
  if (toolName?.startsWith("mcp:")) {
    const name = toolName.slice(4);
    const prefix = `${name} asks: `;
    if (name !== "" && message.startsWith(prefix)) {
      server = name;
      rest = message.slice(prefix.length);
    }
  }
  const title = field.title.trim();
  if (rest.trim() === "") return { server, reading: "", question: title };
  const split = aeSplitReading(rest);
  // A marker line was found: its reading is above, its question below.
  if (split.reading !== "" || split.question !== rest) {
    return { server, reading: split.reading, question: split.question };
  }
  if (rest.length <= SHORT_MESSAGE_MAX && !rest.includes("\n")) {
    return { server, reading: "", question: rest };
  }
  const repeats = aeChoiceRepeatsMessage({ title } as AeChoiceField, rest);
  return {
    server,
    reading: rest.replace(/\s+$/, ""),
    question: title !== "" && !repeats ? title : FALLBACK_QUESTION,
  };
}
