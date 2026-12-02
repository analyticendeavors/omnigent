// The web's own check before a relay card's reading is drawn with formatting (omnigent-ae,
// 2026-12-02). The server decides first and sets `reading_format`; this is the second lock,
// run on the text itself. It knows nothing of the card's wording (the server owns that); it
// refuses what could make the renderer draw something pressable or deep: HTML markup, a link or
// image, a reference definition, a character reference, nesting or a table too wide. A reading
// it refuses is drawn as plain text, never dropped. The shared strings are in
// aeReadingCodePoints.json (`formattedRefused`, `formattedAllowed`), run by both test suites.

/** `question_shape.MAX_NESTING` and `MAX_PIPES` are the server's copies. */
export const AE_SAFE_MAX_NESTING = 4;
export const AE_SAFE_MAX_PIPES = 10;

const HTML_MARKUP = /<[A-Za-z/!?]/;
const CHAR_REF = /&(?:#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);/;
const PIPE = /(?<!\\)\|/g;
// One leading block mark: a quote, a bullet, a heading hash, an ordered number or a task box.
const LEAD = /[ \t]*([>*+\-#]|\d{1,9}[.)]|\[[ xX]\])/y;

/** Columns of leading space or tab, a tab counting 4. */
function indent(line: string): number {
  let cols = 0;
  for (const char of line) {
    if (char === " ") cols += 1;
    else if (char === "\t") cols += 4;
    else break;
  }
  return cols;
}

/** How deep a line nests: its quote, bullet and number marks plus its indentation columns
 * divided by 2 (every step consumes a character). */
function nesting(line: string): number {
  let depth = Math.floor(indent(line) / 2);
  LEAD.lastIndex = 0;
  let found = LEAD.exec(line);
  while (found) {
    const mark = found[1] ?? "";
    const end = LEAD.lastIndex;
    if (
      /[>*+-]|\d/.test(mark[0] ?? "") &&
      (mark[0] === ">" || end >= line.length || /[ \t]/.test(line[end] ?? ""))
    ) {
      depth += 1;
    }
    found = LEAD.exec(line);
  }
  return depth;
}

/** Whether *text* may be drawn with formatting as far as the web can tell by itself. */
export function aeSafeReading(text: string): boolean {
  if (HTML_MARKUP.test(text) || text.includes("](") || text.includes("]:")) return false;
  if (CHAR_REF.test(text)) return false;
  for (const line of text.split("\n")) {
    if ((line.match(PIPE)?.length ?? 0) > AE_SAFE_MAX_PIPES) return false;
    if (nesting(line) > AE_SAFE_MAX_NESTING) return false;
  }
  return true;
}
