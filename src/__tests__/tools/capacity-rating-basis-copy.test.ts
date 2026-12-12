/**
 * EBATT-724 Sprint 2 — the shared capacity-rating-basis copy, and A3's split.
 *
 * WHY THE DISCRIMINATOR IS NOT `sizingProvenance` ALONE. A3 (operator ruling,
 * 2026-11-16) gives the false case two sentences: the brief one only when NO
 * governing-section period took the voltage-dependent curve, and the "not computed
 * wholly at it" one when the section MIXED sources. `sizingProvenance` names only
 * the GOVERNING period's tier — it is explicitly not a rollup
 * (`shared/types.ts:190-207`) — so a mixed result reports its governing tier and
 * cannot answer A3 alone (the S2-8 engine case is mixed yet reports
 * `envelope-estimate`). The general signal is the engine's cell-specific disclosure
 * note, OR-ed with `sizingProvenance === "datasheet-measured"` as a second arm.
 *
 * The engine cases below are the shipped fixtures of
 * `ieee485-datasheet-precedence.test.ts` (S2-8, S2-10) and the sprint-1 true case,
 * so a reworded engine note reddens THIS file instead of silently changing the UI
 * sentence.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a react-server
// condition. MUST precede every subject import (precedent
// `ieee485-datasheet-precedence.test.ts:34-40`).
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import type { DatasheetCurve } from "@/lib/calculations/server/tables/kt-datasheet-derive";
import type {
  CapacityRatingBasis,
  IEEE485Result,
  LoadStep,
} from "@/lib/calculations/shared/types";
import {
  CAPACITY_RATING_BASIS_HEADING,
  CELL_SPECIFIC_FACTOR_NOTE_PREFIX,
  describeCapacityRatingBasis,
  disclosesCellSpecificFactor,
  readCapacityRatingBasis,
} from "@/lib/calculations/shared/capacity-rating-basis";

/** Bound BELOW the shipped table at 120 min (0.7 < 0.908) → the curve bites. */
const CURVE_BITES: DatasheetCurve = {
  endVoltageVpc: 1.85,
  anchorMinutes: 480,
  fractions: { 90: 0.6, 120: 0.7, 480: 1 },
  measuredRange: { minMinutes: 90, maxMinutes: 480 },
  pointCount: 3,
};

/** One continuous DC load, copied from the shipped suite (never re-derived). */
function makeLoad(
  durationMinutes: number,
  powerKw = 0.5,
  id = 1,
  startTime = 0,
): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: (powerKw * 1000) / 48,
    startTime,
    endTime: startTime + durationMinutes,
    duration: durationMinutes,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Load ${id}: ${powerKw} kW for ${durationMinutes} min from t=${startTime}`,
  };
}

/** The 480-minute LoadStep literal of `ieee485-datasheet-precedence.test.ts` S2-10. */
const PRODUCTION_480_LOAD: LoadStep = {
  id: 1,
  type: "dc",
  power: 0.5,
  current: 10.416667,
  startTime: 0,
  endTime: 480,
  duration: 480,
  powerFactor: 1,
  inverterEfficiency: 1,
  description: "Continuous 480 min load",
};

function sizeVrla(loads: LoadStep[], curve?: DatasheetCurve): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    "vrla",
    25,
    1.15,
    48,
    undefined,
    undefined,
    undefined,
    "no-model",
    curve,
  );
  expect(r, "engine returned null").not.toBeNull();
  return r!;
}

/** The basis exists on a fresh engine result; assert it narrower than `!`. */
function basisOf(r: IEEE485Result): CapacityRatingBasis {
  const b = readCapacityRatingBasis(r);
  expect(b, "the engine did not emit a well-formed capacityRatingBasis").not.toBeNull();
  return b!;
}

const TRUE_BASIS: CapacityRatingBasis = {
  rateHours: 8,
  refTempC: 25,
  endCellVoltage: 1.8,
  endVoltageAppliedToCapacity: true,
};

const FALSE_BASIS_AT_180: CapacityRatingBasis = {
  rateHours: 8,
  refTempC: 25,
  endCellVoltage: 1.8,
  endVoltageAppliedToCapacity: false,
};

const STATED_AT_180 =
  "Required capacity is stated at the 8-hour rate to 1.80 V per cell at 25 °C, " +
  "the basis this calculation used.";

describe("readCapacityRatingBasis", () => {
  it("returns null for every shape that is not a well-formed basis", () => {
    expect(readCapacityRatingBasis(undefined)).toBeNull();
    expect(readCapacityRatingBasis(null)).toBeNull();
    expect(readCapacityRatingBasis({})).toBeNull();
    expect(readCapacityRatingBasis({ capacityRatingBasis: "x" })).toBeNull();
    expect(
      readCapacityRatingBasis({ capacityRatingBasis: { rateHours: Number.NaN } }),
    ).toBeNull();
    expect(
      readCapacityRatingBasis({
        capacityRatingBasis: {
          rateHours: 8,
          refTempC: 25,
          endCellVoltage: "1.8",
          endVoltageAppliedToCapacity: false,
        },
      }),
    ).toBeNull();
    expect(
      readCapacityRatingBasis({
        capacityRatingBasis: {
          rateHours: 8,
          refTempC: 25,
          endCellVoltage: 1.8,
          endVoltageAppliedToCapacity: "false",
        },
      }),
    ).toBeNull();
  });

  it("returns the object for a well-formed field, including endCellVoltage null", () => {
    const withVoltage = {
      capacityRatingBasis: { ...FALSE_BASIS_AT_180 },
    };
    expect(readCapacityRatingBasis(withVoltage)).toEqual(FALSE_BASIS_AT_180);

    const withoutVoltage = {
      capacityRatingBasis: {
        rateHours: 8,
        refTempC: 25,
        endCellVoltage: null,
        endVoltageAppliedToCapacity: false,
      },
    };
    expect(readCapacityRatingBasis(withoutVoltage)).toEqual({
      rateHours: 8,
      refTempC: 25,
      endCellVoltage: null,
      endVoltageAppliedToCapacity: false,
    });
  });
});

describe("describeCapacityRatingBasis — the true branch", () => {
  it("produces exactly the one basis sentence at 1.80 V", () => {
    const sentences = describeCapacityRatingBasis(TRUE_BASIS, {
      anyPeriodTookCellSpecificFactor: true,
    });
    expect(sentences).toEqual([STATED_AT_180]);
  });

  it("is engine-driven: a single 120-minute load on CURVE_BITES takes the curve", () => {
    const r = sizeVrla([makeLoad(120)], CURVE_BITES);
    const basis = basisOf(r);
    expect(basis).toEqual({
      rateHours: 8,
      refTempC: 25,
      endCellVoltage: 1.85,
      endVoltageAppliedToCapacity: true,
    });
    expect(disclosesCellSpecificFactor(r)).toBe(true);
    // The true branch ignores the context: one sentence either way.
    expect(
      describeCapacityRatingBasis(basis, { anyPeriodTookCellSpecificFactor: true }),
    ).toEqual([
      "Required capacity is stated at the 8-hour rate to 1.85 V per cell at 25 °C, " +
        "the basis this calculation used.",
    ]);
  });
});

describe("describeCapacityRatingBasis — A3's two false branches", () => {
  it("A3 (ii), mixed: prints the 'not computed wholly at it' sentence", () => {
    // The engine case S2-8: period 1's section t-to-end (120 min) is inside the
    // curve's measured span, period 2's (30 min) yields to the envelope.
    const loads = [makeLoad(120, 0.5, 1, 0), makeLoad(30, 20, 2, 90)];
    const r = sizeVrla(loads, CURVE_BITES);

    expect(r.worstCasePeriod).toBe(2);
    const basis = basisOf(r);
    expect(basis.endVoltageAppliedToCapacity).toBe(false);
    expect(basis.endCellVoltage).toBe(1.85);
    expect(disclosesCellSpecificFactor(r)).toBe(true);
    expect(
      r.complianceNotes.some((n) =>
        n.startsWith(CELL_SPECIFIC_FACTOR_NOTE_PREFIX),
      ),
      "the engine's cell-specific disclosure note is gone or reworded — the " +
        "copy's discriminator is pinned to its literal prefix",
    ).toBe(true);

    const sentences = describeCapacityRatingBasis(basis, {
      anyPeriodTookCellSpecificFactor: true,
    });
    expect(sentences).toHaveLength(2);
    expect(sentences[1]).toBe(
      "1.85 V per cell is the design end voltage; the figure was not computed " +
        "wholly at it, because at least one period took its factor from a table " +
        "that does not vary with end voltage.",
    );
  });

  it("A3 (i), table-only: the 480-minute anchor case keeps the brief sentence", () => {
    // S2-10's shape: at t=480 the curve resolves as the table (capNotLift), so it
    // is inert and NO governing period took a voltage-dependent source.
    const r = sizeVrla([PRODUCTION_480_LOAD], CURVE_BITES);
    const basis = basisOf(r);
    expect(basis.endVoltageAppliedToCapacity).toBe(false);
    expect(basis.endCellVoltage).toBe(1.85);
    expect(disclosesCellSpecificFactor(r)).toBe(false);
    expect(
      describeCapacityRatingBasis(basis, {
        anyPeriodTookCellSpecificFactor: false,
      })[1],
    ).toBe(
      "The capacity table used does not vary with end voltage; 1.85 V per cell " +
        "is the design end voltage, and the figure was not computed at it.",
    );
  });

  it("the brief false-case sentence is byte-exact at 1.80 V", () => {
    expect(
      describeCapacityRatingBasis(FALSE_BASIS_AT_180, {
        anyPeriodTookCellSpecificFactor: false,
      }),
    ).toEqual([
      STATED_AT_180,
      "The capacity table used does not vary with end voltage; 1.80 V per cell " +
        "is the design end voltage, and the figure was not computed at it.",
    ]);
  });
});

describe("describeCapacityRatingBasis — the no-voltage branch", () => {
  it("states no end-of-discharge voltage for a hand-built null-voltage basis", () => {
    const sentences = describeCapacityRatingBasis(
      {
        rateHours: 8,
        refTempC: 25,
        endCellVoltage: null,
        endVoltageAppliedToCapacity: false,
      },
      { anyPeriodTookCellSpecificFactor: false },
    );
    expect(sentences).toEqual([
      "Required capacity is stated at the 8-hour rate at 25 °C, the basis this " +
        "calculation used.",
      "No end-of-discharge voltage was applied to this calculation, so the basis " +
        "states none.",
    ]);
  });

  it("is engine-driven: a no-curve 480-minute case emits endCellVoltage null", () => {
    const r = sizeVrla([PRODUCTION_480_LOAD]);
    const basis = basisOf(r);
    expect(basis.endCellVoltage).toBeNull();
    expect(basis.endVoltageAppliedToCapacity).toBe(false);
    expect(
      describeCapacityRatingBasis(basis, {
        anyPeriodTookCellSpecificFactor: false,
      })[1],
    ).toBe(
      "No end-of-discharge voltage was applied to this calculation, so the basis " +
        "states none.",
    );
  });
});

describe("wording discipline (ADR-016 ruling (a))", () => {
  it("no branch attributes the basis to IEEE 485 or calls it required", () => {
    const all = [
      ...describeCapacityRatingBasis(TRUE_BASIS, {
        anyPeriodTookCellSpecificFactor: true,
      }),
      ...describeCapacityRatingBasis(FALSE_BASIS_AT_180, {
        anyPeriodTookCellSpecificFactor: false,
      }),
      ...describeCapacityRatingBasis(FALSE_BASIS_AT_180, {
        anyPeriodTookCellSpecificFactor: true,
      }),
      ...describeCapacityRatingBasis(
        {
          rateHours: 8,
          refTempC: 25,
          endCellVoltage: null,
          endVoltageAppliedToCapacity: false,
        },
        { anyPeriodTookCellSpecificFactor: false },
      ),
    ];
    for (const sentence of all) {
      expect(sentence).not.toContain("IEEE 485");
      expect(sentence).not.toContain("requires");
      expect(sentence).not.toContain("standard");
    }
    expect(CAPACITY_RATING_BASIS_HEADING).toBe("Capacity rating basis");
  });
});

describe("disclosesCellSpecificFactor — robustness and the OR-ed arms", () => {
  it("is false for absent or malformed results", () => {
    expect(disclosesCellSpecificFactor(undefined)).toBe(false);
    expect(disclosesCellSpecificFactor(null)).toBe(false);
    expect(disclosesCellSpecificFactor({})).toBe(false);
    expect(
      disclosesCellSpecificFactor({ complianceNotes: "not-an-array" }),
    ).toBe(false);
  });

  it("takes the sizingProvenance arm as well as the note arm", () => {
    expect(
      disclosesCellSpecificFactor({
        sizingProvenance: "datasheet-measured",
        complianceNotes: [],
      }),
    ).toBe(true);
    expect(
      disclosesCellSpecificFactor({
        complianceNotes: [`${CELL_SPECIFIC_FACTOR_NOTE_PREFIX} VRLA duty cycle`],
      }),
    ).toBe(true);
  });

  it("is false for a real envelope-governed result", () => {
    const r = sizeVrla([makeLoad(30)]);
    expect(r.sizingProvenance).not.toBe("datasheet-measured");
    expect(disclosesCellSpecificFactor(r)).toBe(false);
  });
});
