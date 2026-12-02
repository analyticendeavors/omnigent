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
  const above = lines.slice(0, at);
  while (above.length > 0 && BLANK.test(above[0]!)) above.shift();
  while (above.length > 0 && BLANK.test(above[above.length - 1]!)) above.pop();
  return { reading: above.join("\n"), question };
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
  while (lines.length > 0 && BLANK.test(lines[0]!)) lines.shift();
  const summary = (lines.shift() ?? "").replace(/^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g, "");
  while (lines.length > 0 && BLANK.test(lines[0]!)) lines.shift();
  while (lines.length > 0 && BLANK.test(lines[lines.length - 1]!)) lines.pop();
  return { summary, details: lines.join("\n") };
}
