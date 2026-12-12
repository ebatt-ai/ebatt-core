/**
 * DC power system sizing engine (EBATT-303, PRD FR-401).
 * Formula-for-formula port of ethos battery_calculator/calculations.py;
 * every function cites its source lines. Deterministic: no randomness,
 * no time reads, no D1 — catalog rows are passed in by the caller.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import type {
  DcCatalogSystemInput,
  DcRecommendationResult,
  DcRecommendedSystem,
  DcRecommendOptions,
  DcSystemCalculationInput,
  DcSystemDemandResult,
  DcSystemRequirement,
} from "../../shared/dc-system-types";
import { DC_MAX_RECOMMEND_OPTIONS } from "../../shared/dc-system-types";
import { DESIGN_AID_NOTE } from "../../shared/reference-only-parameters";
import {
  BATTERY_AGING_FACTOR,
  DcSystemEngineError,
  INDICATIVE_USD_PER_UNIT,
  capacityRatingFactorFor,
  deliveryCostFactorFor,
  temperatureCorrectionFactorFor,
  temperatureCorrectionNoticeFor,
} from "./tables";

// Declared in ./tables (plan D1 — avoids an engine ↔ tables import cycle);
// re-exported here so consumers import the spec §4.4 contract from engine.ts.
export { DcSystemEngineError } from "./tables";
export type { DcSystemEngineErrorCode } from "./tables";

/** calculations.py calculate() L156–183, numeric portion. */
export function computeDcSystemDemand(
  input: DcSystemCalculationInput,
): DcSystemDemandResult {
  // FIRST-vs-LONGEST: asked and CLOSED — the question is unreachable, not merely
  // unimportant (EBATT-465 finding F2, spec §2.5). dc-system-schemas.ts:43-46 refines
  // `loads.filter(isContinuous).length === 1` on all three entry points, so "first" and
  // "longest continuous" are THE SAME LOAD BY CONSTRUCTION. The 430-row corpus agrees:
  // max continuous loads on any row = 1, rows where first ≠ longest continuous = 0.
  //
  // What makes this note load-bearing rather than reassurance: the rule that WOULD differ
  // is longest-of-ALL-loads (continuous or not), and it is wrong. It picks a different load
  // on 28 of 430 rows, and a different FACTOR on 21 of 430 — the factor count is measured
  // against the POST-FLIP piecewise-linear curve (tables.ts:192). It was 20 under the step
  // table bd95b5a7 retired, and the row that moved is a 298-min continuous load against a
  // 300-min longest-of-all: the step table scored both 1.1, the curve separates them as
  // 1.1606666666666667 vs 1.16 (both doubles are already in the tree at
  // dc-system-duration-deviations.ts:85-86). Re-derive by re-pricing the corpus under
  // whichever curve is shipped — do not carry these two numbers across a curve change.
  // That is enforced, not advised: dcsc-counterfactual-count-guard.test.ts parses the two
  // figures OUT OF THE SENTENCE ABOVE and compares them to the corpus re-priced under the
  // live capacityRatingFactorFor on every `npm test` (dc-system-duration-curve.test.ts
  // cases 12/12b recount the same pair). The guard anchors on that wording, so rewording it
  // is a deliberate re-point. Ties are broken first-wins; last-wins would report 29, not 28.
  //
  // The claim is about LOAD SELECTION, not factor fidelity: the corpus was priced off the
  // first continuous load. Re-pricing all 430 rows under the step table the corpus was
  // GENERATED with, first-continuous reproduces the stored factor on 430 of 430 rows where
  // longest-of-all manages only 410. Factor fidelity is a SEPARATE axis that Sprint 3 gave up
  // deliberately — dc-system-duration-deviations.ts:70 registers 62 of 430 fixtures moving
  // off their stored factor, all upward, by owner ruling.
  //
  // Pinned by dc-system-engine.test.ts cases 16-17 (the refine, and a fixture whose
  // non-continuous loads are longer). Do not reopen this without new corpus evidence.
  const continuous = input.loads.find((l) => l.isContinuous); // L26–29: first
  if (!continuous) {
    throw new DcSystemEngineError("no_continuous_load", "A continuous load is required");
  }
  const growth = input.futureGrowthContingencyPercent / 100; // L9–10
  const margin = input.designMarginPercent / 100;
  const depthOfDischarge = input.depthOfDischargePercent / 100;
  const rechargeRate = input.rechargeRatePercent / 100;

  const totalLoadWatts = input.loads.reduce((sum, l) => sum + l.powerWatts, 0); // L22–24
  const totalEnergyDemandWh = input.loads.reduce(
    (sum, l) => sum + l.powerWatts * (l.durationMinutes / 60),
    0,
  ); // L31–35
  const designEnergyDemandWh = totalEnergyDemandWh * (1 + growth + margin); // L37–39
  const batteryTemperatureCorrectionFactor =
    temperatureCorrectionFactorFor(input.batteryTemperatureDegreesC); // L41–45
  const capacityRatingFactor = capacityRatingFactorFor(continuous.durationMinutes); // L15–20
  const optimumBatteryCapacityAh =
    (designEnergyDemandWh * BATTERY_AGING_FACTOR * batteryTemperatureCorrectionFactor *
      capacityRatingFactor) /
    (input.nominalBatteryVoltage * depthOfDischarge); // L47–48
  const continuousLoadCurrentA = continuous.powerWatts / input.nominalBatteryVoltage; // L50–51
  const optimumChargerContinuousRatingA =
    optimumBatteryCapacityAh * rechargeRate + continuousLoadCurrentA; // L53–54

  // EBATT-462 Sprint 3: the disclosure channel. ALWAYS an array (the safety
  // contract, dc-system-types.ts) — an absent disclosure and an empty one must
  // not look alike. Below Table 1's 4.4 °C floor the factor above is clamped and
  // is not an IEEE 485 conformant value; say so rather than shipping it silently.
  const warnings: string[] = [];
  const temperatureNotice = temperatureCorrectionNoticeFor(input.batteryTemperatureDegreesC);
  if (temperatureNotice !== null) warnings.push(temperatureNotice);

  return {
    batteryAgingFactor: BATTERY_AGING_FACTOR,
    capacityRatingFactor,
    batteryTemperatureCorrectionFactor,
    totalLoadWatts,
    totalEnergyDemandWh,
    designEnergyDemandWh,
    optimumBatteryCapacityAh,
    continuousLoadCurrentA,
    optimumChargerContinuousRatingA,
    warnings,
    capacityBasisNote: DESIGN_AID_NOTE, // ADR-017 (e), EBATT-466 — static, never computed
  };
}

/** calculations.py L84: earth_radius = 6371.0 km. */
const EARTH_RADIUS_KM = 6371.0;

/** calculations.py L82–95, earth radius 6371.0 km. Exported for tests.
 *  Degrees→radians inline — Django's get_lat_lng_radians (L79–80) string
 *  parsing is deliberately not ported; the engine takes numbers per
 *  DcCatalogSystemInput's doc comment. */
export function haversineDistanceKm(
  fromLatDeg: number,
  fromLngDeg: number,
  toLatDeg: number,
  toLngDeg: number,
): number {
  const fromLat = (fromLatDeg * Math.PI) / 180;
  const fromLng = (fromLngDeg * Math.PI) / 180;
  const toLat = (toLatDeg * Math.PI) / 180;
  const toLng = (toLngDeg * Math.PI) / 180;
  const deltaLat = toLat - fromLat; // L88
  const deltaLng = toLng - fromLng;
  const a =
    Math.sin(deltaLat / 2) * Math.sin(deltaLat / 2) +
    Math.cos(fromLat) * Math.cos(toLat) * Math.sin(deltaLng / 2) * Math.sin(deltaLng / 2); // L90–92
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)); // L93
  return EARTH_RADIUS_KM * c; // L94
}

/** calculations.py L56–61: voltage ===, chargerAmps ≥, batteryAh ≥. */
export function filterCandidateSystems(
  requirement: DcSystemRequirement,
  candidates: readonly DcCatalogSystemInput[],
): DcCatalogSystemInput[] {
  return candidates.filter(
    (s) =>
      s.batteryVoltage === requirement.nominalBatteryVoltage &&
      s.chargerAmps >= requirement.optimumChargerContinuousRatingA &&
      s.batteryCapacityAmpHours >= requirement.optimumBatteryCapacityAh,
  );
}

/** calculations.py L107–112 (to_rate ÷ from_rate) transposed for the static
 *  base-per-unit table: USD_PER_UNIT[from] ÷ USD_PER_UNIT[to] (spec §4.5).
 *  Unknown from OR to currency → typed throw (unsupported_currency). */
function currencyConversionFactor(fromCurrency: string, toCurrency: string): number {
  const from = INDICATIVE_USD_PER_UNIT[fromCurrency];
  const to = INDICATIVE_USD_PER_UNIT[toCurrency];
  if (from === undefined || to === undefined) {
    throw new DcSystemEngineError(
      "unsupported_currency",
      `Unsupported landed-cost currency conversion: ${fromCurrency} -> ${toCurrency}`,
    );
  }
  return from / to;
}

/** calculations.py L69–70: typical charger heat load, 10 % of rated output at
 *  1.25 × nominal voltage. Exported for the publisher plausibility check
 *  (EBATT-671); recommendDcSystems' figure is unchanged. */
export function estimateTypicalHeatLoadW(chargerAmps: number, batteryVoltage: number): number {
  return chargerAmps * (batteryVoltage * 1.25) * 0.1; // L69–70
}

/** Ranks filtered candidates; returns cheapest + smallest (or nulls) and up to
 *  DC_MAX_RECOMMEND_OPTIONS options by landed cost. */
export function recommendDcSystems(
  requirement: DcSystemRequirement,
  candidates: readonly DcCatalogSystemInput[],
  options: DcRecommendOptions,
): DcRecommendationResult {
  const feasible = filterCandidateSystems(requirement, candidates); // L56–61
  const deliveryEstimated = options.delivery !== undefined;
  const evaluated = feasible.map((system) => {
    const deliveryCostFactor = options.delivery
      ? deliveryCostFactorFor(haversineDistanceKm(
          system.originLatitudeDeg, system.originLongitudeDeg,
          options.delivery.latitudeDeg, options.delivery.longitudeDeg,
        )) // L97–102, L113
      : 1.0; // explicit no-estimate state (§4.1 DcRecommendOptions)
    const conversion = currencyConversionFactor(system.currencyType, options.landedCostCurrency); // L107–112
    return {
      system,
      surplusChargingCapacity:
        1 - requirement.optimumChargerContinuousRatingA / system.chargerAmps, // L63–64
      surplusBatteryCapacity:
        1 - requirement.optimumBatteryCapacityAh / system.batteryCapacityAmpHours, // L66–67
      typicalHeatLoadW: estimateTypicalHeatLoadW(system.chargerAmps, system.batteryVoltage), // L69–70
      footprintSqMm:
        system.chargerEnclosureWidthMm * system.chargerEnclosureDepthMm +
        system.batteryEnclosureWidthMm * system.batteryEnclosureDepthMm, // models.py L48–51
      genericSystemId:
        `${system.batteryVoltage}V.${system.chargerAmps}A.${system.batteryCapacityAmpHours}Ah`,
      landedCostCurrencyConversion: conversion,
      deliveryCostFactor,
      estimatedLandedCost: system.totalPrice * conversion * deliveryCostFactor, // L114
      landedCostCurrency: options.landedCostCurrency,
    };
  });
  const byId = (a: DcRecommendedSystem, b: DcRecommendedSystem) => a.system.id - b.system.id;
  const byCost = [...evaluated].sort(
    (a, b) => a.estimatedLandedCost - b.estimatedLandedCost || byId(a, b),
  ); // L116 with deterministic tie-break (§4.5)
  const cheapest = byCost[0] ?? null;
  const smallest = [...evaluated].sort(
    (a, b) =>
      a.footprintSqMm - b.footprintSqMm ||
      a.estimatedLandedCost - b.estimatedLandedCost ||
      byId(a, b),
  )[0] ?? null; // NEW logic — no Django reference (§2.1 item 11)
  return {
    cheapest,
    smallest,
    options: byCost.slice(0, DC_MAX_RECOMMEND_OPTIONS),
    candidateCount: feasible.length,
    deliveryEstimated,
  };
}
