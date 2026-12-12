/**
 * EBATT-686 §4.3: the requirement a project implies, its current pick, its market and the
 * studio card's revision key. Client-safe: `zod` plus type-only imports. No D1,
 * no `server-only`, no clock.
 *
 * `dcSystemResult` is untrusted JSON (a PATCH can write any object), so the spines below
 * validate what they read instead of trusting the DcSystemResultSnapshot /
 * DcEscalatedSnapshot types.
 *
 * The requirement carries the need's DV-3 rating basis (EBATT-729), never the selected
 * battery's.
 */
import { z } from "zod";
import type { ProjectContext } from "@/lib/project-context/types";
import { deliveryCountrySchema } from "@/lib/dc-systems/schemas";
import { needRatingBasis, noNeedBasis } from "./basis-match";
import type { MatchDesignPick, MatchRequirement } from "./match-types";

export type MatchProjectSlice = Pick<
  ProjectContext,
  "dcSystemResult" | "ieee485Result" | "systemVoltageV" | "location" | "roomDimensions"
> & { dcOrigin?: ProjectContext["dcOrigin"] };

const positive = z.number().finite().positive();

/**
 * A4: one formatter for `projectDesignPick` and (Sprint 2) `buildMatchDifferences`.
 * EBATT-305: a 0×0×0 enclosure is "No battery cabinet", never "0 × 0 × 0 mm"
 * (207 catalogue rows; DesignFormPanel.tsx:427-434).
 */
export function formatEnclosureMm(heightMm: number, widthMm: number, depthMm: number): string {
  if (heightMm === 0 && widthMm === 0 && depthMm === 0) return "No battery cabinet";
  return `${heightMm} × ${widthMm} × ${depthMm} mm`;
}

const pickSpine = z
  .object({
    system: z
      .object({
        id: z.number().int().positive(),
        batteryVoltage: positive,
        totalPrice: z.number().finite().optional(),
        currencyType: z.string().optional(),
        chargerEnclosureHeightMm: z.number(),
        chargerEnclosureWidthMm: z.number(),
        chargerEnclosureDepthMm: z.number(),
        batteryEnclosureHeightMm: z.number(),
        batteryEnclosureWidthMm: z.number(),
        batteryEnclosureDepthMm: z.number(),
      })
      .passthrough(),
    publisherName: z.string().nullable().optional(),
    publisherOrgId: z.string().nullable().optional(), // A2
    dataVintage: z.string().nullable().optional(), // A2
  })
  .passthrough();

const dcSpine = z
  .object({
    requirement: z
      .object({ optimumBatteryCapacityAh: positive, optimumChargerContinuousRatingA: positive })
      .passthrough(),
    input: z.object({ nominalBatteryVoltage: positive }).passthrough().nullable().optional(),
    cheapest: pickSpine.nullable().optional(),
    smallest: pickSpine.nullable().optional(),
  })
  .passthrough();

/** §2.2: DCSC demand first, then IEEE 485 (no charger rating), else null. */
export function deriveMatchRequirement(
  project: MatchProjectSlice,
  upperTolerance: number,
): MatchRequirement | null {
  const dc = dcSpine.safeParse(project.dcSystemResult);
  if (dc.success) {
    const pick = dc.data.cheapest ?? dc.data.smallest ?? null;
    const voltage = dc.data.input?.nominalBatteryVoltage ?? pick?.system.batteryVoltage;
    if (voltage !== undefined) {
      return {
        source: "dcsc",
        nominalBatteryVoltage: voltage,
        optimumBatteryCapacityAh: dc.data.requirement.optimumBatteryCapacityAh,
        optimumChargerContinuousRatingA: dc.data.requirement.optimumChargerContinuousRatingA,
        upperTolerance,
        ...noNeedBasis(),
      };
    }
  }
  const ieee = project.ieee485Result as { requiredCellCapacity?: unknown } | null;
  const ah = positive.safeParse(ieee?.requiredCellCapacity);
  const volts = positive.safeParse(project.systemVoltageV);
  if (!ah.success || !volts.success) return null;
  return {
    source: "ieee485",
    nominalBatteryVoltage: volts.data,
    optimumBatteryCapacityAh: ah.data,
    optimumChargerContinuousRatingA: null,
    upperTolerance,
    ...needRatingBasis(project.ieee485Result),
  };
}

/** The stored pick reduced to MatchDesignPick; null with no DCSC snapshot or no pick. */
export function projectDesignPick(project: MatchProjectSlice): MatchDesignPick | null {
  const dc = dcSpine.safeParse(project.dcSystemResult);
  if (!dc.success) return null;
  const pick = dc.data.cheapest ?? dc.data.smallest ?? null;
  if (pick === null) return null;
  const s = pick.system;
  return {
    systemId: s.id,
    price:
      s.totalPrice !== undefined && s.totalPrice > 0 &&
      s.currencyType !== undefined && s.currencyType.length > 0
        ? { amount: s.totalPrice, currency: s.currencyType }
        : null,
    chargerEnclosureMm: formatEnclosureMm(
      s.chargerEnclosureHeightMm,
      s.chargerEnclosureWidthMm,
      s.chargerEnclosureDepthMm,
    ),
    batteryEnclosureMm: formatEnclosureMm(
      s.batteryEnclosureHeightMm,
      s.batteryEnclosureWidthMm,
      s.batteryEnclosureDepthMm,
    ),
    publisherName: pick.publisherName ?? null,
    publisherOrgId: pick.publisherOrgId ?? null,
    dataVintage: pick.dataVintage ?? null,
  };
}

/** location.country when it is ISO alpha-2 (deliveryCountrySchema), else null. */
export function projectMarket(project: MatchProjectSlice): string | null {
  const parsed = deliveryCountrySchema.safeParse(project.location.country);
  return parsed.success ? parsed.data : null;
}

/**
 * A5: the studio card's refetch key. Stable for equal design/market/room/origin inputs and
 * deliberately blind to `updatedAt` and unrelated layout fields (the provider replaces the
 * project after every autosave PATCH, ProjectContextProvider.tsx:241).
 */
export function matchRevision(project: MatchProjectSlice): string {
  return JSON.stringify([
    project.dcSystemResult ?? null,
    project.ieee485Result ?? null,
    project.systemVoltageV ?? null,
    project.location.country ?? null,
    project.roomDimensions,
    project.dcOrigin ?? null,
  ]);
}
