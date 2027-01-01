import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { ownSizes } from "@/lib/labels/own-sizes";
import { printTag, tagPicture } from "@/lib/labels/print-tag";
import { toolTag } from "@/lib/labels/tag";
import { getRta } from "@/lib/rtas";

/** The tag's picture, as it prints. */
export const GET = withAuth<{ id: string }>(async (_req: NextRequest, { params }) => {
  const rta = await getRta((await params).id);
  if (!rta) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const t = toolTag(rta, ownSizes(rta));
  if ("error" in t) return NextResponse.json({ error: t.error }, { status: 409 });
  return new NextResponse(new Uint8Array(await tagPicture(t.tag)), { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
});

/** Prints one tag on the QL-600. */
export const POST = withAuth<{ id: string }>(async (_req: NextRequest, { params }) => {
  const rta = await getRta((await params).id);
  if (!rta) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const t = toolTag(rta, ownSizes(rta));
  if ("error" in t) return NextResponse.json({ error: t.error }, { status: 409 });
  const done = await printTag(t.tag);
  return done.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: done.error }, { status: 409 });
});
