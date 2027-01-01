"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { parseCutterGeometry } from "@/lib/geometry";
import type { OldCutterChoice, ReplacementSide, ReplacementView } from "@/lib/replace";
import { binName } from "@/lib/small-bins";
import { formatMm, formatNative } from "@/lib/units";

const same = (a: number | null | undefined, b: number | null | undefined) => Math.abs((a ?? 0) - (b ?? 0)) < 0.01;

function rows(old: ReplacementSide, next: ReplacementSide) {
  const a = parseCutterGeometry(old.geometry);
  const b = parseCutterGeometry(next.geometry);
  const size = (label: string, x: number | null | undefined, y: number | null | undefined) =>
    x || y ? [{ label, old: x ? formatNative(x, old.nativeUnit) : "—", next: y ? formatNative(y, next.nativeUnit) : "—", changed: !same(x, y) }] : [];
  const plain = (label: string, x: string, y: string) => ({ label, old: x, next: y, changed: x !== y });
  return [
    plain("Maker and part #", `${old.manufacturer} ${old.partNumber ?? "(no part #)"}`, `${next.manufacturer} ${next.partNumber ?? "(no part #)"}`),
    ...size("Diameter", a.diameterMm, b.diameterMm),
    ...(a.flutes || b.flutes ? [plain("Flutes", String(a.flutes ?? "—"), String(b.flutes ?? "—"))] : []),
    ...size("Flute length", a.fluteLengthMm, b.fluteLengthMm),
    ...size("Corner radius", a.cornerRadiusMm, b.cornerRadiusMm),
    ...(a.tipAngleDeg || b.tipAngleDeg ? [plain("Tip angle", a.tipAngleDeg ? `${a.tipAngleDeg}°` : "—", b.tipAngleDeg ? `${b.tipAngleDeg}°` : "—")] : []),
    ...size("Overall length", a.oalMm, b.oalMm),
    ...size("Shank", a.shankMm, b.shankMm),
    { label: "Stickout", old: formatMm(old.stickoutMm), next: formatMm(next.stickoutMm), changed: !same(old.stickoutMm, next.stickoutMm) },
    plain("Holder", old.holder, next.holder),
  ];
}

/** One tool whose cutter changed in Fusion: the old and new side by side, and the button that replaces it. */
export function ReplaceCutterCard({ item }: { item: ReplacementView }) {
  const router = useRouter();
  const [choice, setChoice] = useState<OldCutterChoice | null>(item.choices.length === 1 ? item.choices[0] : null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { old, next } = item;
  const oldBin = item.oldBin === null ? null : binName(item.oldBin);
  const compared = rows(old, next);
  const changed = (label: string) => compared.some((r) => r.label === label && r.changed);
  const sameText = (a: string | null, b: string | null) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
  const maybeCorrection =
    compared.every((r) => !r.changed || r.label === "Maker and part #") &&
    (sameText(old.manufacturer, next.manufacturer) || sameText(old.partNumber, next.partNumber));
  const where = item.toolNumber !== null ? `T${item.toolNumber}` : `RTA #${item.oldRtaNumber}`;
  const oldCt = old.isBody ? "body" : `CT #${old.cuttingToolNumber ?? "?"}`;

  const LABELS: Record<OldCutterChoice, string> = {
    "hand-over": `None left. Retire it and give bin ${oldBin} to the new cutter.`,
    "use-up": `Some left. Keep them in bin ${oldBin} for old programs; the new cutter gets that bin once they're gone and uses its own until then.`,
    retire: old.isBody ? "Retire the old body. Its inserts stay in stock." : `None left. Retire it${oldBin !== null ? ` and free bin ${oldBin}` : ""}; the new cutter stays in its own bin.`,
    keep: old.isBody ? "Keep the old body." : `Keep stocking it${oldBin !== null ? ` in bin ${oldBin}` : ""}.`,
  };

  async function replace() {
    const question =
      `Is the old cutter out of ${where}'s holder?\n\n` +
      `RTA #${item.oldRtaNumber} is retired${item.built ? " and marked taken apart" : ""}. The new RTA takes ${item.toolNumber !== null ? where : "its place"} and has to be built and touched off before it's used.\n\n` +
      (item.toolNumber !== null ? `Programs you've already posted still call ${where}, so they'll run the new cutter. Repost the ones you'll use again.\n\n` : "") +
      "This can't be undone.";
    if (!window.confirm(question)) return;
    setPending(true);
    setError(null);
    const res = await fetch(`/api/rtas/${item.oldRtaId}/replace`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seen: item.seen, oldCutter: choice }),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    if (!res?.ok) {
      setPending(false);
      setError(typeof body?.error === "string" ? body.error : "That didn't save.");
      return;
    }
    router.push(`/rtas/${body.rtaId}`);
  }

  return (
    <li className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <h3 className="font-medium text-ink">
        <span className="font-mono">{where}</span> {next.name}
      </h3>
      <p className="mt-1 text-sm text-ink-soft">
        Replaces{" "}
        <Link href={`/rtas/${item.oldRtaId}`} className="text-accent hover:underline">
          RTA #{item.oldRtaNumber} {old.name}
        </Link>
        {next.isBody ? ". The new body is already in the library: choose its inserts on the new RTA's page." : next.cuttingToolNumber !== null ? `. The new cutter is already in the library as CT #${next.cuttingToolNumber}.` : ". The new cutter gets the next CT #."}
      </p>

      <table className="mt-4 w-full text-sm">
        <thead className="text-left text-xs uppercase tracking-wide text-ink-soft">
          <tr>
            <th scope="col" className="py-1.5 pr-4"><span className="sr-only">What</span></th>
            <th scope="col" className="py-1.5 pr-4">In the app ({oldCt})</th>
            <th scope="col" className="py-1.5">In Fusion now</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {compared.map((r) => (
            <tr key={r.label}>
              <th scope="row" className="py-1.5 pr-4 text-left font-normal text-ink-soft">{r.label}</th>
              <td className="py-1.5 pr-4">{r.old}</td>
              <td className={`py-1.5 ${r.changed ? "font-medium text-ink" : ""}`}>
                {r.next} {r.changed && r.label !== "Maker and part #" && <Badge tone="warning" className="ml-1">Changed</Badge>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="mt-3 space-y-1 text-sm text-ink">
        {changed("Shank") && <li>The shank changes size: make sure it fits {next.holder}.</li>}
        {changed("Diameter") && <li>The diameter changes: make sure this is the tool you meant to change.</li>}
        {maybeCorrection && (
          <li>
            Only the maker or part number differs. If it&apos;s the same cutter and that was just wrong, don&apos;t replace it: it needs correcting in the app
            instead.
          </li>
        )}
        {item.doubts.map((d) => (
          <li key={d}>Check the name: {d}</li>
        ))}
      </ul>

      {item.problem ? (
        <p role="alert" className="mt-4 text-sm text-warning">{item.problem}</p>
      ) : (
        <fieldset className="mt-4" disabled={pending}>
          <legend className="text-sm font-medium text-ink">What about the old cutter, {oldCt}?</legend>
          <div className="mt-2 space-y-1.5">
            {item.choices.map((c) => (
              <label key={c} className="flex items-start gap-2 text-sm">
                <input type="radio" name={`old-${item.oldRtaId}`} value={c} checked={choice === c} onChange={() => setChoice(c)} className="mt-1" />
                <span>
                  {LABELS[c]}
                  {item.choicesWhy && <span className="text-ink-soft"> {item.choicesWhy}</span>}
                </span>
              </label>
            ))}
          </div>
          <Button size="sm" className="mt-3" disabled={pending || choice === null} onClick={replace}>
            {pending ? "Replacing…" : "Replace"}
          </Button>
        </fieldset>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    </li>
  );
}
