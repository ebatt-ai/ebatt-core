/**
 * EBATT-729 (MT_DV_S10; OD-39, DV-3): the need's rating basis and the comparison that decides
 * whether a standard system may be claimed as a match. Client-safe (no `server-only`): the
 * studio card and the configurator labels format with it; the server matcher compares with it.
 * No conversion between bases: a row quoted at 20 °C is a different basis from a need at 25 °C.
 * The need's basis is never taken from the project's selected battery (ADR-016 (a), (j)).
 */
import {
  disclosesCellSpecificFactor,
  readCapacityRatingBasis,
} from "@/lib/calculations/shared/capacity-rating-basis";
import { roundRatingBasis } from "./rating-basis";
import type { BasisMatch } from "./match-types";
import type { DcRatingBasis } from "./types";

/** The stored volts render to two decimals, or three when the basis states a third. */
const VOLTS_MIN_FRACTION_DIGITS = 2;
const VOLTS_MAX_FRACTION_DIGITS = 3;

export interface NeedRatingBasis {
  /** Rounded as the dc_systems import rounds; null when no full basis is stated. */
  ratingBasis: DcRatingBasis | null;
  /** capacityRatingBasis.endVoltageAppliedToCapacity; null when ratingBasis is null. */
  capacityComputedAtEndVoltage: boolean | null;
  /** True when at least one governing period took its factor at the end voltage; it picks
   *  the caveat sentence when capacityComputedAtEndVoltage is false. null with no basis. */
  anyPeriodAtEndVoltage: boolean | null;
}

export function noNeedBasis(): NeedRatingBasis {
  return { ratingBasis: null, capacityComputedAtEndVoltage: null, anyPeriodAtEndVoltage: null };
}

/** From a stored IEEE 485 result (untrusted JSON). A result saved before EBATT-724, a malformed
 *  field, or a calculation that applied no end voltage (endCellVoltage null) states no basis. */
export function needRatingBasis(ieee485Result: unknown): NeedRatingBasis {
  const b = readCapacityRatingBasis(ieee485Result);
  if (b === null || b.endCellVoltage === null) return noNeedBasis();
  return {
    ratingBasis: roundRatingBasis({
      rateHours: b.rateHours,
      endCellVoltage: b.endCellVoltage,
      refTempC: b.refTempC,
    }),
    capacityComputedAtEndVoltage: b.endVoltageAppliedToCapacity,
    anyPeriodAtEndVoltage:
      b.endVoltageAppliedToCapacity || disclosesCellSpecificFactor(ieee485Result),
  };
}

/** DV-3: equal after rounding both sides → same_basis; both full but unequal → different_basis. */
export function compareRatingBasis(
  need: DcRatingBasis | null,
  row: DcRatingBasis | null,
): BasisMatch {
  if (need === null || row === null) return "not_stated";
  const n = roundRatingBasis(need);
  const r = roundRatingBasis(row);
  return n.rateHours === r.rateHours &&
    n.endCellVoltage === r.endCellVoltage &&
    n.refTempC === r.refTempC
    ? "same_basis"
    : "different_basis";
}

export const RATING_BASIS_NOT_STATED = "Rating basis not stated";

/** "8 h to 1.80 V per cell at 25 °C"; RATING_BASIS_NOT_STATED for null or a payload that
 *  predates EBATT-725 (undefined). Formatting only, from the stored numbers. */
export function formatRatingBasis(b: DcRatingBasis | null | undefined): string {
  if (b === null || b === undefined) return RATING_BASIS_NOT_STATED;
  const volts = b.endCellVoltage.toLocaleString("en-US", {
    minimumFractionDigits: VOLTS_MIN_FRACTION_DIGITS,
    maximumFractionDigits: VOLTS_MAX_FRACTION_DIGITS,
  });
  return `${b.rateHours} h to ${volts} V per cell at ${b.refTempC} °C`;
}
