import "server-only";

import type { LithiumShortTimeTier } from "@/lib/calculations/shared/lithium-sizing-types";
import type { RapsCheck, RapsChemistry, RapsShortTimeRating, RapsSurgeDemand } from "@/lib/calculations/shared/raps-types";

/** Input for AS/NZS 4509.2 clause 3.4.7.4 surge demand. */
export interface SurgeInput {
  chemistry: RapsChemistry;
  systemVoltage: number;
  designMargin: number;
  surgeDemand?: RapsSurgeDemand;
  leadAcidBlockAh?: number;
  leadAcidRating?: RapsShortTimeRating;
  lithiumTiers?: readonly LithiumShortTimeTier[];
  lithiumContinuousC?: number;
}

/**
 * Sizes the surge string/cell requirement. Returns null when the surge cannot
 * be checked; `sizeRapsChecks` owns the `notChecked` reason and the lithium
 * continuous-rating warning, because this signature has no such channel.
 */
export function sizeSurge(input: SurgeInput): RapsCheck | null {
  if (input.surgeDemand === undefined) return null;
  const surgeA = input.surgeDemand.watts / input.systemVoltage;
  const margin = 1 + input.designMargin;

  if (input.chemistry === "lithium") {
    let ratingC = input.lithiumContinuousC ?? 1;
    for (const tier of input.lithiumTiers ?? []) {
      if (input.surgeDemand.seconds <= tier.durationSeconds && tier.cRating > ratingC) {
        ratingC = tier.cRating;
      }
    }
    const requiredAh = (surgeA * margin) / ratingC;
    return {
      clause: "3.4.7.4",
      clauses: ["3.4.7.4"],
      requiredAh,
      detail: `${surgeA.toFixed(1)} A x ${margin.toFixed(2)} / ${ratingC} C = ${requiredAh.toFixed(1)} Ah`,
    };
  }

  const rating = input.leadAcidRating;
  if (rating === undefined || input.leadAcidBlockAh === undefined) return null;
  if (rating.seconds < input.surgeDemand.seconds) return null;
  const strings = Math.max(1, Math.ceil((surgeA * margin) / rating.amps - 1e-9));
  const requiredAh = strings * input.leadAcidBlockAh;
  return {
    clause: "3.4.7.4",
    clauses: ["3.4.7.4"],
    requiredAh,
    detail:
      `${surgeA.toFixed(1)} A x ${margin.toFixed(2)} / ${rating.amps} A = ` +
      `${strings} string(s) x ${input.leadAcidBlockAh} Ah = ${requiredAh.toFixed(1)} Ah`,
  };
}
