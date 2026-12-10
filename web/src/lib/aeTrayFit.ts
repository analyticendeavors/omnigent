// How tall the open waiting pane may grow (omnigent-ae, 2026-12-10, waiting cards round 2): it is
// as tall as what it holds, up to 45% of the window on a desktop, so the chat stays in view as the
// list grows, and up to 62% on a phone, where the chat and the message box now stay on screen
// (the pane used to fill the phone screen whatever it held).

/** The desktop pane's cap, as a share of the window's height. */
export const AE_TRAY_SHARE_DESKTOP = 0.45;
/** The phone pane's cap, as a share of the window's height. */
export const AE_TRAY_SHARE_PHONE = 0.62;

/** The pane's cap for a phone viewport or a desktop one (a split pane counts as desktop). */
export function aeTrayShare(phone: boolean): number {
  return phone ? AE_TRAY_SHARE_PHONE : AE_TRAY_SHARE_DESKTOP;
}
