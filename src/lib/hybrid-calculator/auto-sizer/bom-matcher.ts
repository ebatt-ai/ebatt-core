/**
 * BOM Product Matcher — EBATT-109 Sprint 6 Phase 1
 *
 * Extracts battery requirements from a QuickDesignScenario and queries
 * D1 for matching products. Wraps searchBatteries() with capacity-fit scoring.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { QuickDesignScenario } from './types';
import type { BatteryRow } from '@/lib/batteries/schemas';
import { searchBatteries } from '@/lib/batteries/queries';
import type { BatteryVisibility } from '@/lib/batteries/visibility';
import { estimateBatteryCapacityKWh } from '@/lib/hybrid-calculator/cost-model';

// ── Types ────────────────────────────────────────────────────────────────────

export interface BatteryMatchCriteria {
  chemistry: string;
  nominalVoltage: number;
  minCapacityAh: number;
  maxCapacityAh: number;
  requiredAh: number;
  requiredUnits: number;
}

export interface MatchedProduct {
  batteryId: number;
  modelName: string;
  manufacturer: string;
  nominalCapacityAh: number;
  nominalVoltage: number;
  capacityFitScore: number;
  unitsNeeded: number;
  totalKwh: number;
}

// ── Constants ────────────────────────────────────────────────────────────────

const CAPACITY_WINDOW_FRACTION = 0.3;
const EXPANDED_WINDOW_FRACTION = 0.5;
const MAX_RESULTS = 5;
const DEFAULT_CHEMISTRY = 'LiFePO4';

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Derive battery match criteria from a Quick Design scenario.
 * Uses estimateBatteryCapacityKWh to convert kWh → Ah at the scenario voltage.
 */
export function extractBatteryRequirements(
  scenario: QuickDesignScenario,
  chemistry: string = DEFAULT_CHEMISTRY,
): BatteryMatchCriteria | null {
  const { simulationInput } = scenario;
  if (!simulationInput.battery) return null;

  const { nBatt, vDc } = simulationInput.battery;
  if (nBatt === 0 || vDc === 0) return null;

  const capacityKwh = estimateBatteryCapacityKWh(simulationInput);
  if (capacityKwh <= 0) return null;

  // Total bank Ah = kWh * 1000 / voltage, then per-unit Ah = total / nBatt
  const totalAh = (capacityKwh * 1000) / vDc;
  const perUnitAh = totalAh / nBatt;

  return {
    chemistry,
    nominalVoltage: vDc,
    minCapacityAh: perUnitAh * (1 - CAPACITY_WINDOW_FRACTION),
    maxCapacityAh: perUnitAh * (1 + CAPACITY_WINDOW_FRACTION),
    requiredAh: perUnitAh,
    requiredUnits: nBatt,
  };
}

/**
 * Score how well a product's capacity matches the required Ah (0–1).
 * 1.0 = exact match, decreasing linearly with deviation.
 */
export function computeCapacityFit(
  productAh: number,
  requiredAh: number,
): number {
  if (requiredAh <= 0) return 0;
  const ratio = productAh / requiredAh;
  // Perfect match at ratio=1, drops linearly. Clamp to [0, 1].
  const deviation = Math.abs(1 - ratio);
  return Math.max(0, Math.min(1, 1 - deviation));
}

/**
 * Query D1 for battery products matching the criteria.
 * Returns top products sorted by capacity fit score.
 * Widens the search window to ±50% if ±30% returns nothing.
 */
export async function matchBatteryProducts(
  db: D1Database,
  visibility: BatteryVisibility,
  criteria: BatteryMatchCriteria,
): Promise<MatchedProduct[]> {
  let { batteries } = await searchBatteries(db, visibility, {
    chemistry: criteria.chemistry as 'LiFePO4',
    min_capacity: criteria.minCapacityAh,
    max_capacity: criteria.maxCapacityAh,
    page: 1,
    limit: MAX_RESULTS * 2,
  });

  // Widen window if initial search returns nothing
  if (batteries.length === 0) {
    const wider = await searchBatteries(db, visibility, {
      chemistry: criteria.chemistry as 'LiFePO4',
      min_capacity: criteria.requiredAh * (1 - EXPANDED_WINDOW_FRACTION),
      max_capacity: criteria.requiredAh * (1 + EXPANDED_WINDOW_FRACTION),
      page: 1,
      limit: MAX_RESULTS * 2,
    });
    batteries = wider.batteries;
  }

  return batteries
    .map((b: BatteryRow) => toMatchedProduct(b, criteria))
    .sort((a, b) => b.capacityFitScore - a.capacityFitScore)
    .slice(0, MAX_RESULTS);
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function toMatchedProduct(
  battery: BatteryRow,
  criteria: BatteryMatchCriteria,
): MatchedProduct {
  const fitScore = computeCapacityFit(battery.nominal_capacity_ah, criteria.requiredAh);

  // Recalculate units needed for this specific product
  const totalRequiredAh = criteria.requiredAh * criteria.requiredUnits;
  const unitsNeeded = battery.nominal_capacity_ah > 0
    ? Math.ceil(totalRequiredAh / battery.nominal_capacity_ah)
    : criteria.requiredUnits;

  const totalKwh = (unitsNeeded * battery.nominal_capacity_ah * criteria.nominalVoltage) / 1000;

  return {
    batteryId: battery.id,
    modelName: battery.model_name,
    manufacturer: battery.manufacturer,
    nominalCapacityAh: battery.nominal_capacity_ah,
    nominalVoltage: battery.nominal_voltage,
    capacityFitScore: fitScore,
    unitsNeeded,
    totalKwh,
  };
}
