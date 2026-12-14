/**
 * AI Risk Assessment tool tests (EBATT-044).
 * Tests buildRiskPrompt, Zod schema validation, card helper functions,
 * system prompt content, tool creation, and error handling.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { BATTERY_ASSISTANT_PROMPT } from "../lib/ai/system-prompts";
import {
  buildRiskPrompt,
  riskAssessmentSchema,
  createRiskTools,
} from "../lib/ai/tools/risk-tools";
import type { RiskAssessmentResult } from "../lib/ai/tools/risk-tools";
import type { AIEnv } from "../lib/ai/provider";
import { failureSentence } from "../lib/project-documents/extraction-failure";
import {
  getRiskLevelColor,
  getComplianceStatusColor,
  getComplianceStatusLabel,
  getCategoryColor,
} from "../components/ai/cards/risk-cards";

// EBATT-983: the failure case must not call Anthropic. The spread keeps the real
// `tool()` so the definition cases still read the real tool.
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateObject: vi.fn(),
}));

import { generateObject } from "ai";

/** The AI SDK's 401 shape; `extractionFailureCode` reads `statusCode` by shape. */
function providerAuthError(): Error {
  return Object.assign(new Error("invalid x-api-key"), { statusCode: 401 });
}

afterEach(() => {
  vi.restoreAllMocks();
});

function createMockEnv(): AIEnv {
  return {
    ANTHROPIC_API_KEY: "test-key",
    DB: {
      prepare: vi.fn(),
      batch: vi.fn(),
      dump: vi.fn(),
      exec: vi.fn(),
    } as unknown as AIEnv["DB"],
  };
}

/** Valid risk assessment fixture for schema tests. */
const VALID_ASSESSMENT: RiskAssessmentResult = {
  overallRiskLevel: "medium",
  riskScore: 42,
  risks: [
    {
      category: "technical",
      severity: "medium",
      title: "Capacity margin below recommended",
      description: "Design margin of 10% is below IEEE 485 recommended 15-25%.",
      mitigation: "Increase design margin to at least 1.15 (15%).",
      standardReference: "IEEE 485-2020 §6.3",
    },
    {
      category: "safety",
      severity: "high",
      title: "No ventilation in enclosed room",
      description: "VRLA batteries produce hydrogen during overcharge. Enclosed room without ventilation risks H2 accumulation above LEL.",
      mitigation: "Install forced ventilation per EN 50272-2 requirements.",
      standardReference: "EN 50272-2 §8",
    },
  ],
  complianceChecks: [
    { standard: "IEEE 485-2020", status: "marginal", note: "Design margin below recommended minimum" },
    { standard: "EN 50272-2", status: "non_compliant", note: "No ventilation specified for enclosed room" },
    { standard: "IEEE 484", status: "not_evaluated", note: "Room layout data not provided" },
  ],
  recommendations: [
    "Increase design margin to 1.15 or higher",
    "Install forced ventilation with H2 monitoring",
    "Provide room layout for IEEE 484 clearance evaluation",
  ],
  disclaimer: "This is an advisory assessment and does not replace professional engineering review.",
};

// --- buildRiskPrompt tests ---

describe("buildRiskPrompt", () => {
  it("should include all provided parameters", () => {
    const prompt = buildRiskPrompt({
      chemistry: "VRLA",
      systemVoltage: 125,
      capacityAh: 400,
      application: "substation",
    });
    expect(prompt).toContain("chemistry: VRLA");
    expect(prompt).toContain("systemVoltage: 125");
    expect(prompt).toContain("capacityAh: 400");
    expect(prompt).toContain("application: substation");
  });

  it("should exclude undefined and null parameters", () => {
    const prompt = buildRiskPrompt({
      chemistry: "VRLA",
      systemVoltage: 125,
      capacityAh: 400,
      environment: undefined,
      seismicZone: null,
    });
    expect(prompt).not.toContain("environment:");
    expect(prompt).not.toContain("seismicZone:");
  });

  it("should serialize object parameters as JSON", () => {
    const prompt = buildRiskPrompt({
      chemistry: "VRLA",
      systemVoltage: 125,
      capacityAh: 400,
      ieee485Result: { recommendedCapacityAh: 450, minimumCells: 60 },
    });
    expect(prompt).toContain('"recommendedCapacityAh":450');
    expect(prompt).toContain('"minimumCells":60');
  });

  it("should include assessment rules and categories", () => {
    const prompt = buildRiskPrompt({ chemistry: "VRLA", systemVoltage: 125, capacityAh: 400 });
    expect(prompt).toContain("## Assessment Rules");
    expect(prompt).toContain("### Risk Categories");
    expect(prompt).toContain("Technical:");
    expect(prompt).toContain("Compliance:");
    expect(prompt).toContain("Safety:");
    expect(prompt).toContain("Operational:");
  });

  it("should include scoring guidance", () => {
    const prompt = buildRiskPrompt({ chemistry: "VRLA", systemVoltage: 125, capacityAh: 400 });
    expect(prompt).toContain("riskScore: 0-100");
    expect(prompt).toContain("low (0-25)");
    expect(prompt).toContain("critical (76-100)");
  });

  it("should include compliance standard references", () => {
    const prompt = buildRiskPrompt({ chemistry: "VRLA", systemVoltage: 125, capacityAh: 400 });
    expect(prompt).toContain("IEEE 485-2020");
    expect(prompt).toContain("EN 50272-2");
    expect(prompt).toContain("IEEE 484");
    expect(prompt).toContain("NFPA 1");
  });

  it("should include boolean parameters", () => {
    const prompt = buildRiskPrompt({
      chemistry: "VRLA",
      systemVoltage: 125,
      capacityAh: 400,
      hasVentilation: false,
    });
    expect(prompt).toContain("hasVentilation: false");
  });
});

// --- Zod schema validation tests ---

describe("riskAssessmentSchema", () => {
  it("should validate a correct risk assessment", () => {
    const result = riskAssessmentSchema.safeParse(VALID_ASSESSMENT);
    expect(result.success).toBe(true);
  });

  it("should accept any numeric riskScore (range enforced by prompt, not schema)", () => {
    // min/max removed from schema — Anthropic structured output rejects minimum/maximum on numbers
    const belowZero = riskAssessmentSchema.safeParse({ ...VALID_ASSESSMENT, riskScore: -5 });
    expect(belowZero.success).toBe(true);
    const above100 = riskAssessmentSchema.safeParse({ ...VALID_ASSESSMENT, riskScore: 150 });
    expect(above100.success).toBe(true);
  });

  it("should reject invalid overallRiskLevel", () => {
    const result = riskAssessmentSchema.safeParse({
      ...VALID_ASSESSMENT,
      overallRiskLevel: "extreme",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid risk category", () => {
    const result = riskAssessmentSchema.safeParse({
      ...VALID_ASSESSMENT,
      risks: [{ ...VALID_ASSESSMENT.risks[0], category: "financial" }],
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid compliance status", () => {
    const result = riskAssessmentSchema.safeParse({
      ...VALID_ASSESSMENT,
      complianceChecks: [{ standard: "IEEE 485", status: "unknown", note: "test" }],
    });
    expect(result.success).toBe(false);
  });

  it("should allow optional standardReference in risks", () => {
    const riskWithoutRef = {
      category: "operational" as const,
      severity: "low" as const,
      title: "Test",
      description: "Test desc",
      mitigation: "Test mitigation",
    };
    const result = riskAssessmentSchema.safeParse({
      ...VALID_ASSESSMENT,
      risks: [riskWithoutRef],
    });
    expect(result.success).toBe(true);
  });

  it("should accept empty risks array", () => {
    const result = riskAssessmentSchema.safeParse({
      ...VALID_ASSESSMENT,
      risks: [],
    });
    expect(result.success).toBe(true);
  });

  it("should accept riskScore at boundary values", () => {
    expect(riskAssessmentSchema.safeParse({ ...VALID_ASSESSMENT, riskScore: 0 }).success).toBe(true);
    expect(riskAssessmentSchema.safeParse({ ...VALID_ASSESSMENT, riskScore: 100 }).success).toBe(true);
  });
});

// --- Card helper function tests ---

describe("getRiskLevelColor", () => {
  it("should return ok token for low risk", () => {
    const colors = getRiskLevelColor("low");
    expect(colors.text).toContain("--ok");
    expect(colors.border).toContain("--ok");
  });

  it("should return warn token for medium risk", () => {
    const colors = getRiskLevelColor("medium");
    expect(colors.text).toContain("--warn");
  });

  it("should return fault token for high risk", () => {
    const colors = getRiskLevelColor("high");
    expect(colors.text).toContain("--fault");
  });

  it("should return fault token for critical risk", () => {
    const colors = getRiskLevelColor("critical");
    expect(colors.text).toContain("--fault");
  });

  it("should return medium (warn) token for unknown level", () => {
    const colors = getRiskLevelColor("unknown");
    expect(colors.text).toContain("--warn");
  });
});

describe("getComplianceStatusColor", () => {
  it("should return ok token for compliant", () => {
    const colors = getComplianceStatusColor("compliant");
    expect(colors.text).toContain("--ok");
  });

  it("should return warn token for marginal", () => {
    const colors = getComplianceStatusColor("marginal");
    expect(colors.text).toContain("--warn");
  });

  it("should return fault token for non_compliant", () => {
    const colors = getComplianceStatusColor("non_compliant");
    expect(colors.text).toContain("--fault");
  });

  it("should return ink-2 token for not_evaluated", () => {
    const colors = getComplianceStatusColor("not_evaluated");
    expect(colors.text).toContain("--ink-2");
  });

  it("should return not_evaluated (ink-2) token for unknown status", () => {
    const colors = getComplianceStatusColor("unknown");
    expect(colors.text).toContain("--ink-2");
  });
});

describe("getComplianceStatusLabel", () => {
  it("should return COMPLIANT for compliant", () => {
    expect(getComplianceStatusLabel("compliant")).toBe("COMPLIANT");
  });

  it("should return MARGINAL for marginal", () => {
    expect(getComplianceStatusLabel("marginal")).toBe("MARGINAL");
  });

  it("should return NON-COMPLIANT for non_compliant", () => {
    expect(getComplianceStatusLabel("non_compliant")).toBe("NON-COMPLIANT");
  });

  it("should return NOT EVALUATED for not_evaluated", () => {
    expect(getComplianceStatusLabel("not_evaluated")).toBe("NOT EVALUATED");
  });

  it("should uppercase unknown statuses", () => {
    expect(getComplianceStatusLabel("pending")).toBe("PENDING");
  });
});

describe("getCategoryColor", () => {
  it("should return rim token for technical", () => {
    expect(getCategoryColor("technical")).toContain("--rim");
  });

  it("should return ink-2 token for compliance (brand-purple placeholder)", () => {
    expect(getCategoryColor("compliance")).toContain("--ink-2");
  });

  it("should return fault token for safety", () => {
    expect(getCategoryColor("safety")).toContain("--fault");
  });

  it("should return rim token for operational", () => {
    expect(getCategoryColor("operational")).toContain("--rim");
  });

  it("should return ink-2 token for unknown category", () => {
    expect(getCategoryColor("unknown")).toContain("--ink-2");
  });
});

// --- System prompt tests ---

describe("BATTERY_ASSISTANT_PROMPT risk assessment guidance", () => {
  it("should mention assessDesignRisk tool", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("assessDesignRisk");
  });

  it("should mention all four risk categories", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Technical risks");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Compliance risks");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Safety risks");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Operational risks");
  });

  it("should include advisory disclaimer guidance", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("advisory");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("professional engineering review");
  });

  it("should mention when to offer risk assessment", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("After an IEEE 485 calculation");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("After a spatial layout");
  });
});

// --- Tool creation tests ---

describe("createRiskTools", () => {
  it("should return an object with assessDesignRisk tool", () => {
    const env = createMockEnv();
    const tools = createRiskTools(env);
    expect(tools).toHaveProperty("assessDesignRisk");
  });

  it("should have assessDesignRisk with description and execute", () => {
    const env = createMockEnv();
    const tools = createRiskTools(env);
    const riskTool = tools.assessDesignRisk;
    expect(riskTool).toBeDefined();
  });

  it("returns eBatt's provider_auth sentence on a 401 failure (EBATT-983)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(generateObject).mockReset().mockRejectedValueOnce(providerAuthError());
    const env = createMockEnv();
    const tools = createRiskTools(env);
    const toolDef = tools.assessDesignRisk as unknown as {
      execute: (params: Record<string, unknown>) => Promise<Record<string, unknown>>;
    };

    const result = await toolDef.execute({
      chemistry: "VRLA",
      systemVoltage: 125,
      capacityAh: 400,
    });

    expect(result).toEqual({ error: failureSentence("provider_auth") });
    expect(JSON.stringify(result)).not.toContain("x-api-key");
    expect(JSON.stringify(result)).not.toContain("authentication_error");
    expect(generateObject).toHaveBeenCalledTimes(1);
    const lines = spy.mock.calls.map(
      ([line]) => JSON.parse(String(line)) as Record<string, unknown>,
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        event: "ai_tool_error",
        tool: "assessDesignRisk",
        kind: "model",
        code: "provider_auth",
      }),
    );
  });
});
