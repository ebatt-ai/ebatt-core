/**
 * EBATT-942 Sprint 4: pin the advisory sentences and the ten check messages
 * (SPEC §4.3/§4.5, S4 case 8). The messages are printed verbatim on the
 * calculator, the report and the AI card, so a wording change is a copy change,
 * not a refactor. No lithium surface may name IEEE 485 or §6.2.2.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { designLfpString } from "@/lib/calculations/server/lithium/string-design";
import { stringDesignAdvisory } from "@/lib/calculations/shared/lithium-string-design-copy";

const NOT_CHECKED_FLOAT =
  "Float voltage: not checked — enter the bus float voltage and both float-window limits per cell.";
const HIGH_FLOAT =
  "Float voltage: 54.00 V over 15 cells is 3.60 V/cell, above the entered window 3.30-3.45 V/cell.";
const LOW_FLOAT =
  "Float voltage: 48.00 V over 16 cells is 3.00 V/cell, below the entered window 3.30-3.45 V/cell.";
const OK_FLOAT =
  "Float voltage: 54.00 V over 16 cells is 3.38 V/cell, inside the entered window 3.30-3.45 V/cell.";
const NOT_CHECKED_CHARGE =
  "Charge maximum: not checked — enter the bus maximum charge voltage and the charge maximum per cell.";
const HIGH_CHARGE =
  "Charge maximum: 58.40 V over 16 cells is 3.65 V/cell, above the entered maximum 3.60 V/cell.";
const OK_CHARGE =
  "Charge maximum: 54.75 V over 15 cells is 3.65 V/cell, at or below the entered maximum 3.65 V/cell.";
const NOT_CHECKED_CUTOFF =
  "Cut-off: not checked — enter the minimum load operating voltage and the cut-off per cell.";
const LOW_CUTOFF =
  "Cut-off: 44.00 V over 15 cells is 2.93 V/cell, below the entered cut-off 3.00 V/cell.";
const OK_CUTOFF =
  "Cut-off: 44.00 V over 15 cells is 2.93 V/cell, at or above the entered cut-off 2.50 V/cell.";

const ALL_COPY = [
  NOT_CHECKED_FLOAT,
  HIGH_FLOAT,
  LOW_FLOAT,
  OK_FLOAT,
  NOT_CHECKED_CHARGE,
  HIGH_CHARGE,
  OK_CHARGE,
  NOT_CHECKED_CUTOFF,
  LOW_CUTOFF,
  OK_CUTOFF,
];

describe("lithium string-design copy (EBATT-942 Sprint 4)", () => {
  it("8a. pins the ten check messages by status", () => {
    const blank = designLfpString({ cellsInSeries: 15 });
    expect(blank.checks[0].message).toBe(NOT_CHECKED_FLOAT);
    expect(blank.checks[1].message).toBe(NOT_CHECKED_CHARGE);
    expect(blank.checks[2].message).toBe(NOT_CHECKED_CUTOFF);

    const high = designLfpString({
      cellsInSeries: 15,
      floatVoltage: 54,
      cellFloatMinV: 3.3,
      cellFloatMaxV: 3.45,
    });
    expect(high.checks[0].message).toBe(HIGH_FLOAT);

    const low = designLfpString({
      cellsInSeries: 16,
      floatVoltage: 48,
      cellFloatMinV: 3.3,
      cellFloatMaxV: 3.45,
    });
    expect(low.checks[0].message).toBe(LOW_FLOAT);

    const ok = designLfpString({
      cellsInSeries: 16,
      floatVoltage: 54,
      cellFloatMinV: 3.3,
      cellFloatMaxV: 3.45,
    });
    expect(ok.checks[0].message).toBe(OK_FLOAT);

    const chargeHigh = designLfpString({
      cellsInSeries: 16,
      maxChargeVoltage: 58.4,
      cellChargeMaxV: 3.6,
    });
    expect(chargeHigh.checks[1].message).toBe(HIGH_CHARGE);

    const chargeOk = designLfpString({
      cellsInSeries: 15,
      maxChargeVoltage: 54.75,
      cellChargeMaxV: 3.65,
    });
    expect(chargeOk.checks[1].message).toBe(OK_CHARGE);

    const cutoffLow = designLfpString({
      cellsInSeries: 15,
      minOperatingVoltage: 44,
      cellCutoffV: 3.0,
    });
    expect(cutoffLow.checks[2].message).toBe(LOW_CUTOFF);

    const cutoffOk = designLfpString({
      cellsInSeries: 15,
      minOperatingVoltage: 44,
      cellCutoffV: 2.5,
    });
    expect(cutoffOk.checks[2].message).toBe(OK_CUTOFF);
  });

  it("8b. pins the three advisory sentences", () => {
    expect(stringDesignAdvisory(designLfpString({ cellsInSeries: 15 }))).toBe(
      "Advisory: no cell limits entered; the string check is not checked.",
    );

    const fits = designLfpString({
      cellsInSeries: 15,
      floatVoltage: 54,
      cellFloatMinV: 3.3,
      cellFloatMaxV: 3.45,
    });
    expect(stringDesignAdvisory(fits)).toBe(
      "Advisory: 16 cells in series fits every entered limit; the rated Ah is unchanged.",
    );

    const noFit = designLfpString({
      cellsInSeries: 15,
      floatVoltage: 54,
      cellFloatMinV: 3.3,
      cellFloatMaxV: 3.45,
      minOperatingVoltage: 44,
      cellCutoffV: 3.4,
    });
    expect(stringDesignAdvisory(noFit)).toBe(
      "Advisory: no cell count fits every entered limit; the rated Ah is unchanged.",
    );
  });

  it("8c. no copied sentence names IEEE 485 or 6.2.2", () => {
    for (const sentence of ALL_COPY) {
      expect(sentence).not.toContain("IEEE 485");
      expect(sentence).not.toContain("6.2.2");
    }
  });
});
