// What a choice card shows above its tiles (omnigent-ae, 2026-12-01): who asks, what to read,
// and the question. The server puts `<server> asks: ` before an MCP server's message; the
// header comes from the tool name the server stamped, never from words in the message.

import { aeChoiceRepeatsMessage, type AeChoiceField } from "@/lib/aeChoiceButtons";
import { aeSplitReading } from "@/lib/aeReadFirst";

/** A message this short, on one line, is the question itself. */
const SHORT_MESSAGE_MAX = 240;
const FALLBACK_QUESTION = "Choose one:";
/** The tool name of AE's own MCP server: the only one whose `Question:` line is believed. */
export const AE_MCP_TOOL_NAME = "mcp:ae";

export interface AeChoiceCardParts {
  /** The MCP server named by `toolName` whose prefix was stripped; null otherwise. */
  server: string | null;
  /** Plain text to read first; empty when there is none. */
  reading: string;
  question: string;
  /** The field's description was long, so it sits at the end of the reading. */
  descriptionInReading: boolean;
  /**
   * The card already shows the field's title (it was long, so it joined the reading, or it is
   * the message itself), so the tiles must not draw it again (2026-12-10).
   */
  titleShown: boolean;
}

export function aeChoiceCardParts(
  message: string,
  toolName: string | null | undefined,
  field: Pick<AeChoiceField, "title"> & { description?: string },
): AeChoiceCardParts {
  let rest = message;
  let server: string | null = null;
  const isMcp = Boolean(toolName?.startsWith("mcp:"));
  if (isMcp) {
    const name = toolName!.slice(4);
    const prefix = `${name} asks: `;
    if (name !== "" && message.startsWith(prefix)) {
      server = name;
      rest = message.slice(prefix.length);
    }
  }
  const fullTitle = field.title.trim();
  // AE's servers send the message as the title too: that title is on the card already.
  const titleIsMessage = fullTitle !== "" && fullTitle === rest.trim();
  // A title this long is outside text too: it joins the reading and the question is generic.
  const titleInReading = fullTitle.length > SHORT_MESSAGE_MAX;
  const title = titleInReading ? "" : fullTitle;
  const description = (field.description ?? "").trim();
  const descriptionInReading = description.length > SHORT_MESSAGE_MAX;
  const withDescription = (reading: string) =>
    [
      reading,
      titleInReading && !titleIsMessage ? fullTitle : "",
      descriptionInReading ? description : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  const done = (reading: string, question: string): AeChoiceCardParts => ({
    server,
    reading: withDescription(reading),
    question: question === "" ? FALLBACK_QUESTION : question,
    descriptionInReading,
    titleShown: titleInReading || titleIsMessage,
  });
  if (rest.trim() === "") return done("", title);
  // Another MCP server's words are not believed: its message may carry a tool argument with
  // a line break and a `Question:` line of its own.
  const believed = !isMcp || toolName === AE_MCP_TOOL_NAME;
  if (believed) {
    const split = aeSplitReading(rest);
    // A marker line was found: its reading is above, its question below (the split joins the
    // lines after the marker, so a question never holds a line break). A question over the
    // cap is outside text, so the marker is ignored.
    const found = split.reading !== "" || split.question !== rest;
    if (found && split.question.length <= SHORT_MESSAGE_MAX) {
      return done(split.reading, split.question);
    }
  }
  if (rest.length <= SHORT_MESSAGE_MAX && !rest.includes("\n")) return done("", rest);
  const repeats = aeChoiceRepeatsMessage({ title } as AeChoiceField, rest);
  return done(rest.replace(/\s+$/, ""), title !== "" && !repeats ? title : FALLBACK_QUESTION);
}
