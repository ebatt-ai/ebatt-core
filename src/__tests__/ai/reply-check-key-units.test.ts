/**
 * EBATT-957 Sprint 1 — the ordered key-to-unit map (SPEC §4.1, plan Phase 1.4).
 *
 * Pure, no mocks: the map is exercised through `quantitiesFromUnknown`, so a
 * future reorder that reads `ambientTemperatureMin` as minutes, or an hour key
 * as minutes (which never folds), fails loudly on the exact canonical value.
 *
 * Every T1 fixture text uses the en dash U+2013 per the binding operator
 * amendment: with an ASCII hyphen `QUANTITY_RE`'s `-?` reads the range as
 * `-30 °C`.
 */
import { describe, expect, it } from "vitest";

import { checkReply, type ReplyCheckResult, type ReplyCheckToolResult } from "@/lib/ai/reply-check";
import { quantitiesFromUnknown } from "@/lib/ai/reply-check/normalise";

const T1_TEXT = "8 h, 15–30 °C, 23.15 A, 1.85 V/cell";
const T1_PARAMS = {
  systemVoltage: 108,
  backupDuration: 8,
  totalContinuousLoad: 23.15,
  ambientTemperature: 15,
  ambientTemperatureMin: 15,
  ambientTemperatureMax: 30,
  endOfDischargeVpc: 1.85,
  designMarginPercent: 15,
};
const T1_TOOL_RESULTS: ReplyCheckToolResult[] = [
  { toolName: "interpretProjectDocument", input: { uploadId: "ra957-t1" }, output: { status: "ready", params: T1_PARAMS } },
  { toolName: "calculateIEEE485", input: { systemVoltage: 108 }, output: { requiredCapacityAh: 319, avgCurrentA: 23.15, totalDurationHours: 8 } },
];

describe("ordered key-to-unit map", () => {
  it("1 — reads temperatures as °C, never as minutes or a bare suffix", () => {
    expect(quantitiesFromUnknown({ ambientTemperatureMin: 15 })).toEqual([{ value: 15, unit: "°C" }]);
    expect(quantitiesFromUnknown({ ambientTemperatureMax: 30 })).toEqual([{ value: 30, unit: "°C" }]);
    expect(quantitiesFromUnknown({ ambientTemperature: 15 })).toEqual([{ value: 15, unit: "°C" }]);
    expect(quantitiesFromUnknown({ environmental: 15, environment: { temperatureC: 25 } })).toEqual([{ value: 25, unit: "°C" }]);
    expect(quantitiesFromUnknown({ sizingTemperature: 15 })).toEqual([{ value: 15, unit: "°C" }]);
  });

  it("2 — reads per-cell voltage as V before the generic c fallback", () => {
    expect(quantitiesFromUnknown({ endOfDischargeVpc: 1.85 })).toEqual([{ value: 1.85, unit: "V" }]);
    expect(quantitiesFromUnknown({ endVoltagePerCell: 1.85 })).toEqual([{ value: 1.85, unit: "V" }]);
    expect(quantitiesFromUnknown({ dcVoltage: 108 })).toEqual([{ value: 108, unit: "V" }]);
    expect(quantitiesFromUnknown({ systemVoltage: 108 })).toEqual([{ value: 108, unit: "V" }]);
    expect(quantitiesFromUnknown({ lithiumSizing: { ampereHourVoltage: 3.2 } })).toEqual([{ value: 3.2, unit: "V" }]);
  });

  it("3 — folds hour keys to minutes and leaves minute keys as minutes", () => {
    expect(quantitiesFromUnknown({ backupDuration: 8 })).toEqual([{ value: 480, unit: "min" }]);
    expect(quantitiesFromUnknown({ totalDurationHours: 8 })).toEqual([{ value: 480, unit: "min" }]);
    expect(quantitiesFromUnknown({ backupDuration: { hours: 8 } })).toEqual([{ value: 480, unit: "min" }]);
    expect(quantitiesFromUnknown({ dischargeTimeMinutes: 480 })).toEqual([{ value: 480, unit: "min" }]);
    expect(quantitiesFromUnknown({ backupDuration: { minutes: 480 } })).toEqual([{ value: 480, unit: "min" }]);
    expect(quantitiesFromUnknown({ dutyCycle: [{ startTime: 0, endTime: 60 }] })).toEqual([
      { value: 0, unit: "min" },
      { value: 60, unit: "min" },
    ]);
  });

  it("4 — reads load/current and capacity keys", () => {
    expect(quantitiesFromUnknown({ totalContinuousLoad: 23.15 })).toEqual([{ value: 23.15, unit: "A" }]);
    expect(quantitiesFromUnknown({ totalLoadAmps: 23.15, peakLoadAmps: 40 })).toEqual([
      { value: 23.15, unit: "A" },
      { value: 40, unit: "A" },
    ]);
    expect(quantitiesFromUnknown({ continuousLoad: { amps: 23.15 } })).toEqual([{ value: 23.15, unit: "A" }]);
    expect(quantitiesFromUnknown({ momentaryLoads: [{ amps: 10, durationMs: 500 }] })).toEqual([{ value: 10, unit: "A" }]);
    expect(quantitiesFromUnknown({ peakCurrentA: 40, avgCurrentA: 23.15 })).toEqual([
      { value: 40, unit: "A" },
      { value: 23.15, unit: "A" },
    ]);
    expect(quantitiesFromUnknown({ nominal_capacity_ah: 300 })).toEqual([{ value: 300, unit: "Ah" }]);
    expect(quantitiesFromUnknown({ requiredCapacityAh: 319 })).toEqual([{ value: 319, unit: "Ah" }]);
    expect(quantitiesFromUnknown({ loadKw: 2.5 })).toEqual([{ value: 2500, unit: "W" }]);
    expect(quantitiesFromUnknown({ totalLoadWatts: 2000 })).toEqual([{ value: 2000, unit: "W" }]);
  });

  it("5 — dimensionless, unsupported and unkeyed counts produce no quantity", () => {
    expect(quantitiesFromUnknown({
      designMarginPercent: 15,
      temperatureFactor: 0.9,
      agingFactor: 1.25,
      completenessPercent: 80,
      confidence: 0.9,
      capacityMarginPercent: 10,
      candidatesEvaluated: 10,
    })).toEqual([]);
    expect(quantitiesFromUnknown({
      energyCapacityKwh: 10,
      durationMs: 500,
      durationSeconds: 30,
      roomDimensions: { lengthM: 2 },
    })).toEqual([]);
    expect(quantitiesFromUnknown({ cellsInSeries: 54, stringsInParallel: 2, totalUnits: 108, totalWeightKg: 500 })).toEqual([]);
    expect(quantitiesFromUnknown({ designMargin: 1.1, agingFactor: 1.25, designLifeYears: 10, gapCount: 2 })).toEqual([]);
  });

  it("6 — the engine and selection metadata shapes map exactly", () => {
    expect(quantitiesFromUnknown({
      battery: { nominal_voltage: 12, nominal_capacity_ah: 300 },
      voltageExclusions: { systemVoltage: 108, entries: [{ batteryVoltage: 12 }] },
      configuration: { providedCapacityAh: 300, cellsInSeries: 54, stringsInParallel: 2, totalUnits: 108, totalWeightKg: 500, capacityMarginPercent: 10 },
    })).toEqual([
      { value: 12, unit: "V" },
      { value: 300, unit: "Ah" },
      { value: 108, unit: "V" },
      { value: 12, unit: "V" },
      { value: 300, unit: "Ah" },
    ]);
    expect(quantitiesFromUnknown({
      metadata: {
        endVoltagePerCell: 1.85,
        criteriaUsed: { endVoltagePerCell: 1.85, systemVoltage: 108, requiredCapacityAh: 319, dischargeTimeMinutes: 480, peakCurrentA: 23.15 },
        candidatesEvaluated: 10,
        candidatesFiltered: 2,
        processingTimeMs: 12,
      },
    })).toEqual([
      { value: 1.85, unit: "V" },
      { value: 1.85, unit: "V" },
      { value: 108, unit: "V" },
      { value: 319, unit: "Ah" },
      { value: 480, unit: "min" },
      { value: 23.15, unit: "A" },
    ]);
  });
});

describe("EBATT-3361 override triples", () => {
  it("9 — reads both figures of a PendingOverride with the unit from `key`", () => {
    const quantities = quantitiesFromUnknown({
      overrides: [{ key: "autonomyMinutes", project: 480, proposed: 360 }],
    });
    expect(quantities).toContainEqual({ value: 480, unit: "min" });
    expect(quantities).toContainEqual({ value: 360, unit: "min" });
  });

  it("10 — reads both figures of a ProjectBasis.overridden entry", () => {
    const quantities = quantitiesFromUnknown({
      overridden: [{ key: "systemVoltage", project: 108, used: 110 }],
    });
    expect(quantities).toContainEqual({ value: 108, unit: "V" });
    expect(quantities).toContainEqual({ value: 110, unit: "V" });
  });

  it("11 — a dimensionless override key yields no quantity", () => {
    expect(quantitiesFromUnknown({ key: "agingFactor", project: 1.25, proposed: 1.1 })).toEqual([]);
  });

  it("12 — an object with `key` but no own `project` is walked as today", () => {
    expect(
      quantitiesFromUnknown({ key: "autonomyMinutes", proposed: 360, systemVoltage: 108 }),
    ).toEqual([{ value: 108, unit: "V" }]);
  });

  it("13 — the override triple sources the earlier figure; an unknown figure is still flagged", () => {
    const toolResults: ReplyCheckToolResult[] = [
      {
        toolName: "calculateIEEE485",
        input: {},
        output: {
          needsConfirmation: true,
          overrides: [{ key: "autonomyMinutes", project: 480, proposed: 360 }],
          message: "",
        },
      },
    ];
    const clean = checkReply({
      text: "Backup time was 8 h before the change and is 6 h now.",
      toolResults,
      userText: "",
    });
    expect(clean.violations).toEqual([]);

    const unsourced = checkReply({
      text: "Backup time was 9 h before the change.",
      toolResults,
      userText: "",
    });
    expect(unsourced.violations).toHaveLength(1);
    expect(unsourced.violations[0]?.kind).toBe("unsourced_number");
    expect(unsourced.violations[0]?.match).toBe("540 min");
  });
});

describe("T1 draft reply against the T1 tool results", () => {
  it("7 — restating 8 h, 15–30 °C, 23.15 A, 1.85 V/cell is fully sourced", () => {
    const result: ReplyCheckResult = checkReply({ text: T1_TEXT, toolResults: T1_TOOL_RESULTS });
    expect(result.violations).toEqual([]);
  });

  it("8 — without endOfDischargeVpc, exactly 1.85 V is unsourced (the map, not a loosened detector)", () => {
    const { endOfDischargeVpc: _omitted, ...paramsWithoutVpc } = T1_PARAMS;
    void _omitted;
    const result = checkReply({
      text: T1_TEXT,
      toolResults: [
        { toolName: "interpretProjectDocument", input: { uploadId: "ra957-t1" }, output: { status: "ready", params: paramsWithoutVpc } },
        T1_TOOL_RESULTS[1],
      ],
    });
    const unsourced = result.violations.filter((v) => v.kind === "unsourced_number");
    expect(unsourced).toHaveLength(1);
    expect(unsourced[0]?.match).toBe("1.85 V");
  });
});
