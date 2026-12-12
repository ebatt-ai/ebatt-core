/**
 * Vendor Matcher — EBATT-109 Sprint 6 Phase 2
 *
 * Thin wrapper around matchManufacturersForQuote() with
 * Quick Design–specific criteria extraction.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { ManufacturerMatch } from '@ebatt/types';
import type { QuickDesignScenario } from './types';
import type { MatchCriteria } from '@/lib/quotes/matching';
import { matchManufacturersForQuote } from '@/lib/quotes/matching';
import { estimateBatteryCapacityKWh } from '@/lib/hybrid-calculator/cost-model';
import { inferRegion } from './sizing-rules';

// ── Types ────────────────────────────────────────────────────────────────────

export interface VendorMatchResult {
  vendors: ManufacturerMatch[];
  matchCriteria: MatchCriteria;
  totalCandidates: number;
}

// ── Constants ────────────────────────────────────────────────────────────────

const MAX_VENDORS = 3;
const DEFAULT_CHEMISTRY = 'LiFePO4';

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Match vendors for a Quick Design scenario.
 * Extracts chemistry, voltage, capacity from the scenario and delegates
 * to the existing quote matching engine.
 */
export async function matchVendorsForScenario(
  db: D1Database,
  scenario: QuickDesignScenario,
  deliveryRegion?: string,
): Promise<VendorMatchResult> {
  const { simulationInput } = scenario;
  const battery = simulationInput.battery;

  const capacityKwh = estimateBatteryCapacityKWh(simulationInput);
  const voltage = battery?.vDc ?? 48;
  const perUnitAh = battery && battery.nBatt > 0 && voltage > 0
    ? (capacityKwh * 1000) / voltage / battery.nBatt
    : undefined;

  // Infer region from scenario location if not provided
  const region = deliveryRegion ?? inferRegion(undefined);

  const criteria: MatchCriteria = {
    chemistry: DEFAULT_CHEMISTRY,
    systemVoltage: voltage,
    minCapacityAh: perUnitAh,
    deliveryRegion: region !== 'global' ? region : undefined,
  };

  const result = await matchManufacturersForQuote(db, criteria);

  return {
    vendors: result.matches.slice(0, MAX_VENDORS),
    matchCriteria: criteria,
    totalCandidates: result.totalCandidates,
  };
}
