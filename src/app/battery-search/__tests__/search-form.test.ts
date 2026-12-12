/**
 * EBATT-548 (#1129, #1130): unit tests for the pure /battery-search form helpers,
 * plus the engine invariant bankCapacityText relies on (every bank meets its minimum).
 */
import { describe, it, expect } from "vitest";
import { STANDARD_VOLTAGES, voltageOptions, bankCapacityText } from "../search-form";
import { computeConfiguration } from "@/lib/batteries/selection-engine";

const STANDARD = [24, 48, 110, 125, 250, 480];
const WITH_108 = [24, 48, 108, 110, 125, 250, 480];

describe("voltageOptions (EBATT-548 D-1)", () => {
  it("should offer only the standard voltages when given nothing usable", () => {
    expect(voltageOptions()).toEqual(STANDARD);
    expect(voltageOptions("", null, undefined)).toEqual(STANDARD);
  });

  it("should add a non-standard project voltage once, in ascending order", () => {
    expect(voltageOptions(108)).toEqual(WITH_108);
    expect(voltageOptions(108, 108)).toEqual(WITH_108);
  });

  it("should keep the project voltage after the user picks another (J4d)", () => {
    expect(voltageOptions(48, 108)).toContain(108);
  });

  it("should not duplicate a standard voltage", () => {
    expect(voltageOptions(48)).toEqual([...STANDARD_VOLTAGES]);
  });

  it.each([0, -12, Number.NaN, Number.POSITIVE_INFINITY])(
    "should ignore the invalid voltage %s",
    (v) => {
      expect(voltageOptions(v)).toEqual([...STANDARD_VOLTAGES]);
    },
  );
});

describe("bankCapacityText (EBATT-548 D-2)", () => {
  it.each([
    [2, 200, 400, 320, "2P × 200 Ah = 400 Ah · meets the 320 Ah minimum"],
    [1, 340, 340, 320, "1P × 340 Ah = 340 Ah · meets the 320 Ah minimum"],
    [1, 100, 100, 320, "1P × 100 Ah = 100 Ah · below the 320 Ah minimum"],
    [2, 200, 400, null, "2P × 200 Ah = 400 Ah"],
    [3, 123.4, 370.20000000000005, 370.2, "3P × 123.4 Ah = 370.2 Ah · meets the 370.2 Ah minimum"],
  ])(
    "should describe %sP × %s Ah = %s Ah against minimum %s",
    (strings, unit, provided, minimum, expected) => {
      expect(bankCapacityText(strings, unit, provided, minimum)).toBe(expected);
    },
  );
});

describe("bankCapacityText reference-basis disclosure (EBATT-804)", () => {
  // The engine sizes the bank from 168 Ah × 1.056 = 177.408... Ah (IEEE 485 Table 1),
  // while the served row prints 168 Ah at 20 °C. The displayed equation must use the
  // compared unit and must name the basis, on every card.
  const CONVERTED = 168 * 1.056;
  const BASIS_20 = { ratedCapacityAh: 168, refTempC: 20 };

  it("should print a consistent 1P equation for a 20 °C VLA row and disclose the basis", () => {
    expect(bankCapacityText(1, CONVERTED, CONVERTED, 170, BASIS_20)).toBe(
      "1P × 177.4 Ah = 177.4 Ah (rated 168 Ah at 20 °C; compared on the IEEE 485 25 °C basis)" +
        " · meets the 170 Ah minimum",
    );
  });

  it("should keep a multi-string equation arithmetically consistent", () => {
    const provided = CONVERTED * 2;
    expect(bankCapacityText(2, provided / 2, provided, 340, BASIS_20)).toBe(
      "2P × 177.4 Ah = 354.8 Ah (rated 168 Ah at 20 °C; compared on the IEEE 485 25 °C basis)" +
        " · meets the 340 Ah minimum",
    );
  });

  it("should not disclose a basis when the compared unit is the printed rating (25 °C)", () => {
    expect(bankCapacityText(1, 168, 168, 170, { ratedCapacityAh: 168, refTempC: 25 })).toBe(
      "1P × 168 Ah = 168 Ah · below the 170 Ah minimum",
    );
  });

  it("should still disclose when a converted row carries no stored reference temperature", () => {
    expect(bankCapacityText(1, CONVERTED, CONVERTED, null, { ratedCapacityAh: 168, refTempC: null })).toBe(
      "1P × 177.4 Ah = 177.4 Ah (rated 168 Ah; compared on the IEEE 485 25 °C basis)",
    );
  });
});

describe("computeConfiguration bank sizing (EBATT-548 #1130)", () => {
  it("should build the audit's 108 V / 320 Ah bank as 9S × 2P of 200 Ah", () => {
    expect(computeConfiguration(108, 12, 320, 200, 48)).toMatchObject({
      cellsInSeries: 9,
      stringsInParallel: 2,
      totalUnits: 18,
      providedCapacityAh: 400,
    });
  });

  const REQUIRED = [1, 99.5, 100, 320, 333.3, 1000];
  const UNITS = [7, 100, 123.4, 200, 320, 2000];
  const ROWS = REQUIRED.flatMap((required) => UNITS.map((unit) => [required, unit] as const));

  // A bank needing more than MAX_PRACTICAL_STRINGS (4) strings never reaches a card: step 5b
  // excludes it (selection-engine.ts:709-717), pinned by selection-exclusion-gate.test.ts.
  // So only the minimum-capacity half of the invariant matters to the card text.
  it.each(ROWS)(
    "should never size a bank below the requested minimum for required=%s unit=%s",
    (required, unit) => {
      const c = computeConfiguration(108, 12, required, unit, null);
      expect(c.providedCapacityAh).toBeGreaterThanOrEqual(required - 1e-9);
      expect((c.stringsInParallel - 1) * unit).toBeLessThan(required);
      expect(bankCapacityText(c.stringsInParallel, unit, c.providedCapacityAh, required)).toContain(
        "· meets the",
      );
    },
  );
});
