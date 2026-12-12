/**
 * EBATT-409 Sprint 2 — the AC-load Inverter Efficiency control must move the number.
 *
 * WHAT THIS FILE EXISTS TO PROVE, AND WHY SPRINT 1 COULD NOT PROVE IT
 * ------------------------------------------------------------------
 * Sprint 1 restored the `Inverter Eff.` control on the Cosmic calculator and
 * proved it renders, is AC-only, and reaches `updateLoad`
 * (`src/__tests__/tools/cosmic-ieee485-acload.test.tsx`). But that test mocks
 * the state hook wholesale and asserts against a spy `updateLoad`, so **no
 * engine code runs**: it proves the control is wired to a callback, not that
 * the callback changes the sizing answer. A control that is perfectly wired to
 * a value the engine ignores would pass every assertion in that file.
 *
 * This file closes that gap by running the REAL engine with nothing mocked
 * except `server-only`, asserting that required capacity scales as
 * `1/inverterEfficiency`. That relationship is the whole reason the control
 * matters: an AC plant sized at efficiency 1.0 when the true inverter
 * efficiency is 0.8 is undersized by 25 % on the headline number of a paid
 * engineering report.
 *
 * All literals below were CONFIRMED against the running engine before being
 * committed (EBATT-409 spec 2.5 forbids back-fitting them from a failing run).
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a
// react-server condition. Precedent: ieee485-aging-factor-regression.test.ts:21.
vi.mock("server-only", () => ({}));

import {
  calculateIEEE485BatterySize,
  convertLoadToDCCurrent,
} from "@/lib/calculations/server/engine-ieee485";
import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import type { LoadStep, IEEE485Result } from "@/lib/calculations/shared/types";

/**
 * A single 10 kVA AC load at PF 1 for the full 480 min, on a 48 V system.
 *
 * NOTE: for an AC step `power` is KILOVOLT-AMPS, not watts — the engine does
 * `realPower = power * powerFactor` then `(realPower * 1000) / (V * η)`
 * (`engine-ieee485.ts:48-49`).
 */
const acLoad = (inverterEfficiency: number): LoadStep => ({
  id: 1,
  type: "ac",
  power: 10,
  current: 0,
  startTime: 0,
  endTime: 480,
  duration: 480,
  powerFactor: 1,
  inverterEfficiency,
  description: "EBATT-409",
});

/** The same step declared DC — the branch that must IGNORE efficiency. */
const dcLoad = (inverterEfficiency: number): LoadStep => ({
  ...acLoad(inverterEfficiency),
  type: "dc",
});

/** The engine returns null only for an empty `loads` array; fail loudly instead of `!`. */
function size(load: LoadStep): IEEE485Result {
  const result = calculateIEEE485BatterySize([load], "vrla", 25, 1.15, 48);
  if (result === null) {
    throw new Error("engine returned null — loads array was unexpectedly empty");
  }
  return result;
}

describe("EBATT-409: inverter efficiency drives IEEE 485 sizing", () => {
  describe("required capacity scales as 1/inverterEfficiency", () => {
    // Asserted on uncorrectedCellSize (PRE-ceiling). requiredCellCapacity is
    // the raw product at engine-ieee485.ts:264-265, Math.ceil()'d on the way out
    // at :296, so a ratio taken on it would be asserting a rounding artifact
    // rather than the physical relationship.
    it.each([
      { efficiency: 0.8, expectedRatio: 1 / 0.8 },
      { efficiency: 0.5, expectedRatio: 1 / 0.5 },
      { efficiency: 0.92, expectedRatio: 1 / 0.92 },
    ])(
      "efficiency $efficiency multiplies uncorrected cell size by 1/$efficiency",
      ({ efficiency, expectedRatio }) => {
        const base = size(acLoad(1.0));
        const derated = size(acLoad(efficiency));

        expect(derated.uncorrectedCellSize / base.uncorrectedCellSize).toBeCloseTo(
          expectedRatio,
          10,
        );
      },
    );

    it("is strictly monotonic — lower efficiency never sizes smaller", () => {
      const sizes = [1.0, 0.92, 0.8, 0.5].map(
        (efficiency) => size(acLoad(efficiency)).uncorrectedCellSize,
      );

      for (let i = 1; i < sizes.length; i++) {
        expect(sizes[i]).toBeGreaterThan(sizes[i - 1]);
      }
    });
  });

  describe("absolute values", () => {
    // Derivation, confirmed against the running engine:
    //   η=1.0: 10 kVA × PF 1 → 10000/48       = 208.333…A
    //          × (480/60 h)                   = 1666.666…Ah uncorrected
    //          × Kt 1.0 × aging 1.25 × margin 1.15 = 2395.833… → ceil → 2396
    //   η=0.8: 10000/(48×0.8)                 = 260.416…A
    //          × (480/60 h)                   = 2083.333…Ah uncorrected
    //          × 1.0 × 1.25 × 1.15            = 2994.791… → ceil → 2995
    // Kt(vrla, 480 min)=1.0 (tables/kt-factors.ts:22);
    // agingFactor(vrla)=1.25 (tables/battery-specs.ts:22).
    it("pins efficiency 1.0 at 1666.666… Ah uncorrected / 2396 Ah required", () => {
      const result = size(acLoad(1.0));

      expect(result.uncorrectedCellSize).toBeCloseTo(1666.6666666666667, 6);
      expect(result.requiredCellCapacity).toBe(2396);
      expect(result.temperatureFactor).toBe(1);
      expect(result.agingFactor).toBe(1.25);
    });

    it("pins efficiency 0.8 at 2083.333… Ah uncorrected / 2995 Ah required", () => {
      const result = size(acLoad(0.8));

      expect(result.uncorrectedCellSize).toBeCloseTo(2083.3333333333333, 6);
      expect(result.requiredCellCapacity).toBe(2995);
    });
  });

  describe("negative control: a DC load ignores inverter efficiency", () => {
    // Without this case, a suite that passes because efficiency is applied
    // EVERYWHERE is indistinguishable from one that passes because it is
    // applied correctly. The DC branch returns (power × 1000)/V with no η
    // term at all (engine-ieee485.ts:45-46).
    it("gives identical required capacity for efficiency 1.0 and 0.8", () => {
      const atFull = size(dcLoad(1.0));
      const atDerated = size(dcLoad(0.8));

      expect(atDerated.requiredCellCapacity).toBe(atFull.requiredCellCapacity);
      expect(atDerated.uncorrectedCellSize).toBe(atFull.uncorrectedCellSize);
      // And it matches the AC η=1.0 case, since η=1 makes the two branches agree.
      expect(atFull.requiredCellCapacity).toBe(2396);
    });
  });

  describe("convertLoadToDCCurrent applies efficiency directly", () => {
    it("derates 208.333…A to 260.416…A at efficiency 0.8", () => {
      expect(convertLoadToDCCurrent(acLoad(1.0), 48)).toBeCloseTo(208.3333333333, 6);
      expect(convertLoadToDCCurrent(acLoad(0.8), 48)).toBeCloseTo(260.4166666667, 6);
    });

    it("leaves a DC load's current untouched by efficiency", () => {
      expect(convertLoadToDCCurrent(dcLoad(0.8), 48)).toBeCloseTo(208.3333333333, 6);
    });
  });

  describe("ieee485InputSchema bounds match the restored control's min/max", () => {
    // Pins the Sprint 1 UI ruling (min 0.1 / max 1 on the input) to the schema,
    // so a future widening of one without the other fails here.
    const withEfficiency = (inverterEfficiency: number) => ({
      loads: [{ ...acLoad(inverterEfficiency) }],
      batteryType: "vrla" as const,
      temperature: 25,
      designMargin: 1.15,
      systemVoltage: 48,
    });

    it.each([0.1, 0.92, 1])("accepts inverterEfficiency %s", (efficiency) => {
      expect(ieee485InputSchema.safeParse(withEfficiency(efficiency)).success).toBe(
        true,
      );
    });

    it.each([0.05, 1.5])("rejects inverterEfficiency %s", (efficiency) => {
      expect(ieee485InputSchema.safeParse(withEfficiency(efficiency)).success).toBe(
        false,
      );
    });
  });
});
