import "server-only";

// Was a tool touched off at the length on the control, and not pulled out since? Most
// controls don't say, so QuickTool doesn't know and every answer here is null. If your shop
// has a way to tell (docs/haas.md has one for a Haas), answer from here: Check, Start and the
// tick-off already use it.

/** The control's last good read: the tool in the spindle (0 = none). */
export type AtRead = { spindleTool: number; readAt: Date };
export type Watch = { toolNumber: number; lengthMm: number }[];

/** Null: nothing is watching. */
export const readReader = (): Watch | null => null;

/** true: touched off at this length and still in. false: pulled out since. null: can't tell. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const checkedSince = (watch: Watch | null, at: AtRead | null, toolNumber: number, lengthMm: number): boolean | null => null;
