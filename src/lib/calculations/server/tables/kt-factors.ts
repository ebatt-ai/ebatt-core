/**
 * IEEE 485-2020 Capacity Rating Factors (Kt)
 * Generic per-chemistry Kt curves; source unrecorded, not an IEEE 485 table (see ADR-016 rulings (l) and (j.ii)).
 * Key: discharge duration in minutes, Value: Kt factor.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import type { IEEE485BatteryType } from "../../shared/types";

export const CAPACITY_RATING_FACTORS: Record<
  IEEE485BatteryType,
  Record<number, number>
> = {
  vrla: {
    1: 0.287,
    5: 0.439,
    10: 0.536,
    15: 0.596,
    30: 0.711,
    60: 0.822,
    120: 0.908,
    180: 0.95,
    240: 0.974,
    300: 0.988,
    480: 1.0,
  },
  vla: {
    1: 0.315,
    5: 0.472,
    10: 0.565,
    15: 0.621,
    30: 0.728,
    60: 0.833,
    120: 0.915,
    180: 0.955,
    240: 0.978,
    300: 0.991,
    480: 1.0,
  },
  lithium: {
    1: 0.65,
    5: 0.75,
    10: 0.82,
    15: 0.86,
    30: 0.92,
    60: 0.96,
    120: 0.985,
    180: 0.995,
    240: 0.998,
    300: 1.0,
    480: 1.0,
  },
  nicad: {
    1: 0.42,
    5: 0.56,
    10: 0.65,
    15: 0.71,
    30: 0.8,
    60: 0.88,
    120: 0.94,
    180: 0.97,
    240: 0.985,
    300: 0.995,
    480: 1.0,
  },
};
