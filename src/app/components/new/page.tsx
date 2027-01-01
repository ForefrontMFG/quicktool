import Link from "next/link";
import { CutterForm } from "@/components/cutter-form";
import { HolderForm } from "@/components/holder-form";
import { EMPTY_PART, PartForm } from "@/components/part-form";
import { kindLabel, kindsLabel } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { requireStaff } from "@/lib/auth";
import { listFreeBins } from "@/lib/bins";
import { HAND_KINDS } from "@/lib/kinds";
import { listMakers, nextCuttingToolNumber } from "@/lib/new-items";
import { cn } from "@/lib/cn";

const KINDS = ["CUTTER", "HOLDER", ...HAND_KINDS] as const;

const HINT: Partial<Record<string, string>> = {
  CUTTER: "It gets the next CT # and a bin, and doesn't need an RTA. For an insert tool, add the body here, then open it and choose Body with inserts.",
  HOLDER: "Add it to Fusion's Holders library too, with its 3D shape, under the same name. The app then knows it's the same one.",
  INSERT: "It gets the next CT # and a bin. On its body's page, add it to the inserts that fit.",
  COLLET: "With a series and size, the app puts it on the parts list of every tool that takes it.",
  EXTENSION: "Then open the tool that has it, and record the extension and how far it sticks out of the holder.",
  OTHER: "For arbors, spacers and anything else that goes into a tool.",
};

export default async function NewPartPage({ searchParams }: { searchParams: Promise<{ kind?: string; series?: string; size?: string }> }) {
  await requireStaff();
  const { kind: raw, series, size } = await searchParams;
  const kind = KINDS.find((k) => k === raw) ?? "COLLET";
  const made = kind === "CUTTER" || kind === "HOLDER";
  const [makers, nextCt] = made ? await Promise.all([listMakers(), nextCuttingToolNumber()]) : [[], 0];
  const freeBins = kind === "CUTTER" ? await listFreeBins() : undefined;
  return (
    <div className="mx-auto max-w-4xl">
      <Link href={`/components?kind=${kind === "INSERT" ? "CUTTER" : kind}`} className="text-sm text-ink-soft hover:text-accent">
        ← {kindsLabel(kind === "INSERT" ? "CUTTER" : kind)}
      </Link>
      <h1 className="mt-2 text-2xl font-semibold text-ink">Add a part</h1>
      <nav aria-label="What it is" className="mt-4 flex flex-wrap gap-2">
        {KINDS.map((k) => (
          <Link
            key={k}
            href={`/components/new?kind=${k}`}
            aria-current={k === kind ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1 text-sm font-medium",
              k === kind ? "border-accent text-accent" : "border-line text-ink-soft hover:border-line-strong hover:text-ink",
            )}
          >
            {kindLabel(k)}
          </Link>
        ))}
      </nav>
      {HINT[kind] && <p className="mt-4 text-sm text-ink-soft">{HINT[kind]}</p>}
      <Card className="mt-4">
        <CardContent className="pt-5">
          {kind === "CUTTER" ? (
            <CutterForm makers={makers} nextCt={nextCt} freeBins={freeBins} />
          ) : kind === "HOLDER" ? (
            <HolderForm makers={makers} />
          ) : (
            <PartForm key={`${kind}${series}${size}`} id={null} kind={kind} values={{ ...EMPTY_PART, series: series ?? "", size: size ?? "" }} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
