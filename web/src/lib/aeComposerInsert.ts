// Text for the open chat's message box, added to what is already typed: the voice log, and an
// answer the server refused, which goes back where the owner typed it.

// Named for its first user, the voice log; the message box listens for it.
export const AE_COMPOSER_INSERT_EVENT = "ae-voice-log-insert";

/** Hand `text` to the message box (useVoiceLogInsert adds it to what is there). */
export function aeComposerInsert(text: string): void {
  if (typeof window === "undefined" || !text) return;
  window.dispatchEvent(new CustomEvent(AE_COMPOSER_INSERT_EVENT, { detail: { text } }));
}
