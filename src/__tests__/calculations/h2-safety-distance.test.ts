/**
 * EBATT-822 T1–T6: the EN 50272-2:2001 cl. 8.7 / Annex B safety distance
 * d = 28.8 · ∛N · ∛I_gas · ∛C_rt mm, with N = 1 (owner decision OD-6).
 *
 * The d literals below are the programme PRD's worked cases (W01–W10), copied
 * by hand. They are deliberately NOT recomputed from the formula here: a test
 * that derives its expectation from the same arithmetic cannot catch a wrong
 * coefficient.
 */
import { describe, it, expect, vi } from "vitest";

// The engine and the safety-distance module both carry `import 'server-only'`,
// which throws outside a react-server condition. MUST precede the imports.
vi.mock("server-only", () => ({}));

import { calculateHydrogenVenting } from "@/lib/calculations/server/engine-h2-venting";
import {
  VENT_OPENINGS_PER_CELL,
  calculateSafetyDistanceMm,
  calculateSafetyDistanceMmExact,
} from "@/lib/calculations/server/safety-distance";

type WorkedCase = {
  id: string;
  batteryType: string;
  chargingMethod: string;
  numCells: number;
  capacityC10: number;
  d: number;
};

const WORKED_CASES: WorkedCase[] = [
  { id: "W01", batteryType: "VRLA", chargingMethod: "Float", numCells: 24, capacityC10: 100, d: 134 },
  { id: "W02", batteryType: "VRLA", chargingMethod: "Float", numCells: 120, capacityC10: 200, d: 168 },
  { id: "W03", batteryType: "VRLA", chargingMethod: "Boost", numCells: 240, capacityC10: 500, d: 457 },
  { id: "W04", batteryType: "VLA", chargingMethod: "Float", numCells: 60, capacityC10: 1000, d: 492 },
  { id: "W05", batteryType: "VLA", chargingMethod: "Float", numCells: 120, capacityC10: 3000, d: 710 },
  { id: "W06", batteryType: "VLA", chargingMethod: "Boost", numCells: 24, capacityC10: 100, d: 363 },
  { id: "W07", batteryType: "VLA", chargingMethod: "Boost", numCells: 104, capacityC10: 1360, d: 866 },
  { id: "W08", batteryType: "NiCad", chargingMethod: "Float", numCells: 92, capacityC10: 200, d: 288 },
  { id: "W09", batteryType: "NiCad", chargingMethod: "Boost", numCells: 92, capacityC10: 200, d: 620 },
  { id: "W10", batteryType: "NiCad", chargingMethod: "Boost", numCells: 10, capacityC10: 10, d: 229 },
];

const bodyOf = (c: WorkedCase) => ({
  batteryType: c.batteryType,
  chargingMethod: c.chargingMethod,
  numCells: c.numCells,
  capacityC10: c.capacityC10,
});

describe("EBATT-822 safety distance d (cl. 8.7, Annex B)", () => {
  it.each(WORKED_CASES)(
    "T1: $id emits d = $d mm from the engine result",
    (c) => {
      expect(calculateHydrogenVenting(bodyOf(c)).safetyDistanceMm).toBe(c.d);
    },
  );

  it("T2: Figure B.1 anchors — 1 mA/Ah at 1 Ah is 28.8 mm exact, 50 mA/Ah at 1000 Ah is 1061 mm", () => {
    expect(calculateSafetyDistanceMmExact(1, 1)).toBeCloseTo(28.8, 5);
    expect(Math.abs(calculateSafetyDistanceMm(50, 1000) - 1061)).toBeLessThanOrEqual(1);
  });

  it("T3: rounding is applied once, only by the reported helper", () => {
    expect(calculateSafetyDistanceMmExact(1, 100)).toBeCloseTo(133.68, 2);
    expect(calculateSafetyDistanceMm(1, 100)).toBe(134);
    expect(calculateSafetyDistanceMm(50, 10)).toBe(229);
  });

  it("T4: non-positive inputs yield 0 from both helpers", () => {
    for (const [gas, capacity] of [
      [0, 100],
      [1, 0],
      [-1, 100],
    ]) {
      expect(calculateSafetyDistanceMmExact(gas, capacity)).toBe(0);
      expect(calculateSafetyDistanceMm(gas, capacity)).toBe(0);
    }
  });

  it("T5: OD-6 is visible in the code — N = 1 and no N parameter", () => {
    expect(VENT_OPENINGS_PER_CELL).toBe(1);
    expect(calculateSafetyDistanceMm.length).toBe(2);
  });

  it("T6: the engine always emits an integer number", () => {
    const value = calculateHydrogenVenting(bodyOf(WORKED_CASES[0])).safetyDistanceMm;
    expect(typeof value).toBe("number");
    expect(Number.isInteger(value)).toBe(true);
  });
});
