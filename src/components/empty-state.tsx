import type { LucideIcon } from "lucide-react";
import { Inbox } from "lucide-react";

/**
 * Required-state rule: no view is ever a blank
 * white rectangle. Icon + one line + the one action, styled as part of
 * the system, not an afterthought.
 */
export function EmptyState({
  icon: Icon = Inbox,
  title,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-[var(--radius-card)] border border-dashed border-line px-6 py-14 text-center">
      <Icon className="h-8 w-8 text-ink-soft" aria-hidden="true" />
      <p className="text-sm text-ink-soft">{title}</p>
      {action}
    </div>
  );
}
