/**
 * EBATT-766 (#725): typed sizing premises for RFQs from the two sizing source types.
 */
import { describe, it, expect } from "vitest";
import {
  checkSizingPremises,
  checkSizingPremisesJson,
  isSizingSourceType,
  SIZING_SOURCE_TYPES,
  type PremiseCheck,
} from "@/lib/quotes/sizing-premises";
import { QUOTE_SOURCE_TYPES, sourceDataSchema } from "@/lib/quotes/schemas";
import type { LoadStep } from "@/lib/calculations/shared/types";

const IEEE485_PREMISE_KEYS = [
  "loadProfile",
  "durationMinutes",
  "endVoltagePerCell",
  "temperatureC",
] as const;

function ieee485Payload(): Record<string, unknown> {
  return {
    calculationType: "ieee485",
    systemVoltage: 125,
    chemistry: "VRLA",
    temperatureFactor: 1.0,
    agingFactor: 1.25,
    designMarginFactor: 1.1,
    loadProfile: [{ id: 1, type: "dc", power: 2, startTime: 0, endTime: 60, duration: 60 }],
    durationMinutes: 60,
    endVoltagePerCell: 1.85,
    temperatureC: 25,
  };
}

function dcscPayload(): Record<string, unknown> {
  return {
    calculationType: "dcsc_configurator",
    loadProfile: [{ isContinuous: true, powerWatts: 1200, durationMinutes: 240 }],
    durationMinutes: 240,
    temperatureC: 20,
    depthOfDischargePercent: 85,
  };
}

function without(data: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...data };
  delete copy[key];
  return copy;
}

function failedFields(check: PremiseCheck): string[] {
  return check.ok ? [] : check.fields;
}

describe("checkSizingPremises — ieee485_calculator", () => {
  it("should pass a complete ieee485 payload", () => {
    expect(checkSizingPremises("ieee485_calculator", ieee485Payload())).toEqual({ ok: true });
  });

  it.each(IEEE485_PREMISE_KEYS)("should fail naming exactly %s when it is removed", (key) => {
    const check = checkSizingPremises("ieee485_calculator", without(ieee485Payload(), key));
    expect(check.ok).toBe(false);
    expect(failedFields(check)).toEqual([key]);
  });

  it("should fail on loadProfile when it is empty", () => {
    const check = checkSizingPremises("ieee485_calculator", {
      ...ieee485Payload(),
      loadProfile: [],
    });
    expect(failedFields(check)).toEqual(["loadProfile"]);
  });

  it("should report the step path when a step's power is a string", () => {
    const check = checkSizingPremises("ieee485_calculator", {
      ...ieee485Payload(),
      loadProfile: [{ id: 1, type: "dc", power: "2", startTime: 0, endTime: 60, duration: 60 }],
    });
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.issues.map((i) => i.path)).toContain("loadProfile.0.power");
      expect(check.fields).toEqual(["loadProfile"]);
    }
  });

  it("should fail on calculationType when an ieee485_calculator RFQ carries manual data", () => {
    const check = checkSizingPremises("ieee485_calculator", {
      ...ieee485Payload(),
      calculationType: "manual",
    });
    expect(failedFields(check)).toEqual(["calculationType"]);
  });
});

describe("checkSizingPremises — dcsc_configurator", () => {
  it("should pass a complete DCSC payload", () => {
    expect(checkSizingPremises("dcsc_configurator", dcscPayload())).toEqual({ ok: true });
  });

  it("should fail naming depthOfDischargePercent when it is removed", () => {
    const check = checkSizingPremises(
      "dcsc_configurator",
      without(dcscPayload(), "depthOfDischargePercent"),
    );
    expect(failedFields(check)).toEqual(["depthOfDischargePercent"]);
  });

  it("should fail on loadProfile when a load row lacks isContinuous", () => {
    const check = checkSizingPremises("dcsc_configurator", {
      ...dcscPayload(),
      loadProfile: [{ powerWatts: 1200, durationMinutes: 240 }],
    });
    expect(failedFields(check)).toEqual(["loadProfile"]);
  });
});

describe("checkSizingPremisesJson", () => {
  it.each(SIZING_SOURCE_TYPES)("should report sourceDataJson for %s with absent or unparseable text", (sourceType) => {
    for (const json of [null, "", "{not json"]) {
      const check = checkSizingPremisesJson(sourceType, json);
      expect(check.ok).toBe(false);
      expect(failedFields(check)).toEqual(["sourceDataJson"]);
    }
  });

  it.each(["manual", "h2_venting_calculator", "hybrid_calculator", "ai_design", "equipment_rack"])(
    "should pass a %s RFQ with no source data",
    (sourceType) => {
      expect(isSizingSourceType(sourceType)).toBe(false);
      expect(checkSizingPremisesJson(sourceType, null)).toEqual({ ok: true });
    },
  );

  it("should check parsed JSON text against the source type's premises", () => {
    expect(checkSizingPremisesJson("ieee485_calculator", JSON.stringify(ieee485Payload()))).toEqual({
      ok: true,
    });
  });

  it("should list only source types that QUOTE_SOURCE_TYPES knows", () => {
    for (const sourceType of SIZING_SOURCE_TYPES) {
      expect(QUOTE_SOURCE_TYPES).toContain(sourceType);
    }
  });
});

describe("sourceDataSchema ieee485 branch", () => {
  it("should reject an ieee485 value without endVoltagePerCell", () => {
    const result = sourceDataSchema.safeParse(without(ieee485Payload(), "endVoltagePerCell"));
    expect(result.success).toBe(false);
  });

  it("should accept a full ten-field calculator LoadStep as a loadProfile element", () => {
    const step: LoadStep = {
      id: 3,
      type: "ac",
      power: 4.5,
      current: 37.5,
      startTime: 0,
      endTime: 120,
      duration: 120,
      powerFactor: 0.9,
      inverterEfficiency: 0.92,
      description: "UPS inverter",
    };
    const result = sourceDataSchema.safeParse({ ...ieee485Payload(), loadProfile: [step] });
    expect(result.success).toBe(true);
    if (result.success && result.data.calculationType === "ieee485") {
      expect(result.data.loadProfile[0]).toEqual(step);
    }
  });
});
