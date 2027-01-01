import "server-only";
import { IMPORT_CONFIG, readSnapshot } from "@/lib/import/sources";
import type { OwnSizes } from "./tag";

/** What Fusion has for this RTA's own tool. Null when Fusion's last reading doesn't have the tool. */
export function ownSizes(rta: { fusionGuid: string | null }): OwnSizes | null {
  if (rta.fusionGuid === null) return null;
  try {
    return readSnapshot().tools.find((t) => (IMPORT_CONFIG.guidAliases[t.guid] ?? t.guid) === rta.fusionGuid)?.geometry ?? null;
  } catch (e) {
    console.error("Tool tag: Fusion's last reading can't be read", e);
    return null;
  }
}
