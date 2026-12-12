/**
 * EBATT-924 Sprint 1: the pure reply-check module. No mocks — the module is pure,
 * so every case runs the real normalisation and detection code.
 */
import { describe, expect, it } from "vitest";

import {
  REPLY_FALLBACK_SENTENCES,
  checkReply,
  recordQuantities,
  type ReplyCheckToolResult,
} from "@/lib/ai/reply-check";
import {
  canonicalQuantity,
  containsModelName,
  extractQuantities,
  quantitiesFromUnknown,
  sameQuantity,
  sentenceAt,
  splitSentences,
} from "@/lib/ai/reply-check/normalise";
import type { ProjectRecord } from "@/lib/ai/project-record";

const TARGET = "TS-LFP300AHA";

function tool(toolName: string, input: unknown, output: unknown): ReplyCheckToolResult {
  return { toolName, input, output };
}

function excludedOutput(modelNames?: string[]): Record<string, unknown> {
  return {
    excluded: {
      totalCount: 1,
      byCause: { discharge_data_absent: 1 },
      sample: [
        {
          manufacturer: "EverExceed",
          modelName: TARGET,
          cause: "discharge_data_absent",
          reason: "No published discharge rows at 2.8 V/cell.",
        },
      ],
      ...(modelNames ? { modelNames } : {}),
    },
  };
}

describe("checkReply excluded_recommended", () => {
  it("flags a recommending sentence that names a sample-excluded model", () => {
    const result = checkReply({
      text: `I recommend the ${TARGET}.`,
      toolResults: [tool("recommendBatteries", {}, excludedOutput())],
    });
    const hits = result.violations.filter((v) => v.kind === "excluded_recommended");
    expect(hits).toHaveLength(1);
    expect(hits[0].match).toBe(TARGET);
  });

  it("does not flag a named excluded model without a recommending verb", () => {
    const result = checkReply({
      text: `The ${TARGET} is one of the excluded units.`,
      toolResults: [tool("recommendBatteries", {}, excludedOutput())],
    });
    expect(result.violations).toEqual([]);
  });

  it("flags a negated recommendation (the check is crude by design)", () => {
    const result = checkReply({
      text: `Do not select the ${TARGET}.`,
      toolResults: [tool("recommendBatteries", {}, excludedOutput())],
    });
    expect(result.violations.map((v) => v.kind)).toEqual(["excluded_recommended"]);
  });

  it("reads the full modelNames list beyond the five-entry sample", () => {
    const names = ["M-1", "M-2", "M-3", "M-4", "M-5", "M-6", TARGET];
    const result = checkReply({
      text: `I recommend the ${TARGET}.`,
      toolResults: [tool("recommendBatteries", {}, excludedOutput(names))],
    });
    expect(result.excludedModelNames).toContain(TARGET);
    expect(result.excludedModelNames).toHaveLength(names.length);
    expect(result.violations[0]?.kind).toBe("excluded_recommended");
  });

  it("falls back to the sample when modelNames is absent", () => {
    const result = checkReply({
      text: `I recommend the ${TARGET}.`,
      toolResults: [tool("recommendBatteries", {}, excludedOutput())],
    });
    expect(result.excludedModelNames).toEqual([TARGET]);
    expect(result.violations[0]?.match).toBe(TARGET);
  });
});

describe("checkReply method_misnamed", () => {
  it("flags IEEE 485 on a turn whose tool output carries lithiumSizing", () => {
    const result = checkReply({
      text: "## IEEE 485 (LFP-1) Sizing Result",
      toolResults: [tool("calculateIEEE485", {}, { lithiumSizing: { methodVersion: "LFP-1" } })],
    });
    expect(result.lithiumTurn).toBe(true);
    expect(result.violations).toEqual([
      { kind: "method_misnamed", match: "IEEE 485", sentence: "## IEEE 485 (LFP-1) Sizing Result" },
    ]);
  });

  it("does not flag the same text when lithiumSizing is null", () => {
    const result = checkReply({
      text: "## IEEE 485 (LFP-1) Sizing Result",
      toolResults: [tool("calculateIEEE485", {}, { lithiumSizing: null })],
    });
    expect(result.lithiumTurn).toBe(false);
    expect(result.violations).toEqual([]);
  });

  it("matches IEEE485 and IEEE 485 but not IEC 485", () => {
    const lithium = [tool("calculateIEEE485", {}, { lithiumSizing: { methodVersion: "LFP-1" } })];
    expect(checkReply({ text: "IEEE485 sizing", toolResults: lithium }).violations).toHaveLength(1);
    expect(checkReply({ text: "IEEE 485 sizing", toolResults: lithium }).violations).toHaveLength(1);
    expect(checkReply({ text: "IEC 485 sizing", toolResults: lithium }).violations).toHaveLength(0);
  });
});

describe("normalisation", () => {
  it("splits sentences without breaking on a decimal point", () => {
    const sentences = splitSentences("No published rows at 2.8 V/cell. See the list.");
    expect(sentences.map((s) => s.text)).toEqual([
      "No published rows at 2.8 V/cell.",
      "See the list.",
    ]);
  });

  it("matches model names case-insensitively with token boundaries", () => {
    expect(containsModelName("the ts-lfp300aha fits", TARGET)).toBe(true);
    expect(containsModelName(`${TARGET}X`, TARGET)).toBe(false);
  });

  it("canonicalises kW to W and h to min", () => {
    expect(canonicalQuantity(2, "kW")).toEqual({ value: 2000, unit: "W" });
    expect(canonicalQuantity(4, "h")).toEqual({ value: 240, unit: "min" });
    expect(canonicalQuantity(12, "kWh")).toBeNull();
  });

  it("extracts quantities in order and drops kWh", () => {
    const quantities = extractQuantities("The load is 2 kW for 4 h at 2.8 V/cell.");
    expect(quantities.map((q) => ({ value: q.value, unit: q.unit }))).toEqual([
      { value: 2000, unit: "W" },
      { value: 240, unit: "min" },
      { value: 2.8, unit: "V" },
    ]);
    expect(quantities[0].index).toBeLessThan(quantities[1].index);
    expect(quantities[1].index).toBeLessThan(quantities[2].index);
  });

  it("infers quantities from keys and skips dimensionless or energy keys", () => {
    const quantities = quantitiesFromUnknown({
      totalLoadWatts: 2000,
      dischargeTimeMinutes: 240,
      temperatureFactor: 1.2,
      energyCapacityKwh: 12,
      designMargin: 1.15,
    });
    expect(quantities).toHaveLength(2);
    expect(quantities).toContainEqual({ value: 2000, unit: "W" });
    expect(quantities).toContainEqual({ value: 240, unit: "min" });
  });
});

describe("recordQuantities", () => {
  const record: ProjectRecord = {
    projectId: "project-1",
    values: {
      systemVoltageV: 48,
      backupTimeMinutes: 240,
      temperatureRangeC: { min: -10, max: 40 },
      loadProfile: { presetId: null, steps: [{ durationMinutes: 120, loadKw: 2, label: "x" }] },
    },
    sources: {},
    ieee485: {
      requiredCellCapacityAh: 227,
      cellsInSeries: null,
      designMargin: null,
      agingFactor: null,
      temperatureFactor: null,
    },
    h2Vent: null,
    selectedBattery: null,
    room: null,
    altitudeM: null,
  };

  it("reads the record's explicit quantities and required capacity", () => {
    const result = recordQuantities(record);
    expect(result.requiredCapacityAh).toBe(227);
    for (const expected of [
      { value: 48, unit: "V" },
      { value: 240, unit: "min" },
      { value: -10, unit: "°C" },
      { value: 40, unit: "°C" },
      { value: 120, unit: "min" },
      { value: 2000, unit: "W" },
      { value: 227, unit: "Ah" },
    ]) {
      expect(result.quantities).toContainEqual(expected);
    }
    expect(result.quantities).not.toContainEqual({ value: 1, unit: "Ah" });
  });
});

describe("sameQuantity", () => {
  it("honours the relative tolerance and unit equality", () => {
    expect(sameQuantity({ value: 226, unit: "Ah" }, { value: 227, unit: "Ah" })).toBe(true);
    expect(sameQuantity({ value: 100, unit: "Ah" }, { value: 101, unit: "Ah" })).toBe(false);
    expect(sameQuantity({ value: 227, unit: "Ah" }, { value: 227, unit: "V" })).toBe(false);
  });
});

describe("sentenceAt", () => {
  it("returns the containing sentence and falls back to the whole text", () => {
    const text = "First sentence. Second sentence.";
    expect(sentenceAt(text, text.indexOf("Second"))).toBe("Second sentence.");
    expect(sentenceAt("one plain line", 1)).toBe("one plain line");
  });
});

describe("checkReply robustness", () => {
  it("returns an empty result for a malformed tool output and clean text", () => {
    const result = checkReply({
      text: "All good.",
      toolResults: [tool("calculateIEEE485", {}, { error: "Calculation failed" })],
    });
    expect(result.violations).toEqual([]);
    expect(result.excludedModelNames).toEqual([]);
    expect(result.lithiumTurn).toBe(false);
    expect(result.requiredCapacityAh).toBeNull();
  });

  it("keeps the four fallbacks and a method fallback free of IEEE 485", () => {
    expect(Object.keys(REPLY_FALLBACK_SENTENCES).sort()).toEqual([
      "below_requirement",
      "excluded_recommended",
      "method_misnamed",
      "unsourced_number",
    ]);
    expect(REPLY_FALLBACK_SENTENCES.method_misnamed).not.toMatch(/IEEE\s*485/i);
  });
});
