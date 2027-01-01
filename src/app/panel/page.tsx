import type { Metadata } from "next";
import { Panel } from "@/components/panel/panel";
import { requireStaff } from "@/lib/auth";

export const metadata: Metadata = { title: "QuickTool panel" };

// What the docked panel in Fusion shows.
export default async function PanelPage() {
  await requireStaff();
  return <Panel />;
}
