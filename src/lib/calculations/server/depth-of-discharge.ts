/**
 * Depth-of-discharge verdict — ADR-018 (b.11).
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import { BATTERY_SPECS } from "./tables/battery-specs";
import type { DutyCyclePeriod, IEEE485BatteryType } from "../shared/types";

export const MAX_DOD_WARNING_PREFIX =
  "Depth of discharge exceeds the rated maximum";

/**
 * ADR-018 (b.11). This module exists to WARN, never to SIZE. Nothing it
 * exports may be multiplied into `requiredCellCapacity`: ruling (b) puts
 * depth of discharge outside the IEEE 485 method entirely, and
 * `ieee485-reference-only-parameters-guard.test.ts` enforces that statically.
 */
export interface DepthOfDischargeVerdict {
  /** Ampere-hours the duty cycle withdraws. */
  withdrawnAh: number;
  /** withdrawnAh / sizedCapacityAh. A FRACTION, never a percentage. */
  achievedDod: number;
  /** BATTERY_SPECS[chemistry].maxDOD. A FRACTION (EBATT-440 Sprint 3). */
  ratedMaxDod: number;
  /** Strictly greater-than. Equality does not warn — see §5 Sprint 1 case 4. */
  exceedsRated: boolean;
}

export function withdrawnAmpHours(periods: DutyCyclePeriod[]): number {
  // `loadAtEnd x duration` — the same pair `calculateLoadAnalytics` reduces
  // over at engine-ieee485.ts:441-444 to build `avgCurrent`. Deliberately NOT
  // `avgCurrent x totalDurationHours`: that couples this verdict to analytics
  // semantics that may change. Sprint 1 case 6 asserts the two agree today.
  return periods.reduce((ah, p) => ah + (p.loadAtEnd * p.duration) / 60, 0);
}

export function evaluateDepthOfDischarge(
  periods: DutyCyclePeriod[],
  sizedCapacityAh: number,
  batteryType: IEEE485BatteryType,
): DepthOfDischargeVerdict {
  const withdrawnAh = withdrawnAmpHours(periods);
  const ratedMaxDod = BATTERY_SPECS[batteryType].maxDOD;

  // D1: a non-positive divisor yields Infinity/NaN and makes `exceedsRated`
  // silently false via NaN comparison — a wrong answer arrived at by
  // accident. Guard explicitly, mirroring `calculateLoadAnalytics`'s own
  // `totalDuration > 0 ? … : 0` idiom in this same engine file.
  if (sizedCapacityAh <= 0) {
    return { withdrawnAh, achievedDod: 0, ratedMaxDod, exceedsRated: false };
  }

  const achievedDod = withdrawnAh / sizedCapacityAh;
  const exceedsRated = achievedDod > ratedMaxDod;

  return { withdrawnAh, achievedDod, ratedMaxDod, exceedsRated };
}
