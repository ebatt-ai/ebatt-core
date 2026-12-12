/**
 * Sector-preset wiring helpers for the 3D design studio (EBATT-253 / P05, Sprint 2).
 *
 * Pure functions extracted from `RoomLayout3DClient.tsx` so the optimize-body
 * construction and the hydration default can be unit-tested without rendering
 * the R3F client or mocking `fetch` (plan fallback F2). Keeping them pure also
 * de-risks the Sprint 5 `useLayoutGeneration` extraction, which will move the
 * generate path out of the client wholesale.
 */
import {
  resolveWeights,
  defaultPresetForApplication,
  SECTOR_PRESETS,
  type SectorPresetId,
  type SectorWeights,
} from "@/lib/spatial/sector-presets";
import type { ApplicationCategory } from "@/lib/project-context/types";
import type { BatteryUnits } from "@/lib/spatial/schemas";
import {
  distributeBatteries,
  type SceneData,
  type PositionedCabinet,
  type ChargerEnvelopeSceneSummary,
} from "@/lib/3d/spatial-bridge";
import { unitKind } from "@/lib/3d/scene-types";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";
import { enclosureToCabinetData } from "@/lib/3d/dc-scene-bridge";
import {
  computeMaxBatteries,
  DEFAULT_CLEARANCES,
  type CabinetTemplate,
} from "@/lib/3d/cabinet-templates";
import { computeLayout } from "@/lib/3d/layout-calculator";
import processBatterySystemData from "@/lib/3d/process-battery-system";
import type { ChargerEnvelope } from "./charger-envelope";

/** Inputs to the optimize request body, already reduced to engine units (meters). */
export interface OptimizeBodyInput {
  room: { length: number; width: number; height: number };
  /** Rack footprint width in meters. */
  batteryWidth: number;
  /** Rack footprint depth in meters. */
  batteryDepth: number;
  /** Battery height in meters. */
  batteryHeight: number;
  /** Number of racks to place. */
  batteryCount: number;
  systemVoltage: number;
  /** Chosen sector preset — selects the scoring weights. */
  sectorPreset: SectorPresetId;
  /** EBATT-299: weight of one loaded unit (kg); undefined ⇒ field omitted. */
  unitWeightKg?: number;
  /** EBATT-632 (C1): the placed units are enclosed front-access cabinets ⇒ `batteryUnits`; absent ⇒ no key. Opt-in only. */
  enclosed?: boolean;
}

/** The JSON body POSTed to `/api/v1/spatial/optimize`. */
export interface OptimizeRequestBody {
  room: { length: number; width: number; height: number };
  batteryWidth: number;
  batteryDepth: number;
  batteryHeight: number;
  batteryCount: number;
  systemVoltage: number;
  /** Sector-preset scoring weights (the engine normalises these). */
  weights: SectorWeights;
  /** EBATT-299: weight of one loaded unit (kg); undefined ⇒ field omitted. */
  unitWeightKg?: number;
  batteryUnits?: BatteryUnits; // EBATT-632 (C1): present iff the body declares enclosed units
}

/**
 * Build the optimize request body, attaching the sector preset's scoring
 * weights. Before P05 the client omitted `weights`, so every layout silently
 * ran the engine's `0.4/0.3/0.3` default.
 */
export function buildOptimizeBody(input: OptimizeBodyInput): OptimizeRequestBody {
  return {
    room: input.room,
    batteryWidth: input.batteryWidth,
    batteryDepth: input.batteryDepth,
    batteryHeight: input.batteryHeight,
    batteryCount: input.batteryCount,
    systemVoltage: input.systemVoltage,
    weights: resolveWeights(input.sectorPreset),
    ...(input.unitWeightKg != null ? { unitWeightKg: input.unitWeightKg } : {}),
    ...(input.enclosed ? { batteryUnits: { kind: "enclosed" as const } } : {}), // EBATT-632 (C1)
  };
}

/**
 * Resolve the sector preset to seed the form with on hydration.
 *
 * Precedence: a stored `project.sectorPreset` that is a valid `SectorPresetId`
 * wins; otherwise default from the project application. `project.sectorPreset`
 * is a free `string | null` (max 40) in the schema, so unknown / stale values
 * are ignored and fall through to the application default.
 */
export function resolveStoredSectorPreset(
  storedPreset: string | null,
  application: ApplicationCategory | null,
): SectorPresetId {
  if (storedPreset != null && Object.prototype.hasOwnProperty.call(SECTOR_PRESETS, storedPreset)) {
    return storedPreset as SectorPresetId;
  }
  return defaultPresetForApplication(application);
}

/** Engine optimize-count cap (mirrors the optimize input schema's MAX_DESIGN_BATTERY_COUNT). */
const MAX_OPTIMIZE_COUNT = MAX_DESIGN_BATTERY_COUNT;

/**
 * Charger-inclusive rack count to send to the optimizer (EBATT-253 Sprint 4).
 *
 * Adds 1 for the charger cabinet when the toggle is on, clamped to the engine's
 * MAX_DESIGN_BATTERY_COUNT cap so the pathological `racksToPlace === MAX_DESIGN_BATTERY_COUNT`
 * case never sends an out-of-range body (plan fallback F3).
 */
export function chargerInclusiveCount(racksToPlace: number, includeCharger: boolean): number {
  return Math.min(racksToPlace + (includeCharger ? 1 : 0), MAX_OPTIMIZE_COUNT);
}

/**
 * Tag the first cabinet as the charger when the toggle is on (EBATT-253 Sprint 4).
 *
 * Returns the scene unchanged when `includeCharger` is false (today's
 * behaviour, byte-identical layout) or when there are no cabinets. When on
 * and slot 0 is a plain `cabinet` (ADR-024), immutably sets its
 * `kind: "chargerCabinet"` so
 * `SpatialCabinet` renders the `CHG-1` tag + charger styling. Applied at BOTH bridge sites
 * (generate + candidate-switch) so the tag survives a candidate switch.
 */
export function applyChargerRole(scene: SceneData, includeCharger: boolean): SceneData {
  if (!includeCharger || scene.cabinets.length === 0) return scene;
  return {
    ...scene,
    cabinets: scene.cabinets.map((cab, i) =>
      i === 0 && cab.kind === "cabinet" ? { ...cab, kind: "chargerCabinet" as const } : cab,
    ),
  };
}

/**
 * Cabinet + battery geometry needed to re-derive per-cabinet layouts when the
 * charger slot's batteries are redistributed. Both values are already in scope
 * at each `applyChargerRole` call site (`useLayoutGeneration.ts`), so nothing
 * new has to be computed to thread them through in Sprint 3.
 */
export interface ChargerEnvelopeInputs {
  cabinetTemplate: CabinetTemplate;
  /** Battery dims in mm — the same object handed to `bridgeCandidateToScene`. */
  battery: { width: number; height: number; depth: number };
  clearances?: Partial<typeof DEFAULT_CLEARANCES>;
}

/**
 * Render the cabinet-mode charger slot at REAL vendor enclosure dims,
 * battery-empty, without losing a single battery (EBATT-405 Sprint 2).
 *
 * Today `bridgeCandidateToScene` distributes batteries across ALL N+1
 * positions, so the CHG-1 slot really does hold ≈ placed/(N+1) batteries —
 * the PRD's premise that it "was already an extra unit" is not true of the
 * code. Simply emptying slot 0 would therefore destroy ~1/(N+1) of the bank,
 * which spec §1.2/§7 forbid. So slot 0's batteries are REDISTRIBUTED into
 * cabinets 1..N (capped at per-cabinet capacity) and any residual that will
 * not fit is surfaced through `batteryOverflow.shortfall` — never dropped
 * silently.
 *
 * The redistribution reuses `distributeBatteries` — the same even-split
 * convention `bridgeCandidateToScene` used to build the distribution being
 * undone — so cabinets 1..N end on exactly the counts the same generate WITHOUT
 * the charger ticked would have produced (spec §3 step 4). Consequence,
 * deliberate and documented: each battery cabinet holds slightly more than it
 * did with the charger absorbing a share.
 *
 * Immutable: the input scene, its cabinets array and every cabinet object are
 * left untouched. Identity (same reference) whenever the envelope does not
 * apply, so the no-DC-system fallback stays byte-identical to today's clone
 * and never gains vendor copy.
 *
 * Deliberately does NOT set `SceneData.dcSystem`: that field is an early
 * return in `bom-generator.ts` which emits only DC line items, so setting it
 * on a cabinet-mode scene would delete the whole battery BOM and report
 * `totalBatteries: 0`. The envelope lands on the distinct `chargerEnvelope`
 * summary instead; the additive BOM line is Sprint 4.
 */
export function applyChargerEnvelope(
  scene: SceneData,
  envelope: ChargerEnvelope | null,
  inputs: ChargerEnvelopeInputs,
): SceneData {
  // Identity guards. `< 2` also covers the empty scene, and deliberately
  // covers the degenerate charger-only scene: with no battery cabinet to
  // receive them, emptying slot 0 would destroy the bank outright, so keep
  // today's clone (no vendor copy attached ⇒ claim↔effect still holds).
  if (envelope === null) return scene;
  if (scene.cabinets.length < 2) return scene;
  if (unitKind(scene.cabinets[0]) !== "chargerCabinet") return scene;

  // Defensive: Sprint 1's resolver already rejects dims ≤ 0, so this is a
  // second line of defence rather than an expected branch.
  const chargerData = enclosureToCabinetData(
    {
      role: "charger",
      heightMm: envelope.heightMm,
      widthMm: envelope.widthMm,
      depthMm: envelope.depthMm,
      description: envelope.description,
    },
    inputs.clearances,
  );
  if (chargerData === null) return scene;

  const mergedClearances = inputs.clearances
    ? { ...DEFAULT_CLEARANCES, ...inputs.clearances }
    : DEFAULT_CLEARANCES;

  // Capacity must be the SAME number bridgeCandidateToScene used to build the
  // distribution being undone (spatial-bridge.ts `maxPerCabinet`), or the
  // redistribution can over- or under-fill by a whole cabinet. That is
  // `computeMaxBatteries`, NOT `computeLayout(...).blocksPerCabinet` — the
  // latter is `min(geometricCapacity, totalBatteryCount)` and so collapses to
  // the count you pass in.
  const maxPerCabinet = computeMaxBatteries(
    inputs.cabinetTemplate,
    inputs.battery,
    mergedClearances,
  );

  // Even split, via the SAME function that built the distribution being undone
  // (`distributeBatteries`, spatial-bridge.ts). Re-spreading the whole bank over
  // the N receiving positions — rather than pouring slot 0 into cabinet 1 until
  // it is full — is what makes the result identical to the same generate with
  // the charger unticked (spec §3 step 4), instead of one crammed cabinet beside
  // half-empty ones. Deterministic: no randomness, no time dependence.
  const totalToPlace = scene.cabinets.reduce((sum, cab) => sum + cab.batteryCount, 0);
  const receivers = distributeBatteries(
    totalToPlace,
    scene.cabinets.length - 1,
    maxPerCabinet,
  );
  const newCounts = [0, ...receivers];
  // Whatever the receiving cabinets could not absorb (they are capped at
  // `maxPerCabinet`) — reported below, never dropped.
  const remaining = totalToPlace - receivers.reduce((sum, n) => sum + n, 0);

  const cabinets: PositionedCabinet[] = scene.cabinets.map((cab, i) => {
    // Slot 0: true-dims, battery-empty. Position/rotation/rackId/violations/
    // role are preserved — the optimizer's conservative slot is untouched.
    if (i === 0) return { ...cab, data: chargerData, batteryCount: 0 };
    if (newCounts[i] === cab.batteryCount) return cab;
    // Mirrors spatial-bridge.ts's per-cabinet recompute, `|| 1` clamp included.
    const layoutResult = computeLayout({
      cabinet: inputs.cabinetTemplate,
      battery: inputs.battery,
      clearances: inputs.clearances ? mergedClearances : undefined,
      totalBatteryCount: newCounts[i] || 1,
    });
    return {
      ...cab,
      data: processBatterySystemData(layoutResult.systemData),
      batteryCount: newCounts[i],
    };
  });

  const summary: ChargerEnvelopeSceneSummary = {
    systemId: envelope.systemId,
    genericSystemId: envelope.genericSystemId,
    description: envelope.description,
    vendorDescription: envelope.vendorDescription,
    heightMm: envelope.heightMm,
    widthMm: envelope.widthMm,
    depthMm: envelope.depthMm,
    reviewStatus: envelope.reviewStatus,
    dataVintage: envelope.dataVintage,
    estimatedLandedCost: envelope.estimatedLandedCost,
    landedCostCurrency: envelope.landedCostCurrency,
    pick: envelope.pick,
    priceIndicative: true,
  };

  const next: SceneData = { ...scene, cabinets, chargerEnvelope: summary };

  // Anything that would not fit must reach the user. A silent drop is a
  // blocking claim↔effect violation, not an edge case.
  if (remaining > 0) {
    const prev = scene.batteryOverflow;
    const placedBefore = scene.cabinets.reduce((sum, c) => sum + c.batteryCount, 0);
    next.batteryOverflow = {
      requested: prev?.requested ?? placedBefore,
      placed: placedBefore - remaining,
      shortfall: (prev?.shortfall ?? 0) + remaining,
      maxPerCabinet,
    };
  }

  return next;
}
