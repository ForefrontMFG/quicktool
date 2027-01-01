import { Button } from "@/components/ui/button";
import { Message } from "@/components/panel/parts";
import type { AddInPlan } from "@/lib/changeover/addin";
import { depthFindings, numberShown, operationsRead, type DepthRead } from "@/lib/panel/cut-depths";

/** The last look at how deep a document's tools go: what was found, or why it couldn't be read. */
export type DepthLook = { documentId: string; setups: string[]; at: string } & ({ read: DepthRead } | { error: string });

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Tools that go deeper than they can. It warns; it never stops Prepare. */
export function CutDepths({
  look,
  plan,
  busy,
  onCheck,
}: {
  look: DepthLook | null;
  plan: Pick<AddInPlan, "tools" | "preparedAt">;
  busy: boolean;
  onCheck: () => void;
}) {
  const findings = look && "read" in look ? depthFindings(look.read) : [];
  const written = look !== null && plan.preparedAt !== null && look.at > new Date(plan.preparedAt).toISOString();
  const checked = look && "read" in look ? operationsRead(look.read) : 0;
  const reads = look && "read" in look ? look.read.reads : null;
  // An add-in from before the rest: Fusion keeps the old one until it's restarted.
  const only = !reads || reads.includes("necked tools") ? null : reads.includes("end mills") ? "drills and end mills" : "drills";
  return (
    <section className="mb-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold text-ink-soft">Cutting depths</h2>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCheck}>
          {look ? "Check depths again" : "Check depths"}
        </Button>
      </div>
      {look && "error" in look && (
        <Message tone="warning">
          <p>The depths weren&apos;t checked. {look.error}</p>
        </Message>
      )}
      {only && (
        <Message tone="warning">
          <p>Only {only} were checked. For your other tools too, restart the QuickTool add-in in Scripts and Add-Ins.</p>
        </Message>
      )}
      {(["danger", "warning"] as const).map((tone) => {
        const these = findings.filter((f) => f.tone === tone);
        return (
          these.length > 0 && (
            <Message key={tone} tone={tone}>
              {these.map((f, i) => (
                <div key={i}>
                  <p className="font-semibold">
                    {f.toolNumber !== null && <span className="font-mono">{numberShown(f.toolNumber, plan.tools, written)} </span>}
                    {f.where}
                  </p>
                  <p className="text-ink">{f.text}</p>
                </div>
              ))}
            </Message>
          )
        );
      })}
      {look && "read" in look && (
        <p className="text-xs text-ink-soft">
          {findings.length > 0
            ? `Checked at ${time(look.at)}. A drill's or tap's depth counts from the operation's top height.`
            : checked > 0
              ? `None of ${only ? `the ${only}` : "the tools"} it checks goes deeper than it can. ${checked} operation${checked === 1 ? "" : "s"} checked at ${time(look.at)}.`
              : `These setups have no operations with ${only ?? "tools it checks"}.`}
        </p>
      )}
    </section>
  );
}
