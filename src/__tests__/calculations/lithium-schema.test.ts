/**
 * EBATT-912 Sprint 4: the lithium request contract (spec §4.6, §5 Sprint 4
 * cases 1–7). The schema alone does not resolve the margin; it refuses bodies
 * the route must reject before the engine runs.
 */
import { describe, expect, it } from "vitest";
import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import {
  resolveCellsInSeries,
  resolveDesignMargin,
} from "@/lib/calculations/shared/lithium-defaults";

const baseLoad = {
  id: 1,
  type: "dc" as const,
  power: 10,
  current: (10 * 1000) / 48,
  startTime: 0,
  endTime: 60,
  duration: 60,
};

const lithium = (extra: Record<string, unknown> = {}) => ({
  loads: [baseLoad],
  batteryType: "lithium" as const,
  ...extra,
});

function issuePaths(body: unknown): string[] {
  const result = ieee485InputSchema.safeParse(body);
  expect(result.success).toBe(false);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
}

function messagesAt(body: unknown, path: string): string[] {
  const result = ieee485InputSchema.safeParse(body);
  expect(result.success).toBe(false);
  return result.success
    ? []
    : result.error.issues
        .filter((issue) => issue.path.join(".") === path)
        .map((issue) => issue.message);
}

describe("lithium request schema (EBATT-912 Sprint 4)", () => {
  it("1. leaves designMargin undefined and resolves it per chemistry", () => {
    const parsed = ieee485InputSchema.parse(lithium());
    expect(parsed.designMargin).toBeUndefined();
    expect(resolveDesignMargin("lithium", parsed.designMargin)).toBe(1.1);
    expect(resolveDesignMargin("vrla", parsed.designMargin)).toBe(1.15);
    expect(resolveDesignMargin("lithium", 1.15)).toBe(1.15);
    expect(resolveDesignMargin("vrla", 1.15)).toBe(1.15);
    expect(resolveCellsInSeries(48, undefined)).toBe(15);
    expect(resolveCellsInSeries(115.2, undefined)).toBe(36);
    expect(resolveCellsInSeries(51.2, undefined)).toBe(16);
    expect(resolveCellsInSeries(48, 20)).toBe(20);
  });

  it("2. refuses lithium options on a non-lithium body at lithium", () => {
    const paths = issuePaths({
      loads: [baseLoad],
      batteryType: "vrla",
      lithium: { continuousC: 1 },
    });
    expect(paths).toContain("lithium");
  });

  it("3. refuses agingFactor beside lithium.endOfLifeFraction at agingFactor", () => {
    const paths = issuePaths(
      lithium({ agingFactor: 1.25, lithium: { endOfLifeFraction: 0.7 } }),
    );
    expect(paths).toContain("agingFactor");
  });

  it("4. refuses a lithium temperature below the discharge floor", () => {
    expect(issuePaths(lithium({ temperature: -25 }))).toContain("temperature");
    expect(ieee485InputSchema.safeParse(lithium({ temperature: -10 })).success).toBe(true);
    expect(
      issuePaths(lithium({ temperature: -15, lithium: { minDischargeTemperature: -10 } })),
    ).toContain("temperature");
  });

  it("5. caps shortTimeTiers at three", () => {
    const tier = { cRating: 2, durationSeconds: 15 };
    expect(
      issuePaths(lithium({ lithium: { shortTimeTiers: [tier, tier, tier, tier] } })),
    ).toContain("lithium.shortTimeTiers");
    expect(
      ieee485InputSchema.safeParse(lithium({ lithium: { shortTimeTiers: [tier, tier, tier] } }))
        .success,
    ).toBe(true);
  });

  it("6. refuses a non-positive current bus", () => {
    expect(
      issuePaths(
        lithium({ minOperatingVoltage: 3, cableVoltageDrop: 3, batteryType: "lithium" }),
      ),
    ).toContain("minOperatingVoltage");
    expect(
      ieee485InputSchema.safeParse(
        lithium({ minOperatingVoltage: 4, cableVoltageDrop: 3 }),
      ).success,
    ).toBe(true);
  });

  it("7. requires a positive integer cellsInSeries", () => {
    expect(issuePaths(lithium({ lithium: { cellsInSeries: 0 } }))).toContain(
      "lithium.cellsInSeries",
    );
    expect(issuePaths(lithium({ lithium: { cellsInSeries: 15.5 } }))).toContain(
      "lithium.cellsInSeries",
    );
    expect(
      ieee485InputSchema.safeParse(lithium({ lithium: { cellsInSeries: 16 } })).success,
    ).toBe(true);
  });

  it("8. accepts the four LFP-2 keys and inserts no default", () => {
    const table = [
      { temperatureC: 0, continuousC: 0.5 },
      { temperatureC: 25, continuousC: 1 },
    ];
    const parsed = ieee485InputSchema.parse(
      lithium({
        lithium: {
          currentRatingByTemperature: table,
          startingCharge: 0.9,
          maxDischargeTemperature: 55,
          cellChemistry: "LFP",
        },
      }),
    );
    expect(parsed.lithium?.currentRatingByTemperature).toEqual(table);
    expect(parsed.lithium?.startingCharge).toBe(0.9);
    expect(parsed.lithium?.maxDischargeTemperature).toBe(55);
    expect(parsed.lithium?.cellChemistry).toBe("LFP");
    const empty = ieee485InputSchema.parse(lithium({ lithium: {} }));
    expect(empty.lithium).toEqual({});
  });

  it("9. refuses a rating table beside continuousC", () => {
    const paths = issuePaths(
      lithium({
        lithium: {
          continuousC: 1,
          currentRatingByTemperature: [{ temperatureC: 25, continuousC: 1 }],
        },
      }),
    );
    expect(paths).toContain("lithium.currentRatingByTemperature");
  });

  it("10. refuses two rows at one temperature", () => {
    const paths = issuePaths(
      lithium({
        lithium: {
          currentRatingByTemperature: [
            { temperatureC: 25, continuousC: 1 },
            { temperatureC: 25, continuousC: 0.5 },
          ],
        },
      }),
    );
    expect(paths).toContain("lithium.currentRatingByTemperature");
  });

  it("11. bounds the table, the C rating and the starting charge", () => {
    const sevenRows = Array.from({ length: 7 }, (_, index) => ({
      temperatureC: index * 5,
      continuousC: 1,
    }));
    expect(
      issuePaths(lithium({ lithium: { currentRatingByTemperature: sevenRows } })),
    ).toContain("lithium.currentRatingByTemperature");
    expect(
      issuePaths(
        lithium({
          lithium: {
            currentRatingByTemperature: [{ temperatureC: 25, continuousC: 0 }],
          },
        }),
      ).some((path) => path.startsWith("lithium.currentRatingByTemperature")),
    ).toBe(true);
    expect(issuePaths(lithium({ lithium: { startingCharge: 0 } }))).toContain(
      "lithium.startingCharge",
    );
    expect(issuePaths(lithium({ lithium: { startingCharge: 1.5 } }))).toContain(
      "lithium.startingCharge",
    );
    expect(
      ieee485InputSchema.safeParse(
        lithium({ lithium: { currentRatingByTemperature: null } }),
      ).success,
    ).toBe(true);
  });

  it("12. refuses a design temperature below the coldest rating-table row", () => {
    const table = [{ temperatureC: 0, continuousC: 0.5 }];
    expect(
      issuePaths(lithium({ temperature: -5, lithium: { currentRatingByTemperature: table } })),
    ).toContain("temperature");
    expect(
      ieee485InputSchema.safeParse(
        lithium({ temperature: 0, lithium: { currentRatingByTemperature: table } }),
      ).success,
    ).toBe(true);
  });

  it("13. refuses a starting charge at or below 1 - usableFraction", () => {
    expect(issuePaths(lithium({ lithium: { startingCharge: 0.05 } }))).toContain(
      "lithium.startingCharge",
    );
    expect(
      ieee485InputSchema.safeParse(lithium({ lithium: { startingCharge: 0.06 } })).success,
    ).toBe(true);
    expect(
      issuePaths(lithium({ lithium: { startingCharge: 0.09, usableFraction: 0.9 } })),
    ).toContain("lithium.startingCharge");
    // Float boundaries where `s <= 1 - u` would wrongly accept but the engine's
    // `u - (1 - s) <= 0` refuses; the schema must refuse them too (no 500 path).
    expect(
      issuePaths(lithium({ lithium: { startingCharge: 0.1, usableFraction: 0.9 } })),
    ).toContain("lithium.startingCharge");
    expect(
      issuePaths(lithium({ lithium: { startingCharge: 0.2, usableFraction: 0.8 } })),
    ).toContain("lithium.startingCharge");
    expect(
      ieee485InputSchema.safeParse(
        lithium({ lithium: { startingCharge: 0.2, usableFraction: 0.9 } }),
      ).success,
    ).toBe(true);
  });

  it("14. refuses an entered discharge ceiling below the design temperature", () => {
    expect(
      issuePaths(lithium({ temperature: 60, lithium: { maxDischargeTemperature: 50 } })),
    ).toContain("temperature");
    expect(
      ieee485InputSchema.safeParse(
        lithium({ temperature: 25, lithium: { maxDischargeTemperature: 25 } }),
      ).success,
    ).toBe(true);
    expect(
      ieee485InputSchema.safeParse(
        lithium({ temperature: 25, lithium: { maxDischargeTemperature: 30 } }),
      ).success,
    ).toBe(true);
  });

  it("15. accepts every EBATT-942 string-design key and defaults none", () => {
    const body = lithium({
      lithium: {
        floatVoltage: 54,
        cellChargeMaxV: 3.65,
        cellCutoffV: 2.5,
        cellFloatMinV: 3.3,
        cellFloatMaxV: 3.45,
      },
    });
    const parsed = ieee485InputSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.lithium).toEqual({
        floatVoltage: 54,
        cellChargeMaxV: 3.65,
        cellCutoffV: 2.5,
        cellFloatMinV: 3.3,
        cellFloatMaxV: 3.45,
      });
    }
    expect(ieee485InputSchema.parse(lithium({ lithium: {} })).lithium).toEqual({});
  });

  it("16. refuses a one-sided float window at lithium.cellFloatMinV", () => {
    expect(issuePaths(lithium({ lithium: { cellFloatMinV: 3.3 } }))).toContain(
      "lithium.cellFloatMinV",
    );
    expect(issuePaths(lithium({ lithium: { cellFloatMaxV: 3.45 } }))).toContain(
      "lithium.cellFloatMinV",
    );
    // A bus float voltage without the window, or a window without it, is accepted.
    expect(
      ieee485InputSchema.safeParse(lithium({ lithium: { floatVoltage: 54 } })).success,
    ).toBe(true);
    expect(
      ieee485InputSchema.safeParse(
        lithium({ lithium: { cellFloatMinV: 3.3, cellFloatMaxV: 3.45 } }),
      ).success,
    ).toBe(true);
  });

  it("17. refuses inverted float and charge/cut-off orderings", () => {
    expect(
      issuePaths(lithium({ lithium: { cellFloatMinV: 3.45, cellFloatMaxV: 3.3 } })),
    ).toContain("lithium.cellFloatMaxV");
    expect(
      issuePaths(lithium({ lithium: { cellFloatMinV: 3.4, cellFloatMaxV: 3.4 } })),
    ).toContain("lithium.cellFloatMaxV");
    expect(
      issuePaths(lithium({ lithium: { cellChargeMaxV: 3.4, cellCutoffV: 3.4 } })),
    ).toContain("lithium.cellChargeMaxV");
    expect(
      issuePaths(lithium({ lithium: { cellChargeMaxV: 3.3, cellCutoffV: 3.4 } })),
    ).toContain("lithium.cellChargeMaxV");
    expect(
      ieee485InputSchema.safeParse(
        lithium({ lithium: { cellChargeMaxV: 3.65, cellCutoffV: 2.5 } }),
      ).success,
    ).toBe(true);
  });

  it("18. accepts the four recharge keys together and the independent keys alone, with no default", () => {
    const all = {
      rechargeTimeHours: 4,
      chargeCurrentLimitA: 100,
      chargeTemperatureMinC: 0,
      chargeTemperatureMaxC: 45,
    };
    const together = ieee485InputSchema.safeParse(lithium({ lithium: all }));
    expect(together.success).toBe(true);
    expect(together.success ? together.data.lithium : null).toEqual(all);
    // The two window keys are a pair (case 20); the third and fourth keys stand alone.
    for (const [key, value] of [
      ["rechargeTimeHours", 4],
      ["chargeCurrentLimitA", 100],
    ] as const) {
      const single = ieee485InputSchema.safeParse(lithium({ lithium: { [key]: value } }));
      expect(single.success).toBe(true);
      expect(single.success ? single.data.lithium : null).toEqual({ [key]: value });
    }
    const blank = ieee485InputSchema.safeParse(lithium({ lithium: {} }));
    expect(blank.success).toBe(true);
    expect(blank.success ? blank.data.lithium : null).toEqual({});
  });

  it("19. refuses a zero or negative recharge time and charge current limit", () => {
    expect(issuePaths(lithium({ lithium: { rechargeTimeHours: 0 } }))).toContain(
      "lithium.rechargeTimeHours",
    );
    expect(issuePaths(lithium({ lithium: { rechargeTimeHours: -1 } }))).toContain(
      "lithium.rechargeTimeHours",
    );
    expect(issuePaths(lithium({ lithium: { chargeCurrentLimitA: 0 } }))).toContain(
      "lithium.chargeCurrentLimitA",
    );
    expect(issuePaths(lithium({ lithium: { chargeCurrentLimitA: -1 } }))).toContain(
      "lithium.chargeCurrentLimitA",
    );
  });

  it("20. refuses a one-sided charge temperature window at lithium.chargeTemperatureMinC", () => {
    const windowMessage =
      "Enter chargeTemperatureMinC and chargeTemperatureMaxC together, or neither: a charge temperature window needs both limits.";
    expect(
      messagesAt(
        lithium({ lithium: { chargeTemperatureMinC: 0 } }),
        "lithium.chargeTemperatureMinC",
      ),
    ).toEqual([windowMessage]);
    expect(
      messagesAt(
        lithium({ lithium: { chargeTemperatureMaxC: 45 } }),
        "lithium.chargeTemperatureMinC",
      ),
    ).toEqual([windowMessage]);
  });

  it("21. refuses an inverted charge temperature window at lithium.chargeTemperatureMaxC", () => {
    expect(
      messagesAt(
        lithium({ lithium: { chargeTemperatureMinC: 10, chargeTemperatureMaxC: 5 } }),
        "lithium.chargeTemperatureMaxC",
      ),
    ).toEqual(["chargeTemperatureMaxC 5 °C must be above chargeTemperatureMinC 10 °C."]);
    expect(
      ieee485InputSchema.safeParse(
        lithium({ lithium: { chargeTemperatureMinC: 0, chargeTemperatureMaxC: 45 } }),
      ).success,
    ).toBe(true);
    expect(
      ieee485InputSchema.safeParse(
        lithium({ lithium: { chargeTemperatureMinC: -10, chargeTemperatureMaxC: 0 } }),
      ).success,
    ).toBe(true);
  });

  it("22. parses a design temperature outside the window and a time or limit alone", () => {
    expect(
      ieee485InputSchema.safeParse(
        lithium({
          temperature: -5,
          lithium: { chargeTemperatureMinC: 0, chargeTemperatureMaxC: 45 },
        }),
      ).success,
    ).toBe(true);
    expect(
      ieee485InputSchema.safeParse(
        lithium({
          temperature: 50,
          lithium: { chargeTemperatureMinC: 0, chargeTemperatureMaxC: 45 },
        }),
      ).success,
    ).toBe(true);
    expect(
      ieee485InputSchema.safeParse(lithium({ lithium: { rechargeTimeHours: 4 } })).success,
    ).toBe(true);
    expect(
      ieee485InputSchema.safeParse(lithium({ lithium: { chargeCurrentLimitA: 100 } })).success,
    ).toBe(true);
  });

  it("23. accepts a charge efficiency factor of 1, 1.05 and 2 and refuses 0.99 and 2.01", () => {
    for (const chargeEfficiencyFactor of [1, 1.05, 2]) {
      const result = ieee485InputSchema.safeParse(
        lithium({ lithium: { chargeEfficiencyFactor } }),
      );
      expect(result.success).toBe(true);
      expect(result.success ? result.data.lithium : null).toEqual({ chargeEfficiencyFactor });
    }
    for (const chargeEfficiencyFactor of [0.99, 2.01]) {
      expect(
        issuePaths(lithium({ lithium: { chargeEfficiencyFactor } })),
      ).toContain("lithium.chargeEfficiencyFactor");
    }
  });
});
