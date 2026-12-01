/**
 * "Explain more" on a Claude question pop-up (2026-12): the card declines the prompt with
 * this feedback, and the server hands it to Claude as the reason for the denial.
 */
export const AE_EXPLAIN_MORE_FEEDBACK =
  'The user asked for more detail before answering. Write what they need to read to decide (or expand what you wrote), put it above the question in the same question text ending with a line that starts with "Question:", then ask again.';

/** Whether a resolved prompt's verdict is that button's. */
export function aeIsExplainMore(response: {
  action: string;
  content?: Record<string, unknown> | null;
}): boolean {
  return response.action === "decline" && response.content?.feedback === AE_EXPLAIN_MORE_FEEDBACK;
}
