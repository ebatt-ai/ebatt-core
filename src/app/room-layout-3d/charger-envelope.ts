/**
 * EBATT-405 Sprint 1 — pure charger-envelope resolver.
 *
 * Reads the persisted DCSC snapshot (`project_contexts.dc_system_result_json`,
 * surfaced as `project.dcSystemResult` typed `unknown`) and yields the real
 * vendor charger enclosure envelope, or `null` when the project has no usable
 * accepted DC system.
 *
 * Deliberately dependency-free: no React, no I/O, and **no `src/lib/3d`
 * import**. Sprint 1 wires nothing — the scene/BOM integration lands in
 * Sprint 2, which is blocked on two owner decisions (see
 * `docs/plans/EBATT-405-implementation-plan.md` §B). EBATT-768 (#689) reads the
 * snapshot's Send-to-Studio `choice` and records the slot read on `pick`.
 */
import { z } from "zod";
import type { DcSendChoice } from "@/lib/dc-systems/send-to-studio";

/** EBATT-768 (#689): the recommendation slot the envelope was read from, and whether the
 *  snapshot's Send-to-Studio `choice` named it. */
export interface ChargerEnvelopePick {
  slot: DcSendChoice;
  /** True only when the snapshot carries a valid `choice` (the escalation writer,
   *  escalation.ts:86-108). A configurator save stores both picks and no choice. */
  chosen: boolean;
}

export interface ChargerEnvelope {
  /** `payload.system.id` */
  systemId: number;
  /** `payload.genericSystemId` — lives on the payload ROOT, not `.system`. */
  genericSystemId: string;
  heightMm: number;
  widthMm: number;
  depthMm: number;
  /**
   * `payload.system.chargerEnclosureDescription` — the ENCLOSURE's own
   * description. This is the string `dc-scene-bridge.ts` uses for the charger
   * enclosure, so a downstream BOM line matches DC mode exactly.
   */
  description: string;
  /**
   * `payload.system.vendorDescription` — the SYSTEM-level vendor string,
   * carried separately for badge/system copy. Spec §4 conflated the two.
   */
  vendorDescription: string;
  /**
   * Carried verbatim — NEVER upgraded. Widened to `string` rather than
   * `DcSystemReviewStatus` on purpose: the input is an unvalidated DB column,
   * so narrowing would either reject unknown values or launder them.
   * Missing/invalid falls back to the conservative floor `"unreviewed"`.
   */
  reviewStatus: string;
  /** Carried verbatim; `""` when absent (unknown vintage, never invented). */
  dataVintage: string;
  estimatedLandedCost: number | null;
  landedCostCurrency: string | null;
  /** EBATT-768: the slot read and whether a Send-to-Studio choice named it (BOM copy). */
  pick: ChargerEnvelopePick;
}

/** Conservative provenance floor — the resolver never claims better. */
const UNREVIEWED = "unreviewed";

/**
 * Mirrors the `dcEnclosureTemplate` guard at `dc-scene-bridge.ts:62`
 * (`heightMm <= 0 || widthMm <= 0 || depthMm <= 0` → null), plus `.finite()`
 * so `NaN`/`Infinity` from a hand-edited column cannot reach the scene.
 */
const dimensionMm = z.number().finite().positive();

/**
 * Minimal slice of `DcRecommendedSystemPayload` — intentionally NOT a mirror
 * of the full snapshot type, so the resolver stays forward-compatible as
 * `DcSystemResultSnapshot` grows.
 */
const chargerPayloadSlice = z.object({
  genericSystemId: z.string(),
  reviewStatus: z.string().nullish(),
  dataVintage: z.string().nullish(),
  estimatedLandedCost: z.number().finite().nullish(),
  landedCostCurrency: z.string().nullish(),
  system: z.object({
    id: z.number().finite(),
    chargerEnclosureHeightMm: dimensionMm,
    chargerEnclosureWidthMm: dimensionMm,
    chargerEnclosureDepthMm: dimensionMm,
    chargerEnclosureDescription: z.string(),
    vendorDescription: z.string(),
  }),
});

/** Container slice: the two recommendation slots, plus the Send-to-Studio `choice` (EBATT-768). */
const snapshotSlice = z.object({
  cheapest: z.unknown().nullish(),
  smallest: z.unknown().nullish(),
  choice: z.unknown().optional(),
});

/** A stored `choice` when it names one of the two slots; any other value is no choice (untrusted JSON). */
function sentChoice(value: unknown): DcSendChoice | null {
  return value === "cheapest" || value === "smallest" ? value : null;
}

function toEnvelope(candidate: unknown, pick: ChargerEnvelopePick): ChargerEnvelope | null {
  const parsed = chargerPayloadSlice.safeParse(candidate);
  if (!parsed.success) return null;
  const { system, ...root } = parsed.data;
  return {
    systemId: system.id,
    genericSystemId: root.genericSystemId,
    heightMm: system.chargerEnclosureHeightMm,
    widthMm: system.chargerEnclosureWidthMm,
    depthMm: system.chargerEnclosureDepthMm,
    description: system.chargerEnclosureDescription,
    vendorDescription: system.vendorDescription,
    reviewStatus: root.reviewStatus ?? UNREVIEWED,
    dataVintage: root.dataVintage ?? "",
    estimatedLandedCost: root.estimatedLandedCost ?? null,
    landedCostCurrency: root.landedCostCurrency ?? null,
    pick,
  };
}

/**
 * EBATT-768 (#689): a snapshot whose `choice` names a slot resolves THAT slot only. When it does
 * not validate the result is `null` (the clone), never the other system. A snapshot with no valid
 * `choice` (every configurator save, dc-persistence.ts:91-112, and rows written before EBATT-684)
 * keeps the EBATT-405 order `cheapest ?? smallest`: a present-but-invalid `cheapest` falls
 * through to `smallest`. Returns `null` when nothing validates or a charger dimension is `<= 0`
 * or non-finite. Never throws: the input is untrusted JSON from D1.
 */
export function resolveChargerEnvelope(
  dcSystemResult: unknown,
): ChargerEnvelope | null {
  const snapshot = snapshotSlice.safeParse(dcSystemResult);
  if (!snapshot.success) return null;
  const choice = sentChoice(snapshot.data.choice);
  if (choice !== null) {
    return toEnvelope(snapshot.data[choice], { slot: choice, chosen: true });
  }
  return (
    toEnvelope(snapshot.data.cheapest, { slot: "cheapest", chosen: false }) ??
    toEnvelope(snapshot.data.smallest, { slot: "smallest", chosen: false })
  );
}
