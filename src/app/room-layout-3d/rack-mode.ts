/**
 * Rack-mode pure client core (EBATT-301 Sprint 1, spec §4.2).
 *
 * Every rack-mode decision that is pure — form validation, rack-optimize
 * request bodies, config filtering, placement-input derivation, labels,
 * prune summaries — lives here as unit-testable functions, before any UI
 * or hook consumes them (Sprints 4–5). The generation-core.ts /
 * sector-wiring.ts extraction precedent.
 *
 * The `FormState` import below is type-only — erased at compile time, so
 * no runtime cycle exists. Directional rule (Sprint 4): this module must
 * never VALUE-import from DesignFormPanel (`FormState` stays `import type`);
 * the reverse direction — DesignFormPanel value-importing helpers such as
 * `formatRackConfigLabel` from here — is safe and expected from Sprint 4 on.
 */
import { SEISMIC_CLASSES, type SeismicClass } from "@/lib/calculations/shared/rack-config-schemas";
import type { RackConfigCandidate } from "@/lib/calculations/shared/rack-config-types";
import type { CabinetRow } from "@/lib/cabinets/types";
import { resolveWeights, type SectorPresetId } from "@/lib/spatial/sector-presets";
import type { OptimizeBodyInput } from "./sector-wiring";
import { validateDesignForm, type ValidatedDesignInputs } from "./generation-core";
import type { FormState } from "./DesignFormPanel";

/** Which optimize path Generate runs (EBATT-301; "dc" EBATT-306; "equipment" EBATT-593). */
export type DesignMode = "cabinet" | "rack" | "dc" | "equipment";

export interface ValidatedRackInputs extends ValidatedDesignInputs {
  /** Weight of one battery block (kg); > 0 guaranteed. */
  batteryWeightKg: number;
  /** Seismic demand class; undefined = none. */
  seismicRequirement?: SeismicClass;
}

export type RackDesignValidation =
  | { ok: true; inputs: ValidatedRackInputs }
  | { ok: false; error: string };

/** Exact user-facing strings (spec §4.2 — asserted byte-exact in tests). */
const NO_WEIGHT_ERROR =
  "Open-rack design needs a battery weight (kg) — pick a battery with a datasheet weight or enter one.";
/** Mirrors rackOptimizeInputSchema's weightKg .max(1000) (rack-config-schemas.ts L47). */
const WEIGHT_BOUND_ERROR = "Battery weight must be 1000 kg or less.";

/**
 * Rack-mode form gate: base validateDesignForm (generation-core.ts L33) plus
 * the required-weight rule. Refuses, never guesses (plan P01 assumption).
 */
export function validateRackDesignForm(form: FormState): RackDesignValidation {
  const base = validateDesignForm(form);
  if (!base.ok) return base;

  const batteryWeightKg = parseFloat(form.batteryWeightKg);
  if (isNaN(batteryWeightKg) || batteryWeightKg <= 0) {
    return { ok: false, error: NO_WEIGHT_ERROR };
  }
  if (batteryWeightKg > 1000) {
    return { ok: false, error: WEIGHT_BOUND_ERROR };
  }

  // "" → undefined. A non-"" non-member also maps to undefined — unreachable
  // via the Sprint-4 select (its options are SEISMIC_CLASSES + ""), defensive only.
  const seismicRequirement = (SEISMIC_CLASSES as readonly string[]).includes(form.seismicRequirement)
    ? (form.seismicRequirement as SeismicClass)
    : undefined;

  return {
    ok: true,
    inputs: {
      ...base.inputs,
      batteryWeightKg,
      ...(seismicRequirement !== undefined ? { seismicRequirement } : {}),
    },
  };
}

/**
 * Body for POST /api/v1/racks/optimize — client mirror of rackOptimizeInputSchema
 * (rack-config-schemas.ts L40): battery{widthMm,depthMm,heightMm,weightKg,count},
 * room{lengthM,widthM,heightM}, systemVoltage, seismicRequirement (omitted when
 * undefined), weights (resolveWeights(sectorPreset) — SectorWeights is exactly
 * the three optional keys the schema accepts, sector-presets.ts L31).
 */
export function buildRackOptimizeBody(
  inputs: ValidatedRackInputs,
  systemVoltage: number,
  sectorPreset: SectorPresetId,
): Record<string, unknown> {
  return {
    battery: {
      widthMm: inputs.batteryWidthMm,
      depthMm: inputs.batteryDepthMm,
      heightMm: inputs.batteryHeightMm,
      weightKg: inputs.batteryWeightKg,
      count: inputs.batteryCount,
    },
    room: {
      lengthM: inputs.roomLength,
      widthM: inputs.roomWidth,
      heightM: inputs.roomHeight,
    },
    systemVoltage,
    ...(inputs.seismicRequirement !== undefined
      ? { seismicRequirement: inputs.seismicRequirement }
      : {}),
    weights: resolveWeights(sectorPreset),
  };
}

/** Family filter; "" = identity. Filters by RackConfigCandidate.frameId. */
export function filterConfigs(
  candidates: RackConfigCandidate[],
  frameId: string,
): RackConfigCandidate[] {
  if (frameId === "") return candidates;
  return candidates.filter((c) => c.frameId === frameId);
}

/**
 * Placement inputs for the chosen config — feeds the EXISTING buildOptimizeBody
 * (sector-wiring.ts L58) unchanged.
 */
export function deriveRackSpatialInputs(
  config: RackConfigCandidate,
  frame: CabinetRow,
  inputs: ValidatedRackInputs,
  systemVoltage: number,
  sectorPreset: SectorPresetId,
): OptimizeBodyInput {
  // Same operands as the engine's floorLoadingKgM2 (EBATT-299 §4.3): the
  // spatial figure and the config card figure must agree.
  const loadedRackKg =
    Math.min(config.rackCapacity, inputs.batteryCount) * inputs.batteryWeightKg +
    (frame.frame_weight_kg ?? 0);
  return {
    room: { length: inputs.roomLength, width: inputs.roomWidth, height: inputs.roomHeight },
    batteryWidth: config.footprint.rackWidthM,
    batteryDepth: config.footprint.rackDepthM,
    batteryHeight: frame.height_mm / 1000,
    batteryCount: config.racksNeeded,
    systemVoltage,
    sectorPreset,
    // EBATT-299 client guard (useLayoutGeneration.ts L211–217): only send a
    // weight the optimize schema accepts.
    ...(loadedRackKg > 0 && loadedRackKg <= 50_000 ? { unitWeightKg: loadedRackKg } : {}),
  };
}

/** "C&D 3-tier × 2 racks — cap 120, 87%"-style label for the config select. */
export function formatRackConfigLabel(c: RackConfigCandidate): string {
  return `${c.frameName} ${c.tierCount}-tier × ${c.racksNeeded} racks — cap ${c.totalCapacity}, ${Math.round(c.scores.composite * 100)}%`;
}

/**
 * One-line summary of RackEnumerationStats prune reasons for the empty-result
 * error, e.g. "0 feasible of 14 frames (seismic ×6, tier_ventilation ×8)".
 * Reasons render sorted lexicographically (deterministic); empty `pruned`
 * yields no parenthetical.
 */
export function formatPruneSummary(stats: {
  framesConsidered: number;
  framesFeasible: number;
  pruned: Partial<Record<string, number>>;
}): string {
  const entries = Object.entries(stats.pruned)
    .filter((pair): pair is [string, number] => typeof pair[1] === "number")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([reason, count]) => `${reason} ×${count}`)
    .join(", ");
  const head = `${stats.framesFeasible} feasible of ${stats.framesConsidered} frames`;
  return entries === "" ? head : `${head} (${entries})`;
}
