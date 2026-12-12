/**
 * EBATT-942 Sprint 1: the pure string-design module (SPEC §5 S1 cases 1–8).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { designLfpString } from "@/lib/calculations/server/lithium/string-design";
import { LithiumSizingInputError } from "@/lib/calculations/shared/lithium-sizing-types";

describe("designLfpString (EBATT-942 Sprint 1)", () => {
  it("1. flags a 15-cell string floated at 54 V above a 3.30-3.45 window", () => {
    const design = designLfpString({
      cellsInSeries: 15,
      floatVoltage: 54,
      cellFloatMinV: 3.3,
      cellFloatMaxV: 3.45,
    });
    expect(design.checks.map((check) => check.id)).toEqual(["float", "charge-max", "cutoff"]);
    const float = design.checks[0];
    expect(float).toMatchObject({
      id: "float",
      status: "high",
      busVoltageV: 54,
      minVpc: 3.3,
      maxVpc: 3.45,
      actualVpc: 3.6,
    });
    expect(float.message).toBe(
      "Float voltage: 54.00 V over 15 cells is 3.60 V/cell, above the entered window 3.30-3.45 V/cell.",
    );
    expect(design.options).toEqual({ minCells: 16, maxCells: 16 });
    expect(design.recommendedCells).toBe(16);
    expect(design.warnings).toHaveLength(1);
    expect(design.warnings[0]).toContain("15 cells in series does not fit every entered limit");
    expect(design.warnings[0]).toContain("16 cells is the nearest count that does");
    expect(design.warnings[0]).toContain("the rated Ah is unchanged");
  });

  it("2. accepts a 16-cell string inside the window without a warning", () => {
    const design = designLfpString({
      cellsInSeries: 16,
      floatVoltage: 54,
      cellFloatMinV: 3.3,
      cellFloatMaxV: 3.45,
    });
    expect(design.checks[0]).toMatchObject({ status: "ok", actualVpc: 3.375 });
    expect(design.checks[0].message).toBe(
      "Float voltage: 54.00 V over 16 cells is 3.38 V/cell, inside the entered window 3.30-3.45 V/cell.",
    );
    expect(design.options).toEqual({ minCells: 16, maxCells: 16 });
    expect(design.recommendedCells).toBe(16);
    expect(design.warnings).toEqual([]);
  });

  it("3. reports the float check not checked when an input is absent", () => {
    const design = designLfpString({ cellsInSeries: 15 });
    const float = design.checks[0];
    expect(float).toMatchObject({ status: "not-checked", actualVpc: null, busVoltageV: null });
    expect(float.message).toBe(
      "Float voltage: not checked — enter the bus float voltage and both float-window limits per cell.",
    );
    expect(design.options).toBeNull();
    expect(design.recommendedCells).toBeNull();
    expect(design.warnings).toEqual([]);

    // A provided bus with a missing window still carries the bus value.
    const partial = designLfpString({ cellsInSeries: 15, floatVoltage: 54 });
    expect(partial.checks[0]).toMatchObject({
      status: "not-checked",
      busVoltageV: 54,
      minVpc: null,
      maxVpc: null,
      actualVpc: null,
    });
  });

  it("4. checks the charge maximum against maxChargeVoltage", () => {
    const okBoundary = designLfpString({
      cellsInSeries: 15,
      maxChargeVoltage: 54.75,
      cellChargeMaxV: 3.65,
    });
    expect(okBoundary.checks[1]).toMatchObject({
      id: "charge-max",
      status: "ok",
      maxVpc: 3.65,
      minVpc: null,
      actualVpc: 3.65,
    });

    const okSixteen = designLfpString({
      cellsInSeries: 16,
      maxChargeVoltage: 58.4,
      cellChargeMaxV: 3.65,
    });
    expect(okSixteen.checks[1]).toMatchObject({ status: "ok", actualVpc: 3.65 });

    const high = designLfpString({
      cellsInSeries: 16,
      maxChargeVoltage: 58.4,
      cellChargeMaxV: 3.6,
    });
    expect(high.checks[1]).toMatchObject({ status: "high", actualVpc: 3.65 });
    expect(high.checks[1].message).toBe(
      "Charge maximum: 58.40 V over 16 cells is 3.65 V/cell, above the entered maximum 3.60 V/cell.",
    );
  });

  it("5. checks the cut-off against minOperatingVoltage", () => {
    const ok = designLfpString({
      cellsInSeries: 15,
      minOperatingVoltage: 44,
      cellCutoffV: 2.5,
    });
    expect(ok.checks[2]).toMatchObject({
      id: "cutoff",
      status: "ok",
      minVpc: 2.5,
      maxVpc: null,
      actualVpc: 2.933,
    });

    const low = designLfpString({
      cellsInSeries: 15,
      minOperatingVoltage: 44,
      cellCutoffV: 3.0,
    });
    expect(low.checks[2]).toMatchObject({ status: "low", actualVpc: 2.933 });
    expect(low.checks[2].message).toBe(
      "Cut-off: 44.00 V over 15 cells is 2.93 V/cell, below the entered cut-off 3.00 V/cell.",
    );
  });

  it("6. reports no feasible count for contradictory limits", () => {
    const design = designLfpString({
      cellsInSeries: 15,
      floatVoltage: 54,
      cellFloatMinV: 3.3,
      cellFloatMaxV: 3.45,
      minOperatingVoltage: 44,
      cellCutoffV: 3.4,
    });
    expect(design.checks[0]).toMatchObject({ status: "high", actualVpc: 3.6 });
    expect(design.checks[2]).toMatchObject({ status: "low", actualVpc: 2.933 });
    expect(design.options).toBeNull();
    expect(design.recommendedCells).toBeNull();
    expect(design.warnings).toEqual([
      "String design: no cell count fits every entered limit. Advisory only: the rated Ah is unchanged.",
    ]);
  });

  it("7. keeps a quotient one ULP over an integer at that integer", () => {
    // 0.9 / 0.03 is 30.000000000000004; the epsilon keeps the lower bound at 30, not 31.
    const oneUlp = designLfpString({
      cellsInSeries: 30,
      floatVoltage: 0.9,
      cellFloatMinV: 0.02,
      cellFloatMaxV: 0.03,
    });
    expect(oneUlp.options).toEqual({ minCells: 30, maxCells: 45 });
    expect(oneUlp.recommendedCells).toBe(30);

    // 40 / 2.5 and 58.4 / 3.65 are exactly 16 here; the guard still yields 16.
    const exact = designLfpString({
      cellsInSeries: 16,
      maxChargeVoltage: 58.4,
      cellChargeMaxV: 3.65,
    });
    expect(exact.checks[1].status).toBe("ok");
    expect(exact.options?.minCells).toBe(16);
    expect(exact.options?.maxCells).toBe(Number.POSITIVE_INFINITY);
    expect(exact.recommendedCells).toBe(16);
  });

  it("8. refuses invalid input and leaves the charge/cut-off ordering to the schema", () => {
    expect(() => designLfpString({ cellsInSeries: 0 })).toThrow(LithiumSizingInputError);
    expect(() => designLfpString({ cellsInSeries: 15.5 })).toThrow(LithiumSizingInputError);
    expect(() => designLfpString({ cellsInSeries: 15, cellFloatMinV: 3.3 })).toThrow(
      LithiumSizingInputError,
    );
    expect(() => designLfpString({ cellsInSeries: 15, cellFloatMaxV: 3.45 })).toThrow(
      LithiumSizingInputError,
    );
    expect(() =>
      designLfpString({ cellsInSeries: 15, cellFloatMinV: 3.45, cellFloatMaxV: 3.3 }),
    ).toThrow(LithiumSizingInputError);
    expect(() => designLfpString({ cellsInSeries: 15, floatVoltage: 0 })).toThrow(
      LithiumSizingInputError,
    );
    expect(() => designLfpString({ cellsInSeries: 15, cellCutoffV: -1 })).toThrow(
      LithiumSizingInputError,
    );
    expect(() => designLfpString({ cellsInSeries: 15, maxChargeVoltage: Number.NaN })).toThrow(
      LithiumSizingInputError,
    );
    expect(() => designLfpString({ cellsInSeries: 15, cellChargeMaxV: Number.POSITIVE_INFINITY })).toThrow(
      LithiumSizingInputError,
    );

    // The schema owns this ordering; the module reports the empty range instead.
    const inverted = designLfpString({
      cellsInSeries: 15,
      cellChargeMaxV: 3.0,
      cellCutoffV: 3.4,
    });
    expect(inverted.checks[1].status).toBe("not-checked");
    expect(inverted.checks[2].status).toBe("not-checked");
    expect(inverted.options).toBeNull();
  });
});
