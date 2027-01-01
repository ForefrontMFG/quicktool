// Component kinds by how they're handled. Pure, for pages, forms and the server.

/** Added and edited by hand. Holders and cutters come from Fusion; a body is split off a cutter. */
export const HAND_KINDS = ["COLLET", "EXTENSION", "INSERT", "NUT", "PULL_STUD", "SCREW", "WRENCH", "OTHER"] as const;
export type HandKind = (typeof HAND_KINDS)[number];
export const isHandKind = (k: string): k is HandKind => (HAND_KINDS as readonly string[]).includes(k);

/** The small parts that go with a holder, an extension or a body. */
export const COMPANION_KINDS = ["NUT", "PULL_STUD", "SCREW", "WRENCH", "OTHER"] as const;
export const COMPANION_OWNERS = ["HOLDER", "EXTENSION", "BODY"] as const;
export const isCompanionKind = (k: string) => (COMPANION_KINDS as readonly string[]).includes(k);
export const isCompanionOwner = (k: string) => (COMPANION_OWNERS as readonly string[]).includes(k);

/** A cutter in the shop's sense: it has a CT # and a bin. */
export const hasCt = (kind: string) => kind === "CUTTER" || kind === "INSERT";
