/**
 * Moka's standard check-in blocks. They live in code and are versioned: Moka
 * keeps their questions and wording up to date, a practice only decides whether
 * a block is on, where it sits and when it is asked. A form records which
 * version of each block the practice last acknowledged; a newer registry
 * version shows the "Moka updated this block" banner until "Mark reviewed".
 */

export const MOKA_BLOCK_IDS = ["identity", "contact", "emergency", "guardians", "medical_aid", "health", "privacy"] as const;
export type MokaBlockId = (typeof MOKA_BLOCK_IDS)[number];

export interface MokaBlockChange {
  version: number;
  summary: string;
}

export interface MokaBlock {
  id: MokaBlockId;
  /** Bump when Moka changes the block, and add a changelog line. */
  version: number;
  title: string;
  /** One line shown in the outline. */
  detail: string;
  /** Locked blocks cannot be switched off or moved: the practice cannot run without them. */
  locked: boolean;
  /** Why it is locked, shown in the editor. */
  lockedReason?: string;
  changelog: readonly MokaBlockChange[];
}

export const MOKA_BLOCKS: Readonly<Record<MokaBlockId, MokaBlock>> = {
  identity: {
    id: "identity",
    version: 1,
    title: "Who you are",
    detail: "SA ID or passport, name, date of birth",
    locked: true,
    lockedReason: "Needed for billing",
    changelog: [{ version: 1, summary: "First release." }],
  },
  contact: {
    id: "contact",
    version: 1,
    title: "Contact details",
    detail: "Cellphone, email, home address",
    locked: true,
    lockedReason: "Needed to reach the patient",
    changelog: [{ version: 1, summary: "First release." }],
  },
  emergency: {
    id: "emergency",
    version: 1,
    title: "Emergency contact",
    detail: "Name, cellphone and relationship",
    locked: false,
    changelog: [{ version: 1, summary: "First release." }],
  },
  guardians: {
    id: "guardians",
    version: 1,
    title: "Parents or guardians",
    detail: "Only shown if under 18",
    locked: false,
    changelog: [{ version: 1, summary: "First release." }],
  },
  medical_aid: {
    id: "medical_aid",
    version: 2,
    title: "Medical aid",
    detail: "Only if paying by medical aid",
    locked: false,
    changelog: [
      { version: 1, summary: "First release." },
      { version: 2, summary: "It now asks for the main member's name and ID number when someone else is the main member." },
    ],
  },
  health: {
    id: "health",
    version: 1,
    title: "Health history",
    detail: "Allergies, conditions, medicine, reason for visit",
    locked: false,
    changelog: [{ version: 1, summary: "First release." }],
  },
  privacy: {
    id: "privacy",
    version: 1,
    title: "Privacy notice (POPIA)",
    detail: "Read and sign. Asked again every 12 months",
    locked: true,
    lockedReason: "The privacy notice is a legal requirement (POPIA)",
    changelog: [{ version: 1, summary: "First release." }],
  },
};

export function isMokaBlockId(id: unknown): id is MokaBlockId {
  return typeof id === "string" && (MOKA_BLOCK_IDS as readonly string[]).includes(id);
}

export interface MokaBlockUpdate {
  blockId: MokaBlockId;
  title: string;
  acknowledgedVersion: number;
  currentVersion: number;
  /** What changed since the version the practice acknowledged. */
  changes: string[];
}

/** Moka blocks whose registry version is newer than what this form acknowledged. */
export function pendingMokaUpdates(
  entries: ReadonlyArray<{ blockId: string; source: "moka" | "practice"; acknowledgedVersion?: number }>,
): MokaBlockUpdate[] {
  const updates: MokaBlockUpdate[] = [];
  for (const entry of entries) {
    if (entry.source !== "moka" || !isMokaBlockId(entry.blockId)) continue;
    const block = MOKA_BLOCKS[entry.blockId];
    const acknowledged = entry.acknowledgedVersion ?? 1;
    if (block.version <= acknowledged) continue;
    updates.push({
      blockId: block.id,
      title: block.title,
      acknowledgedVersion: acknowledged,
      currentVersion: block.version,
      changes: block.changelog.filter((c) => c.version > acknowledged).map((c) => c.summary),
    });
  }
  return updates;
}
