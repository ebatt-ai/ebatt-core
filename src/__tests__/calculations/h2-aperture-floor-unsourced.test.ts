/**
 * EBATT-819 T1–T4: the eBatt 100 cm² aperture floor is disclosed in
 * `complianceNotes` exactly when it governs the reported aperture, and nowhere else.
 * EBATT-821 re-pinned T4 to the OD-1 (owner-decision) wording: the floor is eBatt's
 * own, with EN 50272-2:2001 cl. 8.3 named as the requirement it exceeds.
 *
 * Values are the hand-worked golden cases from EBATT-BUGFIX-510:
 *   Q = 0.05 · n · Igas · C10 / 1000, A = 28 · Q floored at 100.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a
// react-server condition. MUST precede the module import.
vi.mock("server-only", () => ({}));

import { APERTURE_FLOOR_NOTE, calculateHydrogenVenting } from "@/lib/calculations/server/engine-h2-venting";

const SMALL_VRLA = {
  batteryType: "VRLA",
  chargingMethod: "Float",
  numCells: 24,
  capacityC10: 100,
};

const LARGE_VLA = {
  batteryType: "VLA",
  chargingMethod: "Boost",
  numCells: 48,
  capacityC10: 200,
};

const countNote = (notes: string[]): number => notes.filter((n) => n === APERTURE_FLOOR_NOTE).length;

describe("EBATT-819 unsourced aperture floor disclosure", () => {
  it("T1: discloses the unsourced floor when the standard formula is floored to 100 cm²", () => {
    const result = calculateHydrogenVenting(SMALL_VRLA);

    expect(result.ventilationFlow).toBeCloseTo(0.12, 5);
    expect(result.apertureAreaStandard).toBe(100);
    expect(countNote(result.complianceNotes)).toBe(1);
  });

  it("T2: emits no floor disclosure when the computed aperture is above the floor", () => {
    const result = calculateHydrogenVenting(LARGE_VLA);

    expect(result.ventilationFlow).toBeCloseTo(9.6, 5);
    expect(result.apertureAreaStandard).toBeCloseTo(268.8, 2);
    expect(countNote(result.complianceNotes)).toBe(0);
  });

  it("T3: discloses the floor when the enhanced (stack-effect) area is also floored to 100 cm²", () => {
    const result = calculateHydrogenVenting({
      ...SMALL_VRLA,
      heightDifference: 3,
      temperatureDifference: 10,
    });

    expect(result.apertureAreaEnhanced).toBeDefined();
    expect(result.apertureAreaEnhanced || result.apertureAreaStandard).toBe(100);
    expect(countNote(result.complianceNotes)).toBe(1);
  });

  it("T4: the note names the 100 cm² figure, its eBatt ownership and the cl. 8.3 basis", () => {
    expect(APERTURE_FLOOR_NOTE).toContain("100 cm²");
    expect(APERTURE_FLOOR_NOTE).toContain("as its own floor");
    expect(APERTURE_FLOOR_NOTE).toContain("sets no minimum");
    expect(APERTURE_FLOOR_NOTE).not.toContain("no source for that figure is recorded");
  });
});
