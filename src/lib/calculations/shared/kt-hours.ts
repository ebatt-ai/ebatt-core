// EBATT-788 (OD-2): the worksheet's "Kt" column is K_t in hours, the factor an
// engineer multiplies ΔI by. The engine stores a capacity fraction (ADR-016
// ruling (g)); this module converts it for display only and never feeds a value
// back into the engine. No `server-only`: Cosmic, Legacy, the PDF and the §8.A
// probe all import it.
import { IEEE485_OUT_OF_SECTION_CELL } from "./constants-public";
import type { DutyCyclePeriod } from "./types";

/** OD-2: the worksheet column header on every surface. */
export const KT_HOURS_HEADER = "Kt (h)";

/** The certificate's Sizing Results row label: the Kt (h) of the term the engine reports largest (OD-3). */
export const LARGEST_TERM_KT_HOURS_LABEL = "Kt (h) of the largest term";

/**
 * Decimal places Kt (h) prints at, on every surface. Five keeps ΔI × the printed
 * Kt (h) within 0.01 Ah of the printed term up to 1,000 A (EBATT-788 amendment 3).
 */
export const KT_HOURS_DECIMALS = 5;

const MINUTES_PER_HOUR = 60;

/**
 * K_t in hours: (tMinutes / 60) / capacityFraction, so ΔI × ktHours(…) is the
 * engine's signed section term (ieee485-section-walk.ts:90). Null when either
 * argument is not a positive finite number: the engine zeroes both for a
 * period outside the governing section.
 */
export function ktHours(capacityFraction: number, tMinutes: number): number | null {
  if (!Number.isFinite(capacityFraction) || capacityFraction <= 0) return null;
  if (!Number.isFinite(tMinutes) || tMinutes <= 0) return null;
  return tMinutes / MINUTES_PER_HOUR / capacityFraction;
}

/** The printed worksheet cell: Kt (h) at KT_HOURS_DECIMALS, or the out-of-section dash. */
export function formatKtHours(capacityFraction: number, tMinutes: number): string {
  const hours = ktHours(capacityFraction, tMinutes);
  return hours === null ? IEEE485_OUT_OF_SECTION_CELL : hours.toFixed(KT_HOURS_DECIMALS);
}

/** The two period fields the worst-case conversion reads. */
export type PeriodTime = Pick<DutyCyclePeriod, "periodNumber" | "timeToEnd">;

/** The certificate's inputs; each may be absent on a stored record (#1987). */
export interface WorstCaseKtSource {
  worstCaseKt?: number;
  worstCaseKtPeriod?: number;
  periods?: ReadonlyArray<PeriodTime>;
}

export type WorstCaseKtHours =
  | { kind: "hours"; hours: number; period: number }
  | { kind: "no-section" }
  | { kind: "not-recorded" };

/**
 * Kt (h) of the largest term in the governing section. "no-section" when the
 * engine reports worstCaseKtPeriod 0; "not-recorded" when the fraction, the
 * period number or that period's timeToEnd is missing. Never falls back to
 * printing the fraction under an hours label.
 */
export function worstCaseKtHours(source: WorstCaseKtSource): WorstCaseKtHours {
  const { worstCaseKt, worstCaseKtPeriod } = source;
  if (typeof worstCaseKt !== "number" || !Number.isFinite(worstCaseKt)) return { kind: "not-recorded" };
  if (worstCaseKtPeriod === 0) return { kind: "no-section" };
  if (worstCaseKtPeriod === undefined) return { kind: "not-recorded" };
  const period = source.periods?.find((p) => p.periodNumber === worstCaseKtPeriod);
  const hours = period === undefined ? null : ktHours(worstCaseKt, period.timeToEnd);
  return hours === null ? { kind: "not-recorded" } : { kind: "hours", hours, period: worstCaseKtPeriod };
}

/**
 * The period times of a stored `sizing_result_json.periods`, or undefined when
 * it is not an array or any entry lacks a finite periodNumber or timeToEnd.
 * Used by the design-package compiler, which otherwise drops `periods`.
 */
export function readStoredPeriodTimes(value: unknown): PeriodTime[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows = value.map((entry: unknown) => {
    const p = (entry ?? {}) as Record<string, unknown>;
    return { periodNumber: p.periodNumber, timeToEnd: p.timeToEnd };
  });
  const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  return rows.every((r) => finite(r.periodNumber) && finite(r.timeToEnd))
    ? (rows as PeriodTime[])
    : undefined;
}
