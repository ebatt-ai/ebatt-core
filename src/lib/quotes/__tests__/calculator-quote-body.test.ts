/**
 * EBATT-783 Sprint 1, tests 1–9: the pure calculator-quote-body module.
 *
 * deriveQuoteSizingFields reads chemistry, systemVoltage and minCapacityAh from the source data a
 * calculator RFQ already carries, and leaves a key out whenever createQuoteRequestSchema would
 * refuse its value (one bad value 400s the whole POST). Amendment 2: an h2_venting source derives
 * chemistry only. Test 9 is the property the module exists for: every body passes the schema.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import {
  buildCalculatorQuoteBody,
  deriveQuoteSizingFields,
} from "@/lib/quotes/calculator-quote-body";
import {
  createQuoteRequestSchema,
  QUOTE_CHEMISTRIES,
  QUOTE_SOURCE_TYPES,
} from "@/lib/quotes/schemas";
import { serializeHybridSourceData } from "@/hooks/useRequestQuote";
import { DCSC_RFQ_SOURCE } from "../../../../scripts/lib/rfq-premises";

const IEEE_SOURCE = {
  calculationType: "ieee485",
  chemistry: "VRLA",
  systemVoltage: 125,
  requiredCapacityAh: 137,
};

const H2_SOURCE = { calculationType: "h2_venting", batteryType: "NiCad", batteryCapacity: 200, numCells: 24 };

const DCSC_SOURCE = { ...DCSC_RFQ_SOURCE, nominalBatteryVoltage: 125, optimumBatteryCapacityAh: 176 };

const HYBRID_JSON = serializeHybridSourceData({
  topologyId: 3,
  systemVoltage: 48,
  batteryCapacityKwh: 10,
  estimatedAnnualCycles: 300,
  averageDOD: 0.5,
  simulationId: "sim-783",
  simulationSummary: {},
});

const PROJECT_UUID = "8b6f6c1e-0000-4000-8000-000000000783";

/** The inputs case 8 says derive nothing. */
const NO_SIZING_INPUTS: readonly string[] = [
  "",
  "not json",
  "null",
  "[]",
  "{}",
  JSON.stringify({ calculationType: "manual" }),
  JSON.stringify({ calculationType: "ai_design" }),
  JSON.stringify({ chemistry: "VRLA", systemVoltage: 125, requiredCapacityAh: 137 }),
];

function derive(source: Record<string, unknown>): Record<string, unknown> {
  return deriveQuoteSizingFields(JSON.stringify(source)) as Record<string, unknown>;
}

describe("deriveQuoteSizingFields: ieee485 (tests 1–4)", () => {
  it("should derive chemistry, voltage and capacity from a 125 V VRLA 137 Ah sizing (test 1)", () => {
    expect(derive(IEEE_SOURCE)).toEqual({ chemistry: "VRLA", systemVoltage: 125, minCapacityAh: 137 });
  });

  it.each(["lead-carbon", "any", "", "constructor", "toString", 42])(
    "should leave chemistry out for %j and keep the other two keys (test 2)",
    (chemistry) => {
      const result = derive({ ...IEEE_SOURCE, chemistry });
      expect("chemistry" in result).toBe(false);
      expect(result.systemVoltage).toBe(125);
      expect(result.minCapacityAh).toBe(137);
    },
  );

  it.each([120.5, 0, -48, Number.NaN, "125", undefined])(
    "should leave systemVoltage out for %j (test 3)",
    (systemVoltage) => {
      const result = derive({ ...IEEE_SOURCE, systemVoltage });
      expect("systemVoltage" in result).toBe(false);
      expect(result.minCapacityAh).toBe(137);
    },
  );

  it.each([0, -1, "137", undefined])(
    "should leave minCapacityAh out for %j (test 3)",
    (requiredCapacityAh) => {
      const result = derive({ ...IEEE_SOURCE, requiredCapacityAh });
      expect("minCapacityAh" in result).toBe(false);
      expect(result.systemVoltage).toBe(125);
    },
  );

  it.each([
    ["vrla", "VRLA"],
    ["VLA", "VLA"],
    ["LiFePO4", "LiFePO4"],
    ["lithium", "LiFePO4"],
    ["NiCd", "NiCd"],
    ["nicad", "NiCd"],
    ["NiCad", "NiCd"],
  ])("should map battery code %s to %s, a QUOTE_CHEMISTRIES member other than any (test 4)", (code, expected) => {
    const chemistry = derive({ ...IEEE_SOURCE, chemistry: code }).chemistry;
    expect(chemistry).toBe(expected);
    expect(QUOTE_CHEMISTRIES).toContain(chemistry);
    expect(chemistry).not.toBe("any");
  });
});

describe("deriveQuoteSizingFields: other calculators (tests 5–8)", () => {
  it("should derive chemistry only from an h2_venting source (test 5, amendment 2)", () => {
    const result = derive(H2_SOURCE);
    expect(result).toEqual({ chemistry: "NiCd" });
    expect("minCapacityAh" in result).toBe(false);
    expect("systemVoltage" in result).toBe(false);
  });

  it("should derive the voltage only from a dcsc source, never the design-aid capacity (test 6)", () => {
    const result = derive(DCSC_SOURCE);
    expect(result).toEqual({ systemVoltage: 125 });
    expect("minCapacityAh" in result).toBe(false);
  });

  it("should derive the bus voltage only from a serialized hybrid source (test 7)", () => {
    expect(deriveQuoteSizingFields(HYBRID_JSON)).toEqual({ systemVoltage: 48 });
  });

  it.each(NO_SIZING_INPUTS)("should derive nothing from %j (test 8)", (json) => {
    expect(deriveQuoteSizingFields(json)).toEqual({});
  });
});

describe("buildCalculatorQuoteBody (test 9)", () => {
  it("should pass the five input fields through unchanged and in order", () => {
    const body = buildCalculatorQuoteBody({
      sourceType: "ieee485_calculator",
      sourceDataJson: JSON.stringify(IEEE_SOURCE),
      title: "IEEE 485",
      projectId: PROJECT_UUID,
      standardSystemId: 7,
    });
    expect(Object.keys(body).slice(0, 5)).toEqual([
      "sourceType",
      "sourceDataJson",
      "title",
      "projectId",
      "standardSystemId",
    ]);
    expect(body.sourceDataJson).toBe(JSON.stringify(IEEE_SOURCE));
    expect(body.projectId).toBe(PROJECT_UUID);
    expect(body.standardSystemId).toBe(7);
  });

  const cases: ReadonlyArray<[string, (typeof QUOTE_SOURCE_TYPES)[number], string]> = [
    ["case 1 ieee485", "ieee485_calculator", JSON.stringify(IEEE_SOURCE)],
    ["case 2 lead-carbon", "ieee485_calculator", JSON.stringify({ ...IEEE_SOURCE, chemistry: "lead-carbon" })],
    ["case 3 voltage 120.5", "ieee485_calculator", JSON.stringify({ ...IEEE_SOURCE, systemVoltage: 120.5 })],
    ["case 3 capacity 0", "ieee485_calculator", JSON.stringify({ ...IEEE_SOURCE, requiredCapacityAh: 0 })],
    ["case 4 lithium", "ieee485_calculator", JSON.stringify({ ...IEEE_SOURCE, chemistry: "lithium" })],
    ["case 5 h2", "h2_venting_calculator", JSON.stringify(H2_SOURCE)],
    ["case 6 dcsc", "dcsc_configurator", JSON.stringify(DCSC_SOURCE)],
    ["case 7 hybrid", "hybrid_calculator", HYBRID_JSON],
    ...NO_SIZING_INPUTS.map(
      (json): [string, (typeof QUOTE_SOURCE_TYPES)[number], string] => [`case 8 ${json}`, "manual", json],
    ),
  ];

  it.each(cases)("should produce a body createQuoteRequestSchema accepts (%s)", (_label, sourceType, json) => {
    expect(QUOTE_SOURCE_TYPES).toContain(sourceType);
    const body = buildCalculatorQuoteBody({
      sourceType,
      sourceDataJson: json,
      title: "RFQ",
      projectId: PROJECT_UUID,
    });
    const parsed = createQuoteRequestSchema.safeParse(JSON.parse(JSON.stringify(body)));
    expect(parsed.success).toBe(true);
  });
});
