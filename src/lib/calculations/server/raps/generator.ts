import "server-only";

import { RAPS_DEFAULTS } from "@/lib/calculations/shared/raps-defaults";
import { RapsSizingInputError, type RapsFactor, type RapsGeneratorControlPoints, type RapsSizingInput } from "@/lib/calculations/shared/raps-types";

/**
 * AS/NZS 4509.2 clauses 3.4.7.6 (days of autonomy) and 3.4.7.7 (generator
 * control points). Generator points derive both limits and cite 3.4.7.7; the
 * direct form requires `daysOfAutonomy` and, for lead-acid, a depth.
 */
export function resolveAutonomyAndDepth(input: RapsSizingInput): { daysOfAutonomy: RapsFactor; maxDepthOfDischarge: RapsFactor; generator: RapsGeneratorControlPoints | null } {
  const generator = input.generatorControlPoints;
  if (generator !== undefined) {
    if (input.daysOfAutonomy !== undefined || input.maxDepthOfDischarge !== undefined) {
      throw new RapsSizingInputError(
        "Send generatorControlPoints or daysOfAutonomy/maxDepthOfDischarge, not both",
      );
    }
    if (generator.startSoc >= generator.stopSoc) {
      throw new RapsSizingInputError("generator control points need stopSoc above startSoc");
    }
    return {
      daysOfAutonomy: { value: generator.serviceIntervalDays, source: "entered" },
      maxDepthOfDischarge: { value: generator.stopSoc - generator.startSoc, source: "entered" },
      generator,
    };
  }

  const days = input.daysOfAutonomy;
  if (days === undefined) {
    throw new RapsSizingInputError("daysOfAutonomy or generatorControlPoints is required");
  }
  const depth =
    input.maxDepthOfDischarge ??
    input.lithium?.usableFraction ??
    (input.chemistry === "lithium" ? RAPS_DEFAULTS.lithiumUsableFraction : undefined);
  if (depth === undefined) {
    throw new RapsSizingInputError("maxDepthOfDischarge is required for lead-acid");
  }
  // An entered usableFraction supplies the depth, so the label follows the data,
  // not the field the operator happened to use (plan "Recorded refinement").
  const entered =
    input.maxDepthOfDischarge !== undefined || input.lithium?.usableFraction !== undefined;
  return {
    daysOfAutonomy: { value: days, source: "entered" },
    maxDepthOfDischarge: { value: depth, source: entered ? "entered" : "default" },
    generator: null,
  };
}
