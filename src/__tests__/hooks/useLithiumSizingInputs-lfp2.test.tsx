// @vitest-environment jsdom
/**
 * EBATT-939 Sprint 1 — LFP-2 rating inputs in useLithiumSizingInputs.
 *
 * SPEC §5 S1 cases 1–7: the ceiling, the starting charge, the up-to-six-row
 * current-by-temperature table, the table/single-rating conflict, and the
 * schema round-trip. The EBATT-914 suite stays untouched and pins the old
 * behaviour; this file pins only the new fields.
 */
import { describe, it, expect, afterEach } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import {
  EMPTY_LITHIUM_FIELDS,
  buildLithiumQuery,
  useLithiumSizingInputs,
  type LithiumRatingRowFields,
  type LithiumSizingFieldValues,
} from "@/hooks/useLithiumSizingInputs";
import { lithiumInputSchema } from "@/lib/calculations/shared/lithium-schema";

afterEach(() => {
  cleanup();
});

function form(overrides: Partial<LithiumSizingFieldValues> = {}): LithiumSizingFieldValues {
  return { ...EMPTY_LITHIUM_FIELDS, ...overrides };
}

function blankRows(): LithiumRatingRowFields[] {
  return Array.from({ length: 6 }, () => ({ temperatureC: "", continuousC: "" }));
}

describe("buildLithiumQuery — LFP-2 rating inputs", () => {
  it("1. a blank form still yields no query and no errors", () => {
    const { query, errors } = buildLithiumQuery(EMPTY_LITHIUM_FIELDS);
    expect(query).toBeUndefined();
    expect(errors).toEqual({});
    expect(EMPTY_LITHIUM_FIELDS.ratingRows).toHaveLength(6);
    expect(EMPTY_LITHIUM_FIELDS.maxDischargeTemperature).toBe("");
    expect(EMPTY_LITHIUM_FIELDS.startingChargePercent).toBe("");
  });

  it("2. the ceiling is carried; a non-finite ceiling is an error and no query", () => {
    expect(buildLithiumQuery(form({ maxDischargeTemperature: 45 })).query).toEqual({
      maxDischargeTemperature: 45,
    });
    const nan = buildLithiumQuery(form({ maxDischargeTemperature: NaN }));
    expect(nan.errors.maxDischargeTemperature).toBe("Enter a temperature in °C.");
    expect(nan.query).toBeUndefined();
    const inf = buildLithiumQuery(form({ maxDischargeTemperature: Infinity }));
    expect(inf.errors.maxDischargeTemperature).toBe("Enter a temperature in °C.");
    expect(inf.query).toBeUndefined();
  });

  it("3. starting charge converts percent to a fraction and refuses 0, -1 and 101", () => {
    expect(buildLithiumQuery(form({ startingChargePercent: 50 })).query).toEqual({
      startingCharge: 0.5,
    });
    expect(buildLithiumQuery(form({ startingChargePercent: 100 })).query).toEqual({
      startingCharge: 1,
    });
    for (const value of [0, -1, 101]) {
      const result = buildLithiumQuery(form({ startingChargePercent: value }));
      expect(result.errors.startingChargePercent).toBeDefined();
      expect(result.query).toBeUndefined();
    }
  });

  it("4. one rating row is sent as a table and the row array stays length 6", () => {
    const { result } = renderHook(() => useLithiumSizingInputs());

    act(() => {
      result.current.setRatingRow(0, "temperatureC", 0);
    });
    act(() => {
      result.current.setRatingRow(0, "continuousC", 0.5);
    });

    expect(result.current.fields.ratingRows).toHaveLength(6);
    expect(result.current.query).toEqual({
      currentRatingByTemperature: [{ temperatureC: 0, continuousC: 0.5 }],
    });
  });

  it("5. half rows, duplicate temperatures and a non-positive C each report their row", () => {
    const half = blankRows();
    half[0] = { temperatureC: 0, continuousC: "" };
    expect(buildLithiumQuery(form({ ratingRows: half })).errors.ratingRow1).toBe(
      "Enter both a temperature and a C rating, or leave both blank.",
    );

    const duplicate = blankRows();
    duplicate[0] = { temperatureC: 10, continuousC: 0.5 };
    duplicate[1] = { temperatureC: 10, continuousC: 1 };
    expect(buildLithiumQuery(form({ ratingRows: duplicate })).errors.ratingRow2).toBe(
      "Each temperature can appear once.",
    );

    const zeroC = blankRows();
    zeroC[0] = { temperatureC: 0, continuousC: 0 };
    expect(buildLithiumQuery(form({ ratingRows: zeroC })).errors.ratingRow1).toBe(
      "Enter a temperature in °C and a C rating above 0.",
    );

    const six = blankRows().map((_, index) => ({
      temperatureC: index * 5,
      continuousC: 0.5 + index * 0.1,
    }));
    expect(buildLithiumQuery(form({ ratingRows: six })).query?.currentRatingByTemperature).toEqual(
      six,
    );
  });

  it("6. a table plus a single rating is refused; clearing the single rating restores it", () => {
    const rows = blankRows();
    rows[0] = { temperatureC: 0, continuousC: 0.5 };
    const conflict = buildLithiumQuery(form({ continuousC: 1, ratingRows: rows }));
    expect(conflict.errors.currentRating).toBe(
      "Enter a temperature table or a single continuous rating, not both.",
    );
    expect(conflict.query).toBeUndefined();

    const restored = buildLithiumQuery(form({ continuousC: "", ratingRows: rows }));
    expect(restored.errors.currentRating).toBeUndefined();
    expect(restored.query).toEqual({
      currentRatingByTemperature: [{ temperatureC: 0, continuousC: 0.5 }],
    });
  });

  it("7. every built query round-trips through lithiumInputSchema", () => {
    const rows = blankRows();
    rows[0] = { temperatureC: 0, continuousC: 0.5 };
    const query = buildLithiumQuery(
      form({
        cellsInSeries: 15,
        maxDischargeTemperature: 45,
        startingChargePercent: 50,
        ratingRows: rows,
      }),
    ).query;
    expect(query).toBeDefined();
    expect(lithiumInputSchema.safeParse(query).success).toBe(true);

    const ceilingOnly = buildLithiumQuery(form({ maxDischargeTemperature: 45 })).query;
    expect(lithiumInputSchema.safeParse(ceilingOnly).success).toBe(true);
  });
});

describe("buildLithiumQuery — EBATT-942 string design inputs", () => {
  it("S4-1. the five new fields are blank and a blank form still yields no query or errors", () => {
    expect(EMPTY_LITHIUM_FIELDS.floatVoltage).toBe("");
    expect(EMPTY_LITHIUM_FIELDS.cellChargeMaxV).toBe("");
    expect(EMPTY_LITHIUM_FIELDS.cellCutoffV).toBe("");
    expect(EMPTY_LITHIUM_FIELDS.cellFloatMinV).toBe("");
    expect(EMPTY_LITHIUM_FIELDS.cellFloatMaxV).toBe("");

    const { query, errors } = buildLithiumQuery(EMPTY_LITHIUM_FIELDS);
    expect(query).toBeUndefined();
    expect(errors).toEqual({});
  });

  it("S4-2. the float trio maps to its query keys and round-trips lithiumInputSchema", () => {
    const { query, errors } = buildLithiumQuery(
      form({ floatVoltage: 54, cellFloatMinV: 3.3, cellFloatMaxV: 3.45 }),
    );
    expect(errors).toEqual({});
    expect(query).toEqual({ floatVoltage: 54, cellFloatMinV: 3.3, cellFloatMaxV: 3.45 });
    expect(lithiumInputSchema.safeParse(query).success).toBe(true);
  });

  it("S4-3. one float bound, an inverted window and chargeMax <= cutoff are refused", () => {
    const oneBound = buildLithiumQuery(form({ cellFloatMinV: 3.3 }));
    expect(oneBound.errors.floatWindow).toBe(
      "Enter cellFloatMinV and cellFloatMaxV together, or neither: a float window needs both limits.",
    );
    expect(oneBound.query).toBeUndefined();

    const inverted = buildLithiumQuery(form({ cellFloatMinV: 3.45, cellFloatMaxV: 3.3 }));
    expect(inverted.errors.floatWindow).toBe(
      "cellFloatMaxV 3.3 V/cell must be above cellFloatMinV 3.45 V/cell.",
    );
    expect(inverted.query).toBeUndefined();

    const chargeOrder = buildLithiumQuery(
      form({ cellChargeMaxV: 3.5, cellCutoffV: 3.5 }),
    );
    expect(chargeOrder.errors.cellChargeMaxV).toBe(
      "cellChargeMaxV 3.5 V/cell must be above cellCutoffV 3.5 V/cell.",
    );
    expect(chargeOrder.query).toBeUndefined();
  });

  it("S4-4. 0, a negative and NaN in any of the five fields report that field and no query", () => {
    const messages: Record<string, string> = {
      floatVoltage: "Enter the bus float voltage in volts.",
      cellChargeMaxV: "Enter the charge maximum per cell in V/cell.",
      cellCutoffV: "Enter the cut-off per cell in V/cell.",
      cellFloatMinV: "Enter the bottom of the float window in V/cell.",
      cellFloatMaxV: "Enter the top of the float window in V/cell.",
    };
    for (const [field, message] of Object.entries(messages)) {
      for (const value of [0, -1, Number.NaN]) {
        const result = buildLithiumQuery(
          form({ [field]: value } as Partial<LithiumSizingFieldValues>),
        );
        expect(result.errors[field]).toBe(message);
        expect(result.query).toBeUndefined();
      }
    }
  });

  it("S4-7. the moved symbols still resolve through the hook's re-export", () => {
    expect(typeof buildLithiumQuery).toBe("function");
    expect(typeof useLithiumSizingInputs).toBe("function");
    expect(buildLithiumQuery(form({ floatVoltage: 54 })).query).toEqual({ floatVoltage: 54 });
  });
});

describe("buildLithiumQuery — EBATT-945 recharge inputs", () => {
  it("S5-1. the five recharge fields are blank and a blank form yields no query or errors", () => {
    expect(EMPTY_LITHIUM_FIELDS.rechargeTimeHours).toBe("");
    expect(EMPTY_LITHIUM_FIELDS.chargeCurrentLimitA).toBe("");
    expect(EMPTY_LITHIUM_FIELDS.chargeTemperatureMinC).toBe("");
    expect(EMPTY_LITHIUM_FIELDS.chargeTemperatureMaxC).toBe("");
    expect(EMPTY_LITHIUM_FIELDS.chargeEfficiencyFactor).toBe("");

    const { query, errors } = buildLithiumQuery(EMPTY_LITHIUM_FIELDS);
    expect(query).toBeUndefined();
    expect(errors).toEqual({});
  });

  it("S5-2. the four recharge keys map and round-trip; the factor maps without a schema round-trip", () => {
    const { query, errors } = buildLithiumQuery(
      form({
        rechargeTimeHours: 4,
        chargeCurrentLimitA: 100,
        chargeTemperatureMinC: 0,
        chargeTemperatureMaxC: 45,
      }),
    );
    expect(errors).toEqual({});
    expect(query).toEqual({
      rechargeTimeHours: 4,
      chargeCurrentLimitA: 100,
      chargeTemperatureMinC: 0,
      chargeTemperatureMaxC: 45,
    });
    expect(lithiumInputSchema.safeParse(query).success).toBe(true);

    const factored = buildLithiumQuery(form({ chargeEfficiencyFactor: 1.05 }));
    expect(factored.errors).toEqual({});
    expect(factored.query).toEqual({ chargeEfficiencyFactor: 1.05 });
  });

  it("S5-3. time, limit and factor refusals carry the exact message and no query", () => {
    for (const value of [0, -1, Number.NaN, Infinity]) {
      const result = buildLithiumQuery(form({ rechargeTimeHours: value }));
      expect(result.errors.rechargeTimeHours).toBe("Enter a recharge time above 0 hours.");
      expect(result.query).toBeUndefined();
    }

    for (const value of [0, -1, Number.NaN]) {
      const result = buildLithiumQuery(form({ chargeCurrentLimitA: value }));
      expect(result.errors.chargeCurrentLimitA).toBe(
        "Enter a charge current limit above 0 A.",
      );
      expect(result.query).toBeUndefined();
    }

    for (const value of [0.99, 2.01, Number.NaN]) {
      const result = buildLithiumQuery(form({ chargeEfficiencyFactor: value }));
      expect(result.errors.chargeEfficiencyFactor).toBe(
        `chargeEfficiencyFactor ${value} must be between 1 and 2 (ampere-hours returned per ampere-hour removed).`,
      );
      expect(result.query).toBeUndefined();
    }
  });

  it("S5-4. the charge temperature window refuses a lone bound and an inverted pair, and maps a valid pair", () => {
    const pairMessage =
      "Enter chargeTemperatureMinC and chargeTemperatureMaxC together, or neither: " +
      "a charge temperature window needs both limits.";

    const loneMin = buildLithiumQuery(form({ chargeTemperatureMinC: 0 }));
    expect(loneMin.errors.chargeTemperatureWindow).toBe(pairMessage);
    expect(loneMin.query).toBeUndefined();

    const loneMax = buildLithiumQuery(form({ chargeTemperatureMaxC: 45 }));
    expect(loneMax.errors.chargeTemperatureWindow).toBe(pairMessage);
    expect(loneMax.query).toBeUndefined();

    const inverted = buildLithiumQuery(
      form({ chargeTemperatureMinC: 10, chargeTemperatureMaxC: 5 }),
    );
    expect(inverted.errors.chargeTemperatureWindow).toBe(
      "chargeTemperatureMaxC 5 °C must be above chargeTemperatureMinC 10 °C.",
    );
    expect(inverted.query).toBeUndefined();

    const valid = buildLithiumQuery(
      form({ chargeTemperatureMinC: 0, chargeTemperatureMaxC: 45 }),
    );
    expect(valid.errors).toEqual({});
    expect(valid.query).toEqual({ chargeTemperatureMinC: 0, chargeTemperatureMaxC: 45 });

    const nonFinite = buildLithiumQuery(
      form({ chargeTemperatureMinC: Number.NaN, chargeTemperatureMaxC: 45 }),
    );
    expect(nonFinite.errors.chargeTemperatureMinC).toBe("Enter a temperature in °C.");
    expect(nonFinite.errors.chargeTemperatureWindow).toBeUndefined();
    expect(nonFinite.query).toBeUndefined();
  });

  it("S5-5. the moved string-design refusals still hold through the public builder", () => {
    expect(typeof buildLithiumQuery).toBe("function");

    const oneBound = buildLithiumQuery(form({ cellFloatMinV: 3.3 }));
    expect(oneBound.errors.floatWindow).toBe(
      "Enter cellFloatMinV and cellFloatMaxV together, or neither: a float window needs both limits.",
    );

    const inverted = buildLithiumQuery(form({ cellFloatMinV: 3.45, cellFloatMaxV: 3.3 }));
    expect(inverted.errors.floatWindow).toBe(
      "cellFloatMaxV 3.3 V/cell must be above cellFloatMinV 3.45 V/cell.",
    );

    const zero = buildLithiumQuery(form({ floatVoltage: 0 }));
    expect(zero.errors.floatVoltage).toBe("Enter the bus float voltage in volts.");
    expect(zero.query).toBeUndefined();
  });
});
