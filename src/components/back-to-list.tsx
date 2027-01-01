"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

const LISTS = {
  "rta-list": { path: "/rtas", href: "/rtas", label: "RTAs" },
  "cutter-list": { path: "/components", href: "/components?kind=CUTTER", label: "Cutters" },
} as const;
/** Where this browser tab keeps a list's last filters. */
export type ListKey = keyof typeof LISTS;

/** "← RTAs" on a tool's page: back to the list as it was filtered. */
export function BackToList({ list = "rta-list" }: { list?: ListKey }) {
  const router = useRouter();
  const { path, href, label } = LISTS[list];
  return (
    <Link
      href={href}
      className="text-sm text-ink-soft hover:text-accent"
      onClick={(e) => {
        const last = sessionStorage.getItem(list);
        if (!last || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        router.push(`${path}?${last}`);
      }}
    >
      ← {label}
    </Link>
  );
}
