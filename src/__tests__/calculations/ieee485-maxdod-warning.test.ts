/**
 * EBATT-457 Sprint 2 — `generateComplianceNotes` wiring for the maxDOD
 * validation warning (ADR-018 (b.11) carve-out). Drives the FULL engine
 * (`calculateIEEE485BatterySize`) — `ieee485-depth-of-discharge.test.ts`
 * (Sprint 1) already covers the module itself in isolation.
 */
import { describe, it, expect, vi } from "vitest";

// `import 'server-only'` — MUST precede the engine import (precedent: ieee485-characterization.test.ts:25).
vi.mock("server-only", () => ({}));

import {
  calculateIEEE485BatterySize,
  buildDutyCyclePeriods,
  calculateCellSizeContributions,
} from "@/lib/calculations/server/engine-ieee485";
import { MAX_DOD_WARNING_PREFIX } from "@/lib/calculations/server/depth-of-discharge";
import { BELOW_TABLE_WARNING_PREFIX } from "@/lib/calculations/server/temperature-correction";
import type { LoadStep } from "@/lib/calculations/shared/types";

const SYSTEM_VOLTAGE = 48;

/** Same shape as the characterization suite's pinned production load. */
function makeLoad(overrides: Partial<LoadStep> = {}): LoadStep {
  return {
    id: 1,
    type: "dc",
    power: 0.5,
    current: 10.416667,
    startTime: 0,
    endTime: 480,
    duration: 480,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "Continuous load (full autonomy)",
    ...overrides,
  };
}

function sizeProductionCase() {
  const r = calculateIEEE485BatterySize(
    [makeLoad()],
    "vrla",
    25,
    1.15,
    SYSTEM_VOLTAGE,
  );
  expect(r, "engine returned null for a valid duty cycle").not.toBeNull();
  return r!;
}

describe("generateComplianceNotes maxDOD warning wiring", () => {
  it("case 1: production case warnings stays [] — the frozen contract", () => {
    expect(sizeProductionCase().warnings).toEqual([]);
  });

  it("case 2: production case requiredCellCapacity stays 120, unchanged", () => {
    expect(sizeProductionCase().requiredCellCapacity).toBe(120);
  });

  it("case 3: a duty cycle exceeding VRLA's 0.7 emits exactly one warning starting with MAX_DOD_WARNING_PREFIX", () => {
    // Kt at 480 min VRLA is 1.0 (table long end). designMargin 1.0 and
    // agingFactorOverride 1.0 (below their 1.15/1.25 defaults) collapse
    // requiredCellCapacity toward the raw withdrawn Ah, pushing achievedDod
    // toward 1.0 — well past VRLA's 0.7 rated maximum. Deliberately deep for
    // THIS test only; not the production case (case 1 stays under it).
    const r = calculateIEEE485BatterySize(
      [makeLoad()],
      "vrla",
      25,
      1.0,
      SYSTEM_VOLTAGE,
      1.0,
    );
    expect(r).not.toBeNull();
    expect(r!.warnings).toHaveLength(1);
    expect(r!.warnings[0].startsWith(MAX_DOD_WARNING_PREFIX)).toBe(true);
  });

  it("case 4: the maxDOD warning names none of IEEE 485 / Section / § / Peukert (§4.2)", () => {
    const r = calculateIEEE485BatterySize(
      [makeLoad()],
      "vrla",
      25,
      1.0,
      SYSTEM_VOLTAGE,
      1.0,
    );
    expect(r).not.toBeNull();
    const warning = r!.warnings.find((w) => w.startsWith(MAX_DOD_WARNING_PREFIX));
    expect(warning, "expected the maxDOD warning to be present").toBeDefined();
    expect(warning).not.toContain("IEEE 485");
    expect(warning).not.toContain("Section");
    expect(warning).not.toContain("§");
    expect(warning).not.toContain("Peukert");
  });

  it("case 5: with both a sub-zero temperature and an exceeded DoD, the sub-zero warning is first", () => {
    // -0.5°C keeps the temperature factor small enough that
    // Kt(1.0)/(K_temp x 1.0 x 1.0) still clears 0.7, so both warnings fire.
    //
    // EBATT-461 Sprint 3 / ADR-017 (h.1): K_temp here is 1.300, the Table 1
    // below-range clamp, not the retired closed form's ~1.342 — a SMALLER
    // factor, so requiredCellCapacity is smaller and achievedDod higher, and
    // the maxDOD warning fires at least as readily. Observed, not predicted:
    // the array is [sub-zero, maxDOD, below-table]. The third entry is the new
    // below-4.4 °C disclosure, appended last, which is why the length moved
    // 2 -> 3 while both original ordering assertions are unchanged. Expires
    // with EBATT-461 / ADR-017 (h.1).
    const r = calculateIEEE485BatterySize(
      [makeLoad()],
      "vrla",
      -0.5,
      1.0,
      SYSTEM_VOLTAGE,
      1.0,
    );
    expect(r).not.toBeNull();
    expect(r!.warnings).toHaveLength(3);
    expect(r!.warnings[0].startsWith("Sub-zero temperature")).toBe(true);
    expect(r!.warnings[1].startsWith(MAX_DOD_WARNING_PREFIX)).toBe(true);
    expect(r!.warnings[2].startsWith(BELOW_TABLE_WARNING_PREFIX)).toBe(true);
  });

  it("case 6: calculateCellSizeContributions rescopes timeToEnd/Kt but never loadAtEnd/duration (the genuine fork, §5 Sprint 2)", () => {
    // The function overwrites timeToEnd/Kt/cellSizeContribution/
    // cumulativeCellSize/ktFloorApplied/ktLongEndClampApplied — never
    // loadAtEnd or duration (read in full this sprint). That's why the DoD
    // verdict is computed AFTER this walk, off the same array, not a
    // pre-walk scalar. Loads below: a short high spike + long near-zero
    // tail, so section 1 (period 1 alone, ~58.1 Ah) governs over section 2
    // (~24.7 Ah, both periods) — S* = 1, period 2 sits OUTSIDE S*.
    const loads: LoadStep[] = [
      makeLoad({ id: 1, power: 48, current: 1000, startTime: 0, endTime: 1, duration: 1 }),
      makeLoad({ id: 2, power: 0.048, current: 1, startTime: 1, endTime: 481, duration: 480 }),
    ];
    const { periods } = buildDutyCyclePeriods(loads, "vrla", SYSTEM_VOLTAGE);
    const before = periods.map((p) => ({
      loadAtEnd: p.loadAtEnd,
      duration: p.duration,
      Kt: p.Kt,
      timeToEnd: p.timeToEnd,
    }));

    calculateCellSizeContributions(periods, "vrla");

    // Non-vacuity: the walk did change SOME rescoped field.
    expect(
      periods.some(
        (p, i) => p.Kt !== before[i].Kt || p.timeToEnd !== before[i].timeToEnd,
      ),
    ).toBe(true);

    periods.forEach((p, i) => {
      expect(p.loadAtEnd).toBe(before[i].loadAtEnd);
      expect(p.duration).toBe(before[i].duration);
    });
  });
});
