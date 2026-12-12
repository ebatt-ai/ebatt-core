import "server-only";

import type { NicadPocketPlateType } from "@/lib/calculations/shared/nicad-method";

export const DERATING_TEMPERATURES_C = [-20, -15, -10, -5, 0, 5, 10, 15, 20] as const;

export interface DeratingCurve {
  readonly minutes: number;
  /** Published performance factor, one per DERATING_TEMPERATURES_C entry. */
  readonly factors: readonly number[];
}

/**
 * SPEC 2.3, fastest curve first. Source, edition and method: docs/ops/nicd-derating/README.md.
 * The published factor is the fraction of performance left (1.00 or less); the reciprocal `Tt`
 * belongs to Sprint 2's resolver, not this table.
 */
export const NICAD_DERATING_CURVES: Readonly<
  Record<NicadPocketPlateType, readonly DeratingCurve[]>
> = {
  L: [
    // 60 minutes
    { minutes: 60, factors: [0.5, 0.58, 0.66, 0.73, 0.8, 0.86, 0.92, 0.96, 1.0] },
    // 300 minutes
    { minutes: 300, factors: [0.67, 0.74, 0.8, 0.85, 0.9, 0.94, 0.98, 1.0, 1.0] },
  ],
  M: [
    // 15 minutes
    { minutes: 15, factors: [0.5, 0.57, 0.64, 0.71, 0.77, 0.83, 0.89, 0.95, 1.0] },
    // 60 minutes
    { minutes: 60, factors: [0.58, 0.65, 0.71, 0.77, 0.83, 0.88, 0.94, 0.99, 1.0] },
    // 300 minutes
    { minutes: 300, factors: [0.74, 0.79, 0.84, 0.89, 0.93, 0.96, 0.98, 1.0, 1.0] },
  ],
  H: [
    // 1 minute
    { minutes: 1, factors: [0.49, 0.55, 0.62, 0.68, 0.75, 0.81, 0.88, 0.94, 1.0] },
    // 30 minutes
    { minutes: 30, factors: [0.59, 0.65, 0.71, 0.77, 0.83, 0.88, 0.94, 0.99, 1.0] },
    // 300 minutes
    { minutes: 300, factors: [0.79, 0.84, 0.89, 0.93, 0.96, 0.98, 0.99, 1.0, 1.0] },
  ],
};
