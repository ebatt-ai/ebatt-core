/**
 * AI Clarifying Questions tool tests (EBATT-049 Sprint 2).
 * Tests Zod schema validation, prompt builder, answer formatting,
 * tool creation, system prompt content, and error handling.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { BATTERY_ASSISTANT_PROMPT } from "../lib/ai/system-prompts";
import {
  clarifyingQuestionsSchema,
  clarifyingQuestionSchema,
  questionOptionSchema,
  buildClarifyingPrompt,
  formatAnswerMessage,
  createClarifyingTools,
} from "../lib/ai/tools/clarifying-tools";
import type {
  ClarifyingQuestionsResult,
  ClarifyingQuestion,
} from "../lib/ai/tools/clarifying-tools";
import type { AIEnv } from "../lib/ai/provider";
import { failureSentence } from "../lib/project-documents/extraction-failure";
import { TOOL_DISPLAY_NAMES } from "../components/ai/ToolResultCard";

// EBATT-700 (#1842): the failure case must not call Anthropic over HTTPS. The
// spread keeps the real `tool()` (and everything else) from the AI SDK, so the
// description/inputSchema cases still read the real definitions.
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateObject: vi.fn(),
}));

import { generateObject } from "ai";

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

/** EBATT-983: the AI SDK's 401 shape; `extractionFailureCode` reads `statusCode` by shape. */
function providerAuthError(): Error {
  return Object.assign(new Error("invalid x-api-key"), { statusCode: 401 });
}

afterEach(() => {
  vi.restoreAllMocks();
});

/** Valid clarifying questions fixture for schema tests. */
const VALID_QUESTIONS: ClarifyingQuestionsResult = {
  questions: [
    {
      id: "q_dcVoltage",
      text: "What is the DC system voltage?",
      type: "single_select",
      options: [
        { label: "48V", value: "48" },
        { label: "125V", value: "125" },
        { label: "250V", value: "250" },
        { label: "Custom", value: "custom", allowInput: true },
      ],
      required: true,
      field: "dcVoltage",
    },
    {
      id: "q_chemistryPreference",
      text: "What battery chemistry do you prefer?",
      type: "single_select",
      options: [
        { label: "VRLA (maintenance-free)", value: "VRLA" },
        { label: "VLA (flooded)", value: "VLA" },
        { label: "LiFePO4 (lithium)", value: "LiFePO4" },
        { label: "NiCd", value: "NiCd" },
        { label: "No preference", value: "none" },
      ],
      required: false,
      field: "chemistryPreference",
    },
  ],
};

const VALID_QUESTION_SINGLE: ClarifyingQuestion = VALID_QUESTIONS.questions[0];

// ────────────────────────────────────────────────────────────
// Zod Schema Tests
// ────────────────────────────────────────────────────────────

describe("questionOptionSchema", () => {
  it("accepts valid option with label and value", () => {
    const result = questionOptionSchema.safeParse({ label: "48V", value: "48" });
    expect(result.success).toBe(true);
  });

  it("accepts option with allowInput flag", () => {
    const result = questionOptionSchema.safeParse({
      label: "Custom",
      value: "custom",
      allowInput: true,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.allowInput).toBe(true);
    }
  });

  it("rejects option without label", () => {
    const result = questionOptionSchema.safeParse({ value: "48" });
    expect(result.success).toBe(false);
  });

  it("rejects option without value", () => {
    const result = questionOptionSchema.safeParse({ label: "48V" });
    expect(result.success).toBe(false);
  });
});

describe("clarifyingQuestionSchema", () => {
  it("accepts valid single_select question", () => {
    const result = clarifyingQuestionSchema.safeParse(VALID_QUESTION_SINGLE);
    expect(result.success).toBe(true);
  });

  it("accepts valid text_input question", () => {
    const result = clarifyingQuestionSchema.safeParse({
      id: "q_notes",
      text: "Any additional requirements?",
      type: "text_input",
      options: [],
      required: false,
      field: "specialRequirements",
    });
    expect(result.success).toBe(true);
  });

  it("rejects unknown question type", () => {
    const result = clarifyingQuestionSchema.safeParse({
      ...VALID_QUESTION_SINGLE,
      type: "multi_select",
    });
    expect(result.success).toBe(false);
  });

  it("rejects question without id", () => {
    const { id: _id, ...noId } = VALID_QUESTION_SINGLE;
    const result = clarifyingQuestionSchema.safeParse(noId);
    expect(result.success).toBe(false);
  });

  it("rejects question without field", () => {
    const { field: _field, ...noField } = VALID_QUESTION_SINGLE;
    const result = clarifyingQuestionSchema.safeParse(noField);
    expect(result.success).toBe(false);
  });

  it("rejects question without text", () => {
    const { text: _text, ...noText } = VALID_QUESTION_SINGLE;
    const result = clarifyingQuestionSchema.safeParse(noText);
    expect(result.success).toBe(false);
  });
});

describe("clarifyingQuestionsSchema", () => {
  it("accepts valid questions array", () => {
    const result = clarifyingQuestionsSchema.safeParse(VALID_QUESTIONS);
    expect(result.success).toBe(true);
  });

  it("accepts empty questions array", () => {
    const result = clarifyingQuestionsSchema.safeParse({ questions: [] });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.questions).toHaveLength(0);
    }
  });

  it("rejects missing questions field", () => {
    const result = clarifyingQuestionsSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it("rejects non-array questions", () => {
    const result = clarifyingQuestionsSchema.safeParse({ questions: "not an array" });
    expect(result.success).toBe(false);
  });
});

// ────────────────────────────────────────────────────────────
// Prompt Builder Tests
// ────────────────────────────────────────────────────────────

describe("buildClarifyingPrompt", () => {
  it("includes missing fields in output", () => {
    const prompt = buildClarifyingPrompt({
      requirements: { projectType: "substation" },
      missingFields: ["DC voltage not specified", "backup duration unclear"],
    });
    expect(prompt).toContain("DC voltage not specified");
    expect(prompt).toContain("backup duration unclear");
  });

  it("includes requirements JSON in output", () => {
    const reqs = { projectType: "substation", dcVoltage: null };
    const prompt = buildClarifyingPrompt({
      requirements: reqs,
      missingFields: ["DC voltage not specified"],
    });
    expect(prompt).toContain('"projectType": "substation"');
    expect(prompt).toContain('"dcVoltage": null');
  });

  it("includes project type hint when provided", () => {
    const prompt = buildClarifyingPrompt({
      requirements: {},
      missingFields: ["voltage"],
      projectType: "telecom",
    });
    expect(prompt).toContain('Project type: "telecom"');
  });

  it("excludes project type hint when not provided", () => {
    const prompt = buildClarifyingPrompt({
      requirements: {},
      missingFields: ["voltage"],
    });
    expect(prompt).not.toContain("Project type:");
  });

  it("handles empty missingFields array", () => {
    const prompt = buildClarifyingPrompt({
      requirements: { dcVoltage: 125 },
      missingFields: [],
    });
    expect(prompt).toContain("Missing Fields");
    expect(prompt).toContain("Current Extracted Requirements");
  });

  it("contains instruction keywords", () => {
    const prompt = buildClarifyingPrompt({
      requirements: {},
      missingFields: ["load profile"],
    });
    expect(prompt).toContain("clarifying questions");
    expect(prompt).toContain("missing");
    expect(prompt).toContain("3-5 predefined options");
    expect(prompt).toContain("at most 6 questions");
  });
});

// ────────────────────────────────────────────────────────────
// Answer Formatting Tests
// ────────────────────────────────────────────────────────────

describe("formatAnswerMessage", () => {
  it("formats single answer correctly", () => {
    const msg = formatAnswerMessage(
      { q_dcVoltage: "125" },
      VALID_QUESTIONS.questions as ClarifyingQuestion[],
    );
    expect(msg).toBe("Selected answers: What is the DC system voltage? = 125");
  });

  it("formats multiple answers correctly", () => {
    const msg = formatAnswerMessage(
      { q_dcVoltage: "125", q_chemistryPreference: "VRLA" },
      VALID_QUESTIONS.questions as ClarifyingQuestion[],
    );
    expect(msg).toContain("What is the DC system voltage? = 125");
    expect(msg).toContain("What battery chemistry do you prefer? = VRLA");
    expect(msg).toContain(", ");
  });

  it("skips unanswered questions", () => {
    const msg = formatAnswerMessage(
      { q_dcVoltage: "125" },
      VALID_QUESTIONS.questions as ClarifyingQuestion[],
    );
    expect(msg).not.toContain("chemistry");
  });

  it("handles empty answers", () => {
    const msg = formatAnswerMessage(
      {},
      VALID_QUESTIONS.questions as ClarifyingQuestion[],
    );
    expect(msg).toBe("Selected answers: ");
  });

  it("handles questions not in answers record", () => {
    const msg = formatAnswerMessage(
      { q_nonexistent: "value" },
      VALID_QUESTIONS.questions as ClarifyingQuestion[],
    );
    expect(msg).toBe("Selected answers: ");
  });

  it("preserves answer values exactly", () => {
    const msg = formatAnswerMessage(
      { q_dcVoltage: "Custom: 130V DC" },
      VALID_QUESTIONS.questions as ClarifyingQuestion[],
    );
    expect(msg).toContain("Custom: 130V DC");
  });
});

// ────────────────────────────────────────────────────────────
// Tool Creation Tests
// ────────────────────────────────────────────────────────────

describe("createClarifyingTools", () => {
  it("returns askClarifyingQuestions tool", () => {
    const env = createMockEnv();
    const tools = createClarifyingTools(env);
    expect(tools).toHaveProperty("askClarifyingQuestions");
  });

  it("tool has description", () => {
    const env = createMockEnv();
    const tools = createClarifyingTools(env);
    const toolDef = tools.askClarifyingQuestions as unknown as { description: string };
    expect(toolDef.description).toContain("clarifying questions");
    expect(toolDef.description).toContain("missing");
  });

  it("tool has inputSchema with required fields", () => {
    const env = createMockEnv();
    const tools = createClarifyingTools(env);
    const toolDef = tools.askClarifyingQuestions as unknown as {
      inputSchema: { shape: Record<string, unknown> };
    };
    expect(toolDef.inputSchema.shape).toHaveProperty("requirements");
    expect(toolDef.inputSchema.shape).toHaveProperty("missingFields");
    expect(toolDef.inputSchema.shape).toHaveProperty("projectType");
  });

  it("tool returns eBatt's provider_auth sentence on execute failure (EBATT-983)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(generateObject).mockReset().mockRejectedValueOnce(providerAuthError());
    const env = createMockEnv();
    const tools = createClarifyingTools(env);
    const toolDef = tools.askClarifyingQuestions as unknown as {
      execute: (params: Record<string, unknown>) => Promise<Record<string, unknown>>;
    };

    const result = await toolDef.execute({
      requirements: {},
      missingFields: ["voltage"],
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
        tool: "askClarifyingQuestions",
        kind: "model",
        code: "provider_auth",
      }),
    );
  });
});

// ────────────────────────────────────────────────────────────
// System Prompt Tests
// ────────────────────────────────────────────────────────────

describe("system prompt — clarifying questions", () => {
  it("mentions askClarifyingQuestions tool", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("askClarifyingQuestions");
  });

  it("explains when to use clarifying questions", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("missing fields");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("confidence");
  });

  it("mentions analyzeProjectSpec as prerequisite", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("analyzeProjectSpec");
  });

  it("includes confidence threshold guidance", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("0.7");
  });

  it("explains the answer flow", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("clickable questions");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("follow-up message");
  });
});

// ────────────────────────────────────────────────────────────
// ToolResultCard Integration Tests
// ────────────────────────────────────────────────────────────

describe("ToolResultCard — askClarifyingQuestions", () => {
  it("has display name in TOOL_DISPLAY_NAMES", () => {
    expect(TOOL_DISPLAY_NAMES).toHaveProperty("askClarifyingQuestions");
    expect(TOOL_DISPLAY_NAMES.askClarifyingQuestions).toBe("Generating clarifying questions");
  });
});

// ────────────────────────────────────────────────────────────
// Edge Case Tests
// ────────────────────────────────────────────────────────────

describe("edge cases", () => {
  it("schema accepts question with empty options array", () => {
    const result = clarifyingQuestionSchema.safeParse({
      id: "q_notes",
      text: "Additional notes?",
      type: "text_input",
      options: [],
      required: false,
      field: "specialRequirements",
    });
    expect(result.success).toBe(true);
  });

  it("schema accepts single question in array", () => {
    const result = clarifyingQuestionsSchema.safeParse({
      questions: [VALID_QUESTION_SINGLE],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.questions).toHaveLength(1);
    }
  });

  it("prompt builder handles large requirements object", () => {
    const largeReqs: Record<string, unknown> = {};
    for (let i = 0; i < 20; i++) {
      largeReqs[`field_${i}`] = `value_${i}`;
    }
    const prompt = buildClarifyingPrompt({
      requirements: largeReqs,
      missingFields: ["field_0", "field_5"],
    });
    expect(prompt).toContain("field_0");
    expect(prompt).toContain("field_5");
  });

  it("formatAnswerMessage handles special characters in values", () => {
    const msg = formatAnswerMessage(
      { q_dcVoltage: "125V (± 10%)" },
      VALID_QUESTIONS.questions as ClarifyingQuestion[],
    );
    expect(msg).toContain("125V (± 10%)");
  });

  it("schema rejects question with null id", () => {
    const result = clarifyingQuestionSchema.safeParse({
      ...VALID_QUESTION_SINGLE,
      id: null,
    });
    expect(result.success).toBe(false);
  });

  it("schema rejects question with numeric field", () => {
    const result = clarifyingQuestionSchema.safeParse({
      ...VALID_QUESTION_SINGLE,
      field: 123,
    });
    expect(result.success).toBe(false);
  });
});
