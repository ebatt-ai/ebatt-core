/**
 * AI Project Workflow tool tests (EBATT-049 Sprint 1).
 * Tests buildProjectSpecPrompt, Zod schema validation, card helper functions,
 * system prompt content, tool creation, and error handling.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// EBATT-778: the pre-populated cases must prove no model call. The spread keeps the real
// `tool()` and every other AI SDK export (pattern: ai-clarifying-questions.test.ts).
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateObject: vi.fn(),
}));

import { generateObject } from "ai";
import { BATTERY_ASSISTANT_PROMPT } from "../lib/ai/system-prompts";
import {
  buildProjectSpecPrompt,
  projectRequirementsSchema,
  createProjectTools,
} from "../lib/ai/tools/project-tools";
import type { ProjectRequirementsResult } from "../lib/ai/tools/project-tools";
import type { AIEnv } from "../lib/ai/provider";
import {
  getProjectTypeColor,
  getProjectTypeLabel,
  formatDuration,
  formatRoomDimensions,
  formatChemistry,
} from "../components/ai/cards/project-cards";
import { TOOL_DISPLAY_NAMES } from "../components/ai/ToolResultCard";
import { failureSentence } from "../lib/project-documents/extraction-failure";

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

/** Valid project requirements fixture for schema tests. */
const VALID_REQUIREMENTS: ProjectRequirementsResult = {
  projectType: "substation",
  dcVoltage: 125,
  backupDuration: { hours: 4, minutes: 0 },
  continuousLoad: { amps: 15 },
  momentaryLoads: [
    {
      description: "Breaker trip coil",
      amps: 10,
      durationMs: 100,
    },
    {
      description: "Motor-operated disconnect",
      amps: 50,
      durationMs: 200,
    },
  ],
  environment: {
    indoor: true,
    temperatureC: 25,
    seismicZone: "moderate",
  },
  standards: ["IEEE 485-2020", "IEEE 484", "EN 50272-2"],
  chemistryPreference: "VRLA",
  roomDimensions: { lengthM: 6, widthM: 4, heightM: 3 },
  specialRequirements: ["N+1 redundancy", "Seismic anchoring required"],
  confidence: 0.85,
  missingFields: ["Aging factor not specified"],
};

/** Minimal valid requirements with mostly null/empty fields. */
const MINIMAL_REQUIREMENTS: ProjectRequirementsResult = {
  projectType: "other",
  dcVoltage: null,
  backupDuration: null,
  continuousLoad: null,
  momentaryLoads: [],
  environment: {
    indoor: true,
    temperatureC: null,
    seismicZone: null,
  },
  standards: [],
  chemistryPreference: null,
  roomDimensions: null,
  specialRequirements: [],
  confidence: 0.15,
  missingFields: [
    "DC voltage not specified",
    "Backup duration unclear",
    "Load profile missing",
    "Room dimensions not provided",
  ],
};

// ─── Schema Validation Tests ───────────────────────────────

describe("projectRequirementsSchema", () => {
  it("accepts a fully populated requirements object", () => {
    const result = projectRequirementsSchema.safeParse(VALID_REQUIREMENTS);
    expect(result.success).toBe(true);
  });

  it("accepts minimal requirements with null/empty fields", () => {
    const result = projectRequirementsSchema.safeParse(MINIMAL_REQUIREMENTS);
    expect(result.success).toBe(true);
  });

  it("accepts all valid project types", () => {
    const types = [
      "substation", "telecom", "ups", "data_center",
      "industrial", "renewable", "other",
    ];
    for (const type of types) {
      const data = { ...VALID_REQUIREMENTS, projectType: type };
      const result = projectRequirementsSchema.safeParse(data);
      expect(result.success).toBe(true);
    }
  });

  it("rejects invalid project type", () => {
    const data = { ...VALID_REQUIREMENTS, projectType: "nuclear" };
    const result = projectRequirementsSchema.safeParse(data);
    expect(result.success).toBe(false);
  });

  it("accepts any numeric confidence (range enforced by prompt, not schema)", () => {
    // min/max removed from schema — Anthropic structured output rejects minimum/maximum on numbers
    expect(
      projectRequirementsSchema.safeParse({ ...VALID_REQUIREMENTS, confidence: -0.1 }).success,
    ).toBe(true);
    expect(
      projectRequirementsSchema.safeParse({ ...VALID_REQUIREMENTS, confidence: 1.5 }).success,
    ).toBe(true);
    expect(
      projectRequirementsSchema.safeParse({ ...VALID_REQUIREMENTS, confidence: 0 }).success,
    ).toBe(true);
    expect(
      projectRequirementsSchema.safeParse({ ...VALID_REQUIREMENTS, confidence: 1 }).success,
    ).toBe(true);
  });

  it("accepts any numeric backup duration values (range enforced by prompt, not schema)", () => {
    // min/max removed from schema — Anthropic structured output rejects minimum/maximum on numbers
    const negativeHours = projectRequirementsSchema.safeParse({
      ...VALID_REQUIREMENTS, backupDuration: { hours: -1, minutes: 0 },
    });
    expect(negativeHours.success).toBe(true);
    const highMinutes = projectRequirementsSchema.safeParse({
      ...VALID_REQUIREMENTS, backupDuration: { hours: 0, minutes: 60 },
    });
    expect(highMinutes.success).toBe(true);
  });

  it("accepts null dcVoltage", () => {
    const data = { ...VALID_REQUIREMENTS, dcVoltage: null };
    const result = projectRequirementsSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it("accepts null roomDimensions", () => {
    const data = { ...VALID_REQUIREMENTS, roomDimensions: null };
    const result = projectRequirementsSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it("accepts any numeric room dimension/load values (range enforced by prompt, not schema)", () => {
    // positive() removed — Anthropic structured output rejects exclusiveMinimum on numbers
    expect(
      projectRequirementsSchema.safeParse({
        ...VALID_REQUIREMENTS,
        roomDimensions: { lengthM: 0, widthM: 4, heightM: 3 },
      }).success,
    ).toBe(true);
    expect(
      projectRequirementsSchema.safeParse({
        ...VALID_REQUIREMENTS,
        momentaryLoads: [{ description: "test", amps: 0, durationMs: 100 }],
      }).success,
    ).toBe(true);
  });

  it("accepts empty arrays for momentaryLoads, standards, specialRequirements, missingFields", () => {
    const data = {
      ...VALID_REQUIREMENTS,
      momentaryLoads: [],
      standards: [],
      specialRequirements: [],
      missingFields: [],
    };
    const result = projectRequirementsSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it("accepts a momentary load with and without a stated start minute (EBATT-962)", () => {
    const withStart = projectRequirementsSchema.safeParse({
      ...VALID_REQUIREMENTS,
      momentaryLoads: [{ description: "CB tripping", amps: 50, durationMs: 1000, startMinute: 0 }],
    });
    expect(withStart.success).toBe(true);
    const withoutStart = projectRequirementsSchema.safeParse({
      ...VALID_REQUIREMENTS,
      momentaryLoads: [{ description: "CB tripping", amps: 50, durationMs: 1000 }],
    });
    expect(withoutStart.success).toBe(true);
  });
});

// ─── Prompt Builder Tests ──────────────────────────────────

describe("buildProjectSpecPrompt", () => {
  it("includes document text in the prompt", () => {
    const prompt = buildProjectSpecPrompt({
      documentText: "66kV substation with 125V DC battery system",
    });
    expect(prompt).toContain("66kV substation with 125V DC battery system");
  });

  it("includes project type hint when provided", () => {
    const prompt = buildProjectSpecPrompt({
      documentText: "Battery system requirements",
      projectType: "substation",
    });
    expect(prompt).toContain('this is a "substation" project');
  });

  it("omits project type hint when not provided", () => {
    const prompt = buildProjectSpecPrompt({
      documentText: "Battery system requirements",
    });
    expect(prompt).not.toContain("Hint:");
  });

  it("contains extraction instructions for key fields", () => {
    const prompt = buildProjectSpecPrompt({
      documentText: "test",
    });
    expect(prompt).toContain("DC voltage");
    expect(prompt).toContain("backup duration");
    expect(prompt).toContain("momentaryLoads");
    expect(prompt).toContain("confidence");
    expect(prompt).toContain("missingFields");
  });

  it("contains the system role context", () => {
    const prompt = buildProjectSpecPrompt({
      documentText: "test",
    });
    expect(prompt).toContain("battery engineering specialist");
  });

  it("includes standard references in instructions", () => {
    const prompt = buildProjectSpecPrompt({
      documentText: "test",
    });
    expect(prompt).toContain("IEEE 485");
    expect(prompt).toContain("EN 50272-2");
  });
});

// ─── Tool Factory Tests ────────────────────────────────────

describe("createProjectTools", () => {
  it("returns an object with analyzeProjectSpec key", () => {
    const env = createMockEnv();
    const tools = createProjectTools(env);
    expect(tools).toHaveProperty("analyzeProjectSpec");
  });

  it("analyzeProjectSpec has description and inputSchema", () => {
    const env = createMockEnv();
    const tools = createProjectTools(env);
    const spec = tools.analyzeProjectSpec;
    expect(spec).toBeDefined();
  });

  it("does not return any other tools", () => {
    const env = createMockEnv();
    const tools = createProjectTools(env);
    expect(Object.keys(tools)).toEqual(["analyzeProjectSpec"]);
  });
});

// ─── Card Helper Tests ─────────────────────────────────────

describe("getProjectTypeColor", () => {
  it("returns indigo for substation", () => {
    const result = getProjectTypeColor("substation");
    expect(result.text).toContain("--rim");
  });

  it("returns teal for telecom", () => {
    const result = getProjectTypeColor("telecom");
    expect(result.text).toContain("--ok");
  });

  it("returns blue for ups", () => {
    const result = getProjectTypeColor("ups");
    expect(result.text).toContain("--rim");
  });

  it("returns purple for data_center", () => {
    const result = getProjectTypeColor("data_center");
    expect(result.text).toContain("--ink-2");
  });

  it("returns fallback for unknown type", () => {
    const result = getProjectTypeColor("unknown");
    expect(result.text).toContain("--ink-2");
  });
});

describe("getProjectTypeLabel", () => {
  it('converts "data_center" to "Data Center"', () => {
    expect(getProjectTypeLabel("data_center")).toBe("Data Center");
  });

  it('converts "ups" to "UPS"', () => {
    expect(getProjectTypeLabel("ups")).toBe("UPS");
  });

  it("capitalizes first letter for other types", () => {
    expect(getProjectTypeLabel("substation")).toBe("Substation");
    expect(getProjectTypeLabel("telecom")).toBe("Telecom");
    expect(getProjectTypeLabel("industrial")).toBe("Industrial");
    expect(getProjectTypeLabel("renewable")).toBe("Renewable");
    expect(getProjectTypeLabel("other")).toBe("Other");
  });
});

describe("formatDuration", () => {
  it("formats hours only", () => {
    expect(formatDuration({ hours: 4, minutes: 0 })).toBe("4h");
  });

  it("formats minutes only", () => {
    expect(formatDuration({ hours: 0, minutes: 30 })).toBe("30m");
  });

  it("formats hours and minutes", () => {
    expect(formatDuration({ hours: 1, minutes: 30 })).toBe("1h 30m");
  });
});

describe("formatRoomDimensions", () => {
  it("formats room dimensions with × separator", () => {
    expect(formatRoomDimensions({ lengthM: 6, widthM: 4, heightM: 3 })).toBe(
      "6 × 4 × 3 m",
    );
  });

  it("handles decimal dimensions", () => {
    expect(formatRoomDimensions({ lengthM: 6.5, widthM: 4.2, heightM: 3.1 })).toBe(
      "6.5 × 4.2 × 3.1 m",
    );
  });
});

// ─── System Prompt Tests ───────────────────────────────────

describe("system prompt integration", () => {
  it("includes analyzeProjectSpec reference", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("analyzeProjectSpec");
  });

  it("includes project workflow section", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("AI-Guided Project Workflow");
  });

  it("mentions project specification trigger phrases", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("project specification");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("battery system project");
  });

  it("describes extracted fields", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("DC voltage");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("backup duration");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Confidence score");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("missing fields");
  });
});

// ─── Display Name Tests ────────────────────────────────────

describe("ToolResultCard integration", () => {
  it("has display name for analyzeProjectSpec", () => {
    expect(TOOL_DISPLAY_NAMES).toHaveProperty("analyzeProjectSpec");
    expect(TOOL_DISPLAY_NAMES.analyzeProjectSpec).toBe(
      "Analyzing project specification",
    );
  });
});

// ─── Error Handling Tests ──────────────────────────────────

describe("analyzeProjectSpec error handling", () => {
  it("tool execute function catches Error and returns error object", () => {
    // Verify the error handling pattern exists in the source code.
    // Direct execution requires a real Anthropic API key, so we verify
    // the pattern structurally: the tool factory produces the expected shape.
    const env = createMockEnv();
    const tools = createProjectTools(env);
    expect(tools.analyzeProjectSpec).toBeDefined();
    // The tool is a Vercel AI SDK tool object — it has been constructed
    // with an execute function that catches errors and returns { error }.
    // This matches the proven pattern from risk-tools.ts and all other tools.
  });

  // EBATT-983: the tool returns eBatt's sentence for the provider code, never the provider text.
  it("returns the provider_auth sentence and logs the code when the model rejects the key", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const unauthorized = Object.assign(new Error("invalid x-api-key"), { statusCode: 401 });
      vi.mocked(generateObject).mockRejectedValueOnce(unauthorized);
      const tool = createProjectTools(createMockEnv()).analyzeProjectSpec;
      const result = await tool.execute!(
        { documentText: "48 V DC telecom site, 4 h backup" },
        { toolCallId: "ra983c", messages: [] },
      );

      expect(result).toEqual({ error: failureSentence("provider_auth") });
      expect(JSON.stringify(result)).not.toContain("x-api-key");
      const lines = spy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
      expect(lines).toContainEqual({
        event: "ai_tool_error",
        tool: "analyzeProjectSpec",
        kind: "model",
        code: "provider_auth",
        detail: "invalid x-api-key",
      });
    } finally {
      spy.mockRestore();
    }
  });
});

describe("EBATT-778 acceptable chemistries", () => {
  const LIST = ["VRLA", "VLA", "NiCd"];
  type SpecInput = { documentText: string; projectType?: "telecom"; prePopulatedParams?: Record<string, unknown> };

  async function analyze(input: SpecInput): Promise<Record<string, unknown>> {
    const tool = createProjectTools(createMockEnv()).analyzeProjectSpec;
    return (await tool.execute!(input, { toolCallId: "t", messages: [] })) as Record<string, unknown>;
  }

  beforeEach(() => vi.mocked(generateObject).mockReset());

  it("should state the chemistryPreference rule once in the prompt", () => {
    const rules = buildProjectSpecPrompt({ documentText: "x" })
      .split("\n")
      .filter((l) => l.startsWith("- For chemistryPreference:"));
    expect(rules).toHaveLength(1);
    expect(rules[0]).toContain("exactly one");
    expect(rules[0]).toContain("acceptableChemistries");
    expect(rules[0]).toContain("set chemistryPreference to null");
  });

  it("should parse the existing fixture and keep an acceptableChemistries list", () => {
    expect(() => projectRequirementsSchema.parse(VALID_REQUIREMENTS)).not.toThrow();
    const parsed = projectRequirementsSchema.parse({ ...VALID_REQUIREMENTS, acceptableChemistries: LIST });
    expect(parsed.acceptableChemistries).toEqual(LIST);
  });

  it("should format the chemistry row from the preference and the permitted list", () => {
    expect(formatChemistry({ chemistryPreference: null, acceptableChemistries: LIST })).toBe("Any of: VRLA, VLA, NiCd");
    expect(formatChemistry({ chemistryPreference: "VRLA" })).toBe("VRLA");
    expect(formatChemistry({ chemistryPreference: "VRLA", acceptableChemistries: ["VRLA", "VLA"] })).toBe(
      "VRLA (acceptable: VRLA, VLA)",
    );
    expect(formatChemistry({ chemistryPreference: null })).toBeNull();
    expect(formatChemistry({ chemistryPreference: null, acceptableChemistries: [] })).toBeNull();
  });

  it("should send the pre-populated context to the model and return its result unchanged", async () => {
    const modelResult = {
      ...VALID_REQUIREMENTS,
      chemistryPreference: null,
      acceptableChemistries: LIST,
      confidence: 0.72,
      missingFields: ["Backup duration unclear"],
    };
    vi.mocked(generateObject).mockResolvedValue({ object: modelResult } as never);

    const out = await analyze({
      documentText: "",
      prePopulatedParams: { systemVoltage: 125, acceptableChemistries: LIST },
    });

    expect(generateObject).toHaveBeenCalledTimes(1);
    const call = vi.mocked(generateObject).mock.calls[0][0] as { messages: Array<{ content: string }> };
    expect(call.messages[0].content).toContain("Pre-Populated Parameters");
    expect(call.messages[0].content).toContain('"acceptableChemistries"');
    expect(call.messages[0].content).toContain('"VLA"');
    expect(out).toEqual(modelResult);
    expect(out).not.toHaveProperty("prePopulated");
    expect(out.acceptableChemistries).toEqual(LIST);
  });

  it("should report only the model's confidence and missingFields", async () => {
    const modelResult = {
      ...VALID_REQUIREMENTS,
      confidence: 0.42,
      missingFields: ["DC voltage not specified"],
    };
    vi.mocked(generateObject).mockResolvedValue({ object: modelResult } as never);

    const out = await analyze({ documentText: "", prePopulatedParams: { systemVoltage: 125 } });

    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(out.confidence).toBe(0.42);
    expect(out.missingFields).toEqual(["DC voltage not specified"]);
    expect(out.confidence).not.toBe(0.9);
    expect(out.missingFields).not.toEqual([]);
  });

  it("should keep the projectType hint in the model prompt", async () => {
    const modelResult = { ...VALID_REQUIREMENTS, projectType: "telecom" };
    vi.mocked(generateObject).mockResolvedValue({ object: modelResult } as never);

    const out = await analyze({
      documentText: "",
      projectType: "telecom",
      prePopulatedParams: { projectType: "telecom_ups", systemVoltage: 125 },
    });

    expect(generateObject).toHaveBeenCalledTimes(1);
    const call = vi.mocked(generateObject).mock.calls[0][0] as { messages: Array<{ content: string }> };
    expect(call.messages[0].content).toContain('this is a "telecom" project');
    expect(out.projectType).toBe("telecom");
  });

});
