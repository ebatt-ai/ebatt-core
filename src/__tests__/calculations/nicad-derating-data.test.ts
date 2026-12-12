/**
 * EBATT-964 Sprint 1 — pin the committed NiCd derating table against the spec, retyped here
 * independently (never imported from the module and compared to itself).
 *
 * These are consistency pins only: the factors are a programme shepherd's measurement of a licensed
 * manual and cannot be re-measured by this repository. The pins prove range, endpoints and cross-curve
 * ordering, not the numbers themselves.
 */
import { describe, expect, it, vi } from "vitest";

// The module carries `import 'server-only'`, which throws outside a react-server condition.
// MUST precede the module import.
vi.mock("server-only", () => ({}));

import {
  DERATING_TEMPERATURES_C,
  NICAD_DERATING_CURVES,
} from "@/lib/calculations/server/nicad/derating-data";
import type { NicadPocketPlateType } from "@/lib/calculations/shared/nicad-method";

/** SPEC 2.3, retyped: plate, minutes, then one factor per DERATING_TEMPERATURES_C entry. */
const SPEC_TABLE: Readonly<Record<NicadPocketPlateType, readonly (readonly number[])[]>> = {
  L: [
    [60, 0.5, 0.58, 0.66, 0.73, 0.8, 0.86, 0.92, 0.96, 1.0],
    [300, 0.67, 0.74, 0.8, 0.85, 0.9, 0.94, 0.98, 1.0, 1.0],
  ],
  M: [
    [15, 0.5, 0.57, 0.64, 0.71, 0.77, 0.83, 0.89, 0.95, 1.0],
    [60, 0.58, 0.65, 0.71, 0.77, 0.83, 0.88, 0.94, 0.99, 1.0],
    [300, 0.74, 0.79, 0.84, 0.89, 0.93, 0.96, 0.98, 1.0, 1.0],
  ],
  H: [
    [1, 0.49, 0.55, 0.62, 0.68, 0.75, 0.81, 0.88, 0.94, 1.0],
    [30, 0.59, 0.65, 0.71, 0.77, 0.83, 0.88, 0.94, 0.99, 1.0],
    [300, 0.79, 0.84, 0.89, 0.93, 0.96, 0.98, 0.99, 1.0, 1.0],
  ],
};

const PLATES: readonly NicadPocketPlateType[] = ["L", "M", "H"];

describe("NiCd derating data (EBATT-964 Sprint 1)", () => {
  it("pins the temperature axis", () => {
    expect(DERATING_TEMPERATURES_C).toEqual([-20, -15, -10, -5, 0, 5, 10, 15, 20]);
  });

  it("equals the spec table, fastest curve first", () => {
    for (const plate of PLATES) {
      const curves = NICAD_DERATING_CURVES[plate];
      expect(curves.map((curve) => curve.minutes), `${plate} minute set`).toEqual(
        SPEC_TABLE[plate].map(([minutes]) => minutes),
      );
      expect(curves.map((curve) => [...curve.factors]), `${plate} factors`).toEqual(
        SPEC_TABLE[plate].map(([, ...factors]) => factors),
      );
    }
  });

  it("keeps every factor in (0, 1]", () => {
    for (const plate of PLATES) {
      for (const curve of NICAD_DERATING_CURVES[plate]) {
        for (const factor of curve.factors) {
          expect(factor, `${plate} ${curve.minutes} min`).toBeGreaterThan(0);
          expect(factor, `${plate} ${curve.minutes} min`).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("never falls as temperature rises, and ends at exactly 1 at 20 °C", () => {
    for (const plate of PLATES) {
      for (const curve of NICAD_DERATING_CURVES[plate]) {
        const factors = [...curve.factors];
        for (let i = 1; i < factors.length; i += 1) {
          expect(factors[i], `${plate} ${curve.minutes} min at index ${i}`).toBeGreaterThanOrEqual(
            factors[i - 1],
          );
        }
        expect(factors[factors.length - 1], `${plate} ${curve.minutes} min endpoint`).toBe(1);
      }
    }
  });

  it("never lets a faster curve exceed a slower one of the same plate type", () => {
    for (const plate of PLATES) {
      const curves = NICAD_DERATING_CURVES[plate];
      for (let faster = 0; faster < curves.length; faster += 1) {
        for (let slower = faster + 1; slower < curves.length; slower += 1) {
          const fast = curves[faster];
          const slow = curves[slower];
          expect(fast.minutes, `${plate} curves are ordered fastest first`).toBeLessThan(
            slow.minutes,
          );
          for (let i = 0; i < fast.factors.length; i += 1) {
            expect(
              fast.factors[i],
              `${plate} ${fast.minutes} min above ${slow.minutes} min at ${DERATING_TEMPERATURES_C[i]} °C`,
            ).toBeLessThanOrEqual(slow.factors[i]);
          }
        }
      }
    }
  });
});
