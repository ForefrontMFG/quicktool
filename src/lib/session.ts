import "server-only";

// There's no sign-in yet: QuickTool is for one person on one computer, run with `npm run dev`.
// A production build gives no session, so it can't be hosted without a login by accident. To
// add one, return its user from getStaffSession.

export type StaffSession = { userId: string; name: string };

export const STAFF_DEV_MODE = process.env.NODE_ENV !== "production";

export async function getStaffSession(): Promise<StaffSession | null> {
  if (!STAFF_DEV_MODE) return null;
  return { userId: "local", name: "This computer" };
}
