import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { createPlan } from "@/lib/changeover/store";
import { loadMachine } from "@/lib/machine/load";
import { readDocumentTool } from "@/lib/fusion/document-tool";
import { planRequestSchema } from "@/lib/validation";
import { openPlanForDocument, planForAddIn } from "@/lib/changeover/addin";

/** The open plan for a Fusion document (`?documentId=&name=`), so the panel picks up where it left off. */
export const GET = withAuth(async (req: NextRequest) => {
  const documentId = req.nextUrl.searchParams.get("documentId")?.trim();
  if (!documentId) return NextResponse.json({ error: "Which document?" }, { status: 400 });
  return NextResponse.json(await openPlanForDocument(documentId, req.nextUrl.searchParams.get("name")?.trim() || null));
});

/**
 * Tool Swap "Check": the add-in sends the document's
 * tools, the app plans the changeover and returns each tool's slot, the
 * number Prepare writes into the document.
 */
export const POST = withAuth(async (req: NextRequest) => {
  const parsed = planRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const machine = await loadMachine();
  if (!machine) return NextResponse.json({ error: "No machine set up yet." }, { status: 409 });
  let tools;
  try {
    tools = parsed.data.tools.map((t) => ({ ...readDocumentTool(t.tool), setups: t.setups, operations: t.operations, source: t.tool }));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Bad tool" }, { status: 400 });
  }
  const { id } = await createPlan({
    machineId: machine.id,
    title: parsed.data.title,
    documentName: parsed.data.documentName ?? null,
    documentId: parsed.data.documentId || null,
    setups: parsed.data.setups,
    tools,
    alreadyIn: parsed.data.alreadyIn,
    notIn: parsed.data.notIn,
  });
  return NextResponse.json(await planForAddIn(id), { status: 201 });
});
