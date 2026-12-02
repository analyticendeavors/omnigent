// A question may carry the text to read before answering it (omnigent-ae, 2026-11-30). The
// reading and the question travel in one string: the last line starting with `Question:` is
// where the question begins. `split_reading` in `ae_omni_policies/question_shape.py` follows
// the same rule, and both test files hold the same table. Only what is shown or spoken uses
// the parts; answer keys stay the original string.

// The only characters either splitter counts as whitespace: space, tab, \n, \r, \f, \v.
// `\s` and `trim()` disagree with Python's `split()` and `strip()` on a few others.
const MARKER = /^[ \t\n\r\f\v]*Question:/;
const RUNS = /[ \t\n\r\f\v]+/g;
const BLANK = /^[ \t\n\r\f\v]*$/;

/** *text* without leading and trailing splitter whitespace, by index (a regex backtracks on long runs). */
function trimSpace(text: string): string {
  const isSpace = (ch: string | undefined) => ch !== undefined && " \t\n\r\f\v".includes(ch);
  let first = 0;
  while (isSpace(text[first])) first += 1;
  let last = text.length;
  while (last > first && isSpace(text[last - 1])) last -= 1;
  return text.slice(first, last);
}

/** *lines* without the blank ones at both ends: one pass to find them, one slice to cut. */
function trimBlankLines(lines: string[]): string[] {
  let first = 0;
  while (first < lines.length && BLANK.test(lines[first]!)) first += 1;
  let last = lines.length;
  while (last > first && BLANK.test(lines[last - 1]!)) last -= 1;
  return lines.slice(first, last);
}

export interface AeSplitQuestion {
  /** Markdown to read first; empty when the text carries none. */
  reading: string;
  question: string;
}

export function aeSplitReading(text: string): AeSplitQuestion {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let at = lines.length - 1;
  while (at >= 0 && !MARKER.test(lines[at]!)) at -= 1;
  if (at < 0) return { reading: "", question: text };
  const question = [lines[at]!.replace(MARKER, ""), ...lines.slice(at + 1)]
    .join(" ")
    .replace(RUNS, " ")
    // Every run is one space by now.
    .replace(/^ | $/g, "");
  if (!question) return { reading: "", question: text };
  return { reading: trimBlankLines(lines.slice(0, at)).join("\n"), question };
}

const RECOMMENDED = /\s*\(recommended\)\s*$/i;

/** An option label as shown: without a trailing "(Recommended)", and whether it had one. */
export function aeOptionLabel(label: string): { text: string; recommended: boolean } {
  const text = label.replace(RECOMMENDED, "");
  return text && text !== label ? { text, recommended: true } : { text: label, recommended: false };
}

export interface AeSplitDescription {
  /** The text before the first line break: the one line a tile shows. */
  summary: string;
  /** Markdown after it, blank lines trimmed; empty when there is none. */
  details: string;
}

/**
 * A choice's description as a summary line and details (2026-12-02). A description with no line
 * break, or nothing after it, is a summary alone. `split_description` in
 * `ae_omni_policies/question_shape.py` follows the same rule.
 */
export function aeSplitDescription(text: string): AeSplitDescription {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines.length === 1) return { summary: text, details: "" };
  const body = trimBlankLines(lines);
  const summary = trimSpace(body[0] ?? "");
  return { summary, details: trimBlankLines(body.slice(1)).join("\n") };
}
