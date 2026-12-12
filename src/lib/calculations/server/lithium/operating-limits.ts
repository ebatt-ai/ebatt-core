import "server-only";

import { LITHIUM_DEFAULTS } from "@/lib/calculations/shared/lithium-defaults";
import {
  LithiumSizingInputError,
  type LithiumCellChemistry,
  type LithiumFactor,
  type LithiumSizingInput,
} from "@/lib/calculations/shared/lithium-sizing-types";

/** Rule 5: the only sized chemistry. "LiFePO4" is an accepted alias, normalised to "LFP". */
const LFP_NAMES = ["LFP", "LIFEPO4"] as const;

/** Rule 4: default 100 %; a start at or below 1 − usable is refused. */
export function resolveStartingCharge(input: LithiumSizingInput): LithiumFactor {
  const value = input.startingCharge ?? LITHIUM_DEFAULTS.startingCharge;
  if (!Number.isFinite(value) || value <= 0 || value > 1) {
    throw new LithiumSizingInputError("startingCharge must be in (0, 1]");
  }
  const usable = input.factors.usableFraction.value;
  // Same floating-point expression as effectiveUsable in capacity-sizing.ts and the schema.
  if (input.startingCharge !== undefined && usable - (1 - value) <= 0) {
    throw new LithiumSizingInputError(
      `startingCharge ${value} is at or below 1 - usableFraction (${(1 - usable).toFixed(2)}): no capacity remains`,
    );
  }
  return { value, source: input.startingCharge === undefined ? "default" : "entered" };
}

/** Rule 3. Sprint 6: the 55 °C default is enforced and disclosed when none is entered. */
export function resolveMaxDischargeTemperature(input: LithiumSizingInput): LithiumFactor | null {
  const ceiling = input.maxDischargeTemperature ?? LITHIUM_DEFAULTS.maxDischargeTemperature;
  if (!Number.isFinite(ceiling)) {
    throw new LithiumSizingInputError("maxDischargeTemperature must be a finite number");
  }
  if (input.temperatureC > ceiling) {
    throw new LithiumSizingInputError(
      `Temperature ${input.temperatureC} °C is above the maximum discharge temperature ${ceiling} °C`,
    );
  }
  return {
    value: ceiling,
    source: input.maxDischargeTemperature === undefined ? "default" : "entered",
  };
}

/** Rule 5. Sprint 6: an absent chemistry is disclosed as the default LFP. */
export function resolveCellChemistry(
  input: LithiumSizingInput,
): LithiumFactor<LithiumCellChemistry> | null {
  if (input.cellChemistry === undefined) {
    return { value: LITHIUM_DEFAULTS.cellChemistry, source: "default" };
  }
  const normalised = input.cellChemistry.trim().toUpperCase();
  if (!LFP_NAMES.includes(normalised as (typeof LFP_NAMES)[number])) {
    throw new LithiumSizingInputError(
      `Cell chemistry "${input.cellChemistry}" is not sized by LFP-2: this method sizes LFP only`,
    );
  }
  return { value: "LFP", source: "entered" };
}
