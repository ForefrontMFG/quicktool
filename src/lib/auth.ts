import "server-only";
import { redirect } from "next/navigation";
import { connection, NextRequest, NextResponse } from "next/server";
import { getStaffSession, type StaffSession } from "@/lib/session";

// Every route handler goes through one of these, so adding a sign-in only touches lib/session.ts.

type RouteContext<P = Record<string, string>> = { params: Promise<P> };

type StaffHandler<P> = (
  req: NextRequest,
  ctx: RouteContext<P> & { session: StaffSession },
) => Promise<Response>;

/** Requires a logged-in staff user. */
export function withAuth<P = Record<string, string>>(handler: StaffHandler<P>) {
  return async (req: NextRequest, ctx: RouteContext<P>) => {
    const session = await getStaffSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return handler(req, { ...ctx, session });
  };
}

/**
 * For pages: the session, or off to the (future) login page. Pages are always
 * rendered per request (a real session reads cookies; the dev stub doesn't,
 * so connection() keeps the build from prerendering database pages).
 */
export async function requireStaff(): Promise<StaffSession> {
  await connection();
  const session = await getStaffSession();
  if (!session) redirect("/login");
  return session;
}
