/**
 * The engine's lithium result block (ADR-077 / LFP-1), client-safe.
 * Declared here rather than inline in `shared/types.ts`, which is at its cap.
 */
import type {
  LfpStringDesign,
  LithiumLoadStep,
  LithiumRechargeResult,
  LithiumSizingResult,
} from "./lithium-sizing-types";
import type { CurrentMapCell } from "@/lib/batteries/current-map-schemas";

/** The store's cell shape, re-used so the route and bridge pass it without a conversion. */
export type LithiumCurrentMapCell = CurrentMapCell;

/** The stored map with the module it was printed for; the amperes are per module of `moduleAh`. */
export interface LithiumCurrentMapInput {
  cells: readonly LithiumCurrentMapCell[];
  /** The catalogue battery's `nominal_capacity_ah`. */
  moduleAh: number;
}

/** `applied` = every step found a cell; `partial` = at least one step had no cell at or below. */
export type LithiumCurrentMapStatus = "applied" | "partial";

export type LithiumCurrentMapLimitBasis = "continuous" | "short-time";

/** The step that last grew the battery, read at the size before that growth. */
export interface LithiumCurrentMapGoverning {
  /** 0-based index into the duty-cycle step list. */
  stepIndex: number;
  /** The step's current at the current-check voltage, A. */
  amperes: number;
  /** `amperes × (1 + design margin)`: the figure compared with the limit, A. */
  requiredAmperes: number;
  /** The map row's state of charge (%), at or below the step's starting charge. */
  stateOfChargePct: number;
  /** The per-module limit applied, A. */
  limitA: number;
  limitBasis: LithiumCurrentMapLimitBasis;
}

/** One step's map evidence at the final rated Ah. */
export interface LithiumCurrentMapStepCheck {
  stepIndex: number;
  amperes: number;
  /** The starting state of charge on the end-of-life and cold basis (fraction). */
  startStateOfCharge: number;
  /** The map row's state of charge (%), or null when no row is at or below. */
  stateOfChargePct: number | null;
  /** The per-module limit applied, A, or null when the step is uncovered. */
  limitA: number | null;
  limitBasis: LithiumCurrentMapLimitBasis | null;
  /** The step's current per module at the final size, A, or null when uncovered. */
  moduleCurrentA: number | null;
}

export interface LithiumCurrentMapCheck {
  status: LithiumCurrentMapStatus;
  designTemperatureC: number;
  /** The map temperature row applied: the highest at or below the design temperature. */
  appliedTemperatureC: number;
  /** The catalogue module's rated Ah. */
  moduleAh: number;
  /** `ceil(requiredAh / moduleAh)`; differs from the result's racks when the entered rack size differs. */
  modulesRequired: number;
  /** The smallest rated Ah, at or above the other checks, at which every covered step fits. */
  requiredAh: number;
  /** True when the map raised rated Ah above every other check. */
  governed: boolean;
  /** The growth pass's evidence; null when the map did not grow the battery. */
  governing: LithiumCurrentMapGoverning | null;
  /** One entry per duty-cycle step, at the final rated Ah. */
  steps: readonly LithiumCurrentMapStepCheck[];
  /** One or more sentences every surface prints verbatim. */
  messages: readonly string[];
}

/** Appended to `provisional` when any step has no cell at or below its start. */
export const CURRENT_MAP_PARTIAL_STAMP =
  "current map covers only part of the duty cycle";

/** The engine's lithium block: L1's whole result plus the two-voltage disclosure. */
export interface IEEE485LithiumSizing extends LithiumSizingResult {
  /** cellsInSeries x 3.2 V: the ampere-hour conversion voltage. */
  ampereHourVoltage: number;
  /** minOperatingVoltage - cableVoltageDrop, or ampereHourVoltage when none was entered. */
  currentCheckVoltage: number;
  /** The report's voltage line (exact strings in §4.5). */
  voltageNote: string;
  /** Same boundaries as `steps`; amperes at currentCheckVoltage. */
  currentSteps: readonly LithiumLoadStep[];
  minDischargeTemperature: number;
  manufacturer: string | null;
  model: string | null;
  datasheetRevision: string | null;
  /** EBATT-942: the advisory cell-count check; absent on a result saved before it. */
  stringDesign?: LfpStringDesign;
  /** EBATT-945: the recharge and charge-temperature block; absent on a result saved before it. */
  recharge?: LithiumRechargeResult;
  /** EBATT-977: the current-map walk; absent on a result sized without a stored map. */
  currentMap?: LithiumCurrentMapCheck;
}
