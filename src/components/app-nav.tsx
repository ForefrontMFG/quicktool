"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeftRight, CircleDot, Download, Factory, Wrench } from "lucide-react";
import { cn } from "@/lib/cn";

const NAV = [
  { href: "/machine", label: "Machine", icon: Factory },
  { href: "/changeovers", label: "Changeovers", icon: ArrowLeftRight },
  { href: "/rtas", label: "RTAs", icon: Wrench },
  { href: "/components", label: "Components", icon: CircleDot },
  { href: "/import", label: "Fusion import", icon: Download },
];

export function AppNav() {
  const pathname = usePathname();
  return (
    <nav className="sticky top-0 flex h-screen w-56 shrink-0 flex-col overflow-y-auto border-r border-line bg-surface print:hidden">
      <div className="px-5 py-5">
        <span className="text-base font-semibold text-ink">QuickTool</span>
      </div>
      <ul className="flex-1 space-y-0.5 px-3">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(href + "/");
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2.5 rounded-[var(--radius-control)] px-3 py-2 text-sm font-medium transition-colors",
                  active ? "bg-accent/10 text-accent" : "text-ink-soft hover:bg-surface-sunk hover:text-ink",
                )}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
