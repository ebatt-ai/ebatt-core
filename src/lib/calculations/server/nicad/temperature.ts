import "server-only";

import {
  DERATING_TEMPERATURES_C,
  NICAD_DERATING_CURVES,
  type DeratingCurve,
} from "@/lib/calculations/server/nicad/derating-data";
import {
  NICAD_COLDEST_SIZED_TEMP_C,
  NICAD_RATING_BASIS_TEMP_C,
  NicadSizingInputError,
  type NicadPlateType,
  type NicadPocketPlateType,
} from "@/lib/calculations/shared/nicad-method";

/**
 * Sprint 2 — the pure NiCd derating resolvers. `nicadPerformanceFactor` returns the published
 * performance factor (0 < f ≤ 1) for a plate type, temperature and discharge time; `Tt` is its
 * reciprocal, a multiplier on required capacity (≥ 1). Nothing imports this module in Sprint 2.
 *
 * Source of every number: the committed manufacturer table (`derating-data.ts`, spec 2.3). This
 * module only interpolates it (linear in temperature, linear in the logarithm of time) and applies
 * the short-time and `unknown`-plate rules. No factor is invented here.
 */

const COLD_MESSAGE =
  "NiCd sizing below -20 °C needs a special electrolyte and the battery manufacturer's own data; " +
  "eBatt does not size it.";
const SINTERED_MESSAGE =
  "No published temperature derating is held for sintered plate NiCd cells; below 20 °C use the " +
  "battery manufacturer's own data.";

const POCKET_PLATE_TYPES: readonly NicadPocketPlateType[] = ["L", "M", "H"];

/** One curve at a temperature: linear between adjacent tabulated temperatures, exactly 1 at/above 20. */
function curveAt(curve: DeratingCurve, temperatureC: number): number {
  const temperatures = DERATING_TEMPERATURES_C;
  if (temperatureC >= NICAD_RATING_BASIS_TEMP_C) return 1;
  if (temperatureC <= temperatures[0]) return curve.factors[0];
  for (let i = 1; i < temperatures.length; i += 1) {
    const hi = temperatures[i];
    if (temperatureC <= hi) {
      const lo = temperatures[i - 1];
      const fLo = curve.factors[i - 1];
      const fHi = curve.factors[i];
      return fLo + (fHi - fLo) * ((temperatureC - lo) / (hi - lo));
    }
  }
  return 1;
}

/**
 * One plate type's factor held at its own ends: the fastest curve below its own fastest time and the
 * slowest curve above its own slowest time, interpolated linearly in `ln(minutes)` in between.
 */
function heldFactor(
  plate: NicadPocketPlateType,
  temperatureC: number,
  minutes: number,
): number {
  const curves = NICAD_DERATING_CURVES[plate];
  const fastest = curves[0];
  if (minutes <= fastest.minutes) return curveAt(fastest, temperatureC);
  const last = curves[curves.length - 1];
  if (minutes >= last.minutes) return curveAt(last, temperatureC);
  for (let i = 0; i < curves.length - 1; i += 1) {
    const lo = curves[i];
    const hi = curves[i + 1];
    if (minutes <= hi.minutes) {
      const w =
        (Math.log(minutes) - Math.log(lo.minutes)) /
        (Math.log(hi.minutes) - Math.log(lo.minutes));
      const fLo = curveAt(lo, temperatureC);
      const fHi = curveAt(hi, temperatureC);
      return fLo + (fHi - fLo) * w;
    }
  }
  return curveAt(last, temperatureC);
}

/** The lowest published factor across L, M and H at this temperature and time (each held at its ends). */
function cautiousFactor(temperatureC: number, minutes: number): number {
  return Math.min(
    ...POCKET_PLATE_TYPES.map((plate) => heldFactor(plate, temperatureC, minutes)),
  );
}

function fastestMinutes(plate: NicadPocketPlateType): number {
  return NICAD_DERATING_CURVES[plate][0].minutes;
}

/**
 * The published performance factor (0 < f ≤ 1) for one plate type, temperature and time.
 *
 * For `unknown`, or a time shorter than the plate type's own fastest curve, the lowest of the three
 * pocket plate types' factors is returned, so the cell is never credited with more than any published
 * curve allows. The caller guarantees a finite `temperatureC >= -20`; at and above 20 °C this is 1.
 */
export function nicadPerformanceFactor(
  plate: NicadPocketPlateType | "unknown",
  temperatureC: number,
  minutes: number,
): number {
  if (plate === "unknown") return cautiousFactor(temperatureC, minutes);
  if (minutes < fastestMinutes(plate)) return cautiousFactor(temperatureC, minutes);
  return heldFactor(plate, temperatureC, minutes);
}

export interface NicadDerating {
  readonly plate: NicadPlateType;
  /** Tt = 1 / performance factor. */
  readonly resolveTt: (minutes: number) => number;
  /** True when no published curve for this plate type is as fast as `minutes`. */
  readonly beyondFastestCurve: (minutes: number) => boolean;
}

/**
 * Undefined at and above 20 °C. Throws NicadSizingInputError for a non-finite temperature, below
 * -20 °C, or a sintered plate below 20 °C.
 */
export function resolveNicadDerating(
  temperatureC: number,
  plate: NicadPlateType,
): NicadDerating | undefined {
  if (!Number.isFinite(temperatureC)) throw new NicadSizingInputError(COLD_MESSAGE);
  if (temperatureC >= NICAD_RATING_BASIS_TEMP_C) return undefined;
  if (temperatureC < NICAD_COLDEST_SIZED_TEMP_C) throw new NicadSizingInputError(COLD_MESSAGE);
  if (plate === "sintered") throw new NicadSizingInputError(SINTERED_MESSAGE);
  const pocketPlate: NicadPocketPlateType | "unknown" = plate;
  return {
    plate,
    resolveTt: (minutes: number) => 1 / nicadPerformanceFactor(pocketPlate, temperatureC, minutes),
    beyondFastestCurve: (minutes: number) =>
      plate === "unknown" ? minutes < 1 : minutes < fastestMinutes(plate),
  };
}
