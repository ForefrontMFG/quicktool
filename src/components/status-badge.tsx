import { Badge } from "@/components/ui/badge";
import { CHANGER_SIZE_LABEL, type ChangerSize } from "@/lib/changer-size";
import { extensionLabel } from "@/lib/extensions";

type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

const STOCKING: Record<string, { label: string; tone: Tone }> = {
  PREBUILT: { label: "Prebuilt", tone: "accent" },
  BUILD_ON_DEMAND: { label: "Build on demand", tone: "neutral" },
  JOB_TEMP: { label: "Job tool", tone: "warning" },
  RETIRED: { label: "Retired", tone: "neutral" },
};

export function StockingBadge({ status }: { status: string }) {
  const s = STOCKING[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

const ITEM_STATUS: Record<string, { label: string; tone: Tone }> = {
  ACTIVE: { label: "Active", tone: "success" },
  PHASING_OUT: { label: "Phasing out", tone: "warning" },
  RETIRED: { label: "Retired", tone: "neutral" },
};

export function ItemStatusBadge({ status }: { status: string }) {
  const s = ITEM_STATUS[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

/** A build's length: trusted (measured) or not. Text, never colour alone. */
export function LengthTrustBadge({ source, trusted }: { source: string | null; trusted: boolean }) {
  if (trusted) return <Badge tone="success">Measured</Badge>;
  return <Badge tone="warning">{source === "NOMINAL" ? "Nominal · untrusted" : "Untrusted"}</Badge>;
}

export function ManualTouchOffBadge() {
  return <Badge tone="warning">⚠ Manual touch-off</Badge>;
}

const KIND: Record<string, string> = {
  CUTTER: "Cutter",
  HOLDER: "Holder",
  COLLET: "Collet",
  EXTENSION: "Extension",
  OTHER: "Other",
  BODY: "Body",
  INSERT: "Insert",
  NUT: "Nut",
  PULL_STUD: "Pull stud",
  SCREW: "Screw",
  WRENCH: "Wrench",
};

export function kindLabel(kind: string): string {
  return KIND[kind] ?? kind;
}

const KIND_PLURAL: Record<string, string> = { BODY: "Bodies", WRENCH: "Wrenches", OTHER: "Other" };

export function kindsLabel(kind: string): string {
  return KIND_PLURAL[kind] ?? `${kindLabel(kind)}s`;
}

/** Large or heavy in the tool changer; nothing for a normal tool. */
export function ChangerSizeBadge({ size, className }: { size: ChangerSize | null | undefined; className?: string }) {
  return size ? (
    <Badge tone="warning" className={className}>
      {CHANGER_SIZE_LABEL[size]}
    </Badge>
  ) : null;
}

/** The tool has an extension, and how far that sticks out of the holder. */
export function ExtensionBadge({ extensions }: { extensions: { stickoutMm: number }[] }) {
  const label = extensionLabel(extensions);
  return label ? <Badge tone="accent">{label}</Badge> : null;
}
