/**
 * The feedback before 2026-12-02. Cards answered with it are still Explain more answers,
 * so `aeIsExplainMore` accepts it too.
 */
export const AE_EXPLAIN_MORE_FEEDBACK_V1 =
  'The user asked for more detail before answering. Write what they need to read to decide (or expand what you wrote), put it above the question in the same question text ending with a line that starts with "Question:", then ask again.';

/**
 * "Explain more" on a Claude question pop-up (2026-12): the card declines the prompt with
 * this feedback, and the server hands it to Claude as the reason for the denial. Since
 * 2026-12-02 it also says where a choice's details go.
 */
export const AE_EXPLAIN_MORE_FEEDBACK = `${AE_EXPLAIN_MORE_FEEDBACK_V1} Above the Question: line, put only what applies to every choice: a summary of what is being decided first, then shared context, a comparison table or an error. Put what each choice does in that choice's description: one short summary line, not wrapped, that names any effect that cannot be undone, then a line break, then the details (lists, tables and code render). Do not repeat a choice's details in the reading.`;

/** Whether a resolved prompt's verdict is that button's (the current text or the older one). */
export function aeIsExplainMore(response: {
  action: string;
  content?: Record<string, unknown> | null;
}): boolean {
  const feedback = response.content?.feedback;
  return (
    response.action === "decline" &&
    (feedback === AE_EXPLAIN_MORE_FEEDBACK || feedback === AE_EXPLAIN_MORE_FEEDBACK_V1)
  );
}
