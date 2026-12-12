/**
 * EN 50272-2 hydrogen venting — disclosure text builders.
 * Extracted verbatim from engine-h2-venting.ts by EBATT-819 to bring that file
 * under the 300-line cap. Pure string builders; no calculation.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import type {
  HydrogenVentingInput,
  HydrogenVentingResult,
} from "../shared/types";
import { HYDROGEN_BATTERY_SPECS } from "./tables/gas-evolution";
import {
  CONCENTRATION_BASIS_NOTE,
  STACK_EFFECT_NOTE,
} from "../shared/h2-venting-copy";

/**
 * Generate EN 50272-2 compliance notes.
 */
export function generateComplianceNotes(
  batteryType: string,
  chargingMethod: string,
  calculationMethod: "standard" | "enhanced" = "standard",
): string[] {
  const notes: string[] = [];

  notes.push("Sized per EN 50272-2:2001 for hydrogen venting requirements.");
  // Keep the exact "EN 50272-2 Table 1" substring: EBATT-BUGFIX-2587's deployed
  // probe (leg 4140, RA-2587g) pins it. The edition is named in the parenthetical.
  notes.push(
    `Gas evolution rates from EN 50272-2 Table 1 (EN 50272-2:2001; ${HYDROGEN_BATTERY_SPECS[batteryType]?.name}).`,
  );

  if (calculationMethod === "standard") {
    notes.push("Standard aperture calculation: A = 28 \u00D7 Q (EN 50272-2:2001 cl. 8.3).");
  } else {
    notes.push(STACK_EFFECT_NOTE);
  }

  notes.push(
    `${chargingMethod} charging method applied per operational requirements.`,
  );
  notes.push(CONCENTRATION_BASIS_NOTE);

  return notes;
}

/**
 * Generate calculation warnings.
 */
export function generateWarnings(
  input: HydrogenVentingInput,
  result: HydrogenVentingResult,
): string[] {
  const warnings: string[] = [];

  if (result.hydrogenProduction > 0.1) {
    warnings.push(
      `High hydrogen production rate (${result.hydrogenProduction.toFixed(3)} m\u00B3/h). Ensure adequate ventilation.`,
    );
  }
  if (result.apertureAreaStandard > 1000) {
    warnings.push(
      `Large ventilation apertures required (${result.apertureAreaStandard.toFixed(0)} cm\u00B2). Consider mechanical ventilation.`,
    );
  }
  if (result.airChangesPerHour && result.airChangesPerHour > 10) {
    warnings.push(
      `Very high air change rate (${result.airChangesPerHour.toFixed(1)} ACH). Verify room sealing and ventilation efficiency.`,
    );
  }
  if (input.numCells <= 0 || input.capacityC10 <= 0) {
    warnings.push(
      "Invalid battery configuration. Check cell count and capacity values.",
    );
  }
  if (input.chargingMethod === "Boost" && input.batteryType === "VLA") {
    warnings.push(
      "VLA batteries with boost charging produce maximum hydrogen. Consider continuous ventilation monitoring.",
    );
  }

  return warnings;
}
