"use client";

import { usePathname } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { AppNav } from "@/components/app-nav";

/** The banner and side menu around every page, except the Fusion panel, which is too narrow for them. */
export function AppShell({ devMode, children }: { devMode: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/panel") return <main className="flex min-h-screen flex-col">{children}</main>;
  return (
    <>
      {devMode && (
        <div className="dev-mode-banner print:hidden flex items-center justify-center gap-2 px-4 py-1.5 text-xs font-semibold tracking-wide">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          No sign-in: for one person on this computer. Don&apos;t open it to a network.
        </div>
      )}
      <div className="flex flex-1">
        <AppNav />
        <main className="min-w-0 flex-1 px-8 py-8">{children}</main>
      </div>
    </>
  );
}
