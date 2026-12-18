// The words that go with a message the server saved while the session limit asked (omnigent-ae,
// 2026-12-17). One place, so the sentence always names the button the card really shows.

/** The button on the session limit's card that lets a saved message go in. */
export const AE_HELD_BUTTON = "Run as overflow";

/** The line under a saved message's bubble. */
export const AE_HELD_NOTE = {
  held: `Saved. Goes in when you press ${AE_HELD_BUTTON}.`,
  releasing: "Going in now.",
} as const;

/**
 * The line while the swap card above the box asks instead (2026-12-18). Its button says
 * "Start it"; the line says "press Start", as the voted picture has it.
 */
export const AE_HELD_NOTE_START = "Saved. Goes in when you press Start.";

export type AeHeldState = keyof typeof AE_HELD_NOTE;
