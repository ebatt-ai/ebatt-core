/**
 * EN 50272-2 Hydrogen Venting Calculation Engine
 * Implements the complete hydrogen venting calculation method.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import type { HydrogenVentingInput, HydrogenVentingResult } from "../shared/types";
import {
  EN_50272_2_CONSTANTS,
  GAS_EVOLUTION_CURRENTS,
  STACK_EFFECT_CONSTANTS,
} from "./tables/gas-evolution";
import {
  generateComplianceNotes,
  generateWarnings,
} from "./engine-h2-venting-notes";
import { APERTURE_FLOOR_NOTE } from "../shared/h2-venting-copy";
import { calculateSafetyDistanceMm } from "./safety-distance";

// Public surface preserved for importers of this module.
export { generateComplianceNotes, generateWarnings } from "./engine-h2-venting-notes";
export { APERTURE_FLOOR_NOTE };

/**
 * Calculate the TRUE hydrogen generation rate Qh2 (display-only, informational).
 * Formula: Qh2 = 0.42e-3 x n x Igas x C10 / 1000 (m3/h)
 *
 * This is the raw volume of H2 evolved — NOT the required ventilation air flow.
 * The required flow is Q (see calculateComplianceVentilationFlow), whose 0.05
 * coefficient already embeds the v=24 dilution below 4% LEL and the s=5 safety
 * factor, so the two must not be conflated.
 */
export function calculateHydrogenProduction(
  batteryType: string,
  chargingMethod: string,
  numCells: number,
  capacityC10: number,
): number {
  if (numCells <= 0 || capacityC10 <= 0) return 0;

  const gasEvolutionCurrent =
    GAS_EVOLUTION_CURRENTS[batteryType]?.[chargingMethod] ?? 0;

  return (
    (EN_50272_2_CONSTANTS.HYDROGEN_GENERATION_COEFFICIENT *
      numCells *
      gasEvolutionCurrent *
      capacityC10) /
    1000
  );
}

/**
 * Calculate the required ventilation air flow Q per EN 50272-2.
 * Formula: Q = 0.05 x n x Igas x C10 / 1000 (m3/h)
 *
 * The 0.05 coefficient (= v*q*s = 24 dilution-below-4%-LEL x 0.42e-3 m3/Ah
 * x 5 safety) already accounts for dilution and safety, so Q IS the required
 * ventilation air flow — it is NOT raw hydrogen production and must NOT be
 * diluted a second time against a target concentration.
 */
export function calculateComplianceVentilationFlow(
  batteryType: string,
  chargingMethod: string,
  numCells: number,
  capacityC10: number,
): number {
  if (numCells <= 0 || capacityC10 <= 0) return 0;

  const gasEvolutionCurrent =
    GAS_EVOLUTION_CURRENTS[batteryType]?.[chargingMethod] ?? 0;

  return (
    (EN_50272_2_CONSTANTS.HYDROGEN_COEFFICIENT *
      numCells *
      gasEvolutionCurrent *
      capacityC10) /
    1000
  );
}

/**
 * Calculate air changes per hour.
 */
export function calculateAirChanges(
  ventilationFlow: number,
  roomVolume: number,
  batteryVolume: number = 0,
): number {
  const netVolume = roomVolume - batteryVolume;
  if (netVolume <= 0) return 0;
  return ventilationFlow / netVolume;
}

/**
 * Calculate aperture area per EN 50272-2 standard formula.
 * Formula: A = 28 x Q (cm2)
 */
export function calculateApertureAreaStandard(ventilationFlow: number): number {
  if (ventilationFlow <= 0) return EN_50272_2_CONSTANTS.MINIMUM_APERTURE_AREA;
  const area = EN_50272_2_CONSTANTS.APERTURE_COEFFICIENT * ventilationFlow;
  return Math.max(EN_50272_2_CONSTANTS.MINIMUM_APERTURE_AREA, area);
}

/**
 * Calculate aperture area with stack effect enhancement.
 * Uses thermal buoyancy equation: Q = Cd x A x sqrt(2gh x dT/T)
 */
export function calculateApertureAreaWithStackEffect(
  ventilationFlow: number,
  heightDifference: number,
  deltaT: number = STACK_EFFECT_CONSTANTS.DEFAULT_DELTA_T,
): number {
  if (ventilationFlow <= 0) return EN_50272_2_CONSTANTS.MINIMUM_APERTURE_AREA;
  if (heightDifference <= 0)
    return calculateApertureAreaStandard(ventilationFlow);

  const { DISCHARGE_COEFFICIENT, GRAVITY, AMBIENT_TEMP_K } =
    STACK_EFFECT_CONSTANTS;

  const velocity =
    DISCHARGE_COEFFICIENT *
    Math.sqrt((2 * GRAVITY * heightDifference * deltaT) / AMBIENT_TEMP_K);

  if (velocity <= 0) return calculateApertureAreaStandard(ventilationFlow);

  const area = (ventilationFlow / 3600 / velocity) * 10000;
  const standardArea = calculateApertureAreaStandard(ventilationFlow);
  return Math.max(
    EN_50272_2_CONSTANTS.MINIMUM_APERTURE_AREA,
    Math.max(area, standardArea),
  );
}

/**
 * Calculate equivalent circular diameter from area.
 */
export function calculateEquivalentDiameter(area: number): number {
  return 2 * Math.sqrt(area / Math.PI);
}

/**
 * Generate recommendations based on calculation inputs.
 */
export function generateRecommendations(
  batteryType: string,
  chargingMethod: string,
  airChanges: number,
  apertureArea: number,
  roomVolume: number,
  ambientTemp: number = 25,
  altitude: number = 0,
): string[] {
  const recommendations: string[] = [];

  if (batteryType === "VLA") {
    recommendations.push(
      "Flooded batteries produce the most hydrogen. Consider VRLA if ventilation is constrained.",
    );
  }
  if (chargingMethod === "Boost") {
    recommendations.push(
      "Boost charging significantly increases hydrogen production. Ensure ventilation is running before and during charging.",
    );
  }
  if (apertureArea > 500) {
    recommendations.push(
      "Large natural ventilation openings required. Consider mechanical ventilation for better control.",
    );
  }
  if (airChanges > 5) {
    recommendations.push(
      "High air change rate required. Mechanical ventilation with hydrogen sensors is recommended.",
    );
  }
  if (altitude > 1000) {
    recommendations.push(
      "At higher altitudes, gas volumes increase. Ensure ventilation calculations account for reduced air pressure.",
    );
  }
  if (ambientTemp > 35) {
    recommendations.push(
      "High ambient temperatures increase gas evolution. Consider additional cooling or ventilation capacity.",
    );
  }
  if (roomVolume < 10) {
    recommendations.push(
      "Small battery room requires careful ventilation design. Consider hydrogen detection systems.",
    );
  }
  if (airChanges > 0 && airChanges < 1) {
    recommendations.push(
      "Very low air change rate. Verify calculations and consider additional ventilation measures.",
    );
  }

  return recommendations;
}

/**
 * Main EN 50272-2 compliant hydrogen venting calculation.
 */
export function calculateHydrogenVenting(
  input: HydrogenVentingInput,
): HydrogenVentingResult {
  // Compliance ventilation air flow Q per EN 50272-2 — this IS the required
  // flow (0.05 already embeds dilution + safety); it drives aperture and ACH.
  const ventilationFlow = calculateComplianceVentilationFlow(
    input.batteryType,
    input.chargingMethod,
    input.numCells,
    input.capacityC10,
  );

  // True hydrogen generation Qh2 — display-only, informational (NOT the flow).
  const hydrogenProduction = calculateHydrogenProduction(
    input.batteryType,
    input.chargingMethod,
    input.numCells,
    input.capacityC10,
  );

  const apertureAreaStandard = calculateApertureAreaStandard(ventilationFlow);

  let apertureAreaEnhanced: number | undefined;
  if (input.heightDifference && input.heightDifference > 0) {
    apertureAreaEnhanced = calculateApertureAreaWithStackEffect(
      ventilationFlow,
      input.heightDifference,
      input.temperatureDifference,
    );
  }

  const finalApertureArea = apertureAreaEnhanced || apertureAreaStandard;

  // The floor governs only when the reported area IS the floor and the formula
  // would have produced less. At exactly 28·Q = 100 the two coincide, so no
  // disclosure is emitted (`<`, not `<=`).
  const apertureFloorApplied =
    finalApertureArea === EN_50272_2_CONSTANTS.MINIMUM_APERTURE_AREA &&
    EN_50272_2_CONSTANTS.APERTURE_COEFFICIENT * ventilationFlow <
      EN_50272_2_CONSTANTS.MINIMUM_APERTURE_AREA;

  const equivalentDiameter = calculateEquivalentDiameter(finalApertureArea);

  let airChangesPerHour: number | undefined;
  if (input.roomVolume && input.roomVolume > 0) {
    airChangesPerHour = calculateAirChanges(
      ventilationFlow,
      input.roomVolume,
      input.batteryVolume || 0,
    );
  }

  const gasEvolutionCurrent =
    GAS_EVOLUTION_CURRENTS[input.batteryType]?.[input.chargingMethod] ?? 0;

  const recommendations = generateRecommendations(
    input.batteryType,
    input.chargingMethod,
    airChangesPerHour || 0,
    finalApertureArea,
    input.roomVolume || 0,
  );

  const complianceNotes = generateComplianceNotes(
    input.batteryType,
    input.chargingMethod,
    apertureAreaEnhanced ? "enhanced" : "standard",
  );
  if (apertureFloorApplied) complianceNotes.push(APERTURE_FLOOR_NOTE);

  const result: HydrogenVentingResult = {
    hydrogenProduction,
    ventilationFlow,
    apertureAreaStandard,
    apertureAreaEnhanced,
    equivalentDiameter,
    safetyDistanceMm: calculateSafetyDistanceMm(gasEvolutionCurrent, input.capacityC10),
    airChangesPerHour,
    gasEvolutionCurrent,
    recommendations,
    complianceNotes,
    warnings: [],
  };

  result.warnings = generateWarnings(input, result);

  return result;
}
