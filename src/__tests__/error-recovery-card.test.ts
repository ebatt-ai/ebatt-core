import { describe, it, expect } from "vitest";
import {
  hasRecoveryInfo,
  getErrorTitle,
  getErrorSeverity,
} from "../components/ai/cards/error-recovery-card";
import type { ErrorRecoveryOutput } from "../components/ai/cards/error-recovery-card";
import { getToolCard, TOOL_DISPLAY_NAMES } from "../components/ai/ToolResultCard";

// ---------------------------------------------------------------------------
// hasRecoveryInfo
// ---------------------------------------------------------------------------
describe("hasRecoveryInfo", () => {
  it("returns true when errorTitle is present", () => {
    expect(hasRecoveryInfo({ error: "fail", errorTitle: "Calculation failed" })).toBe(true);
  });

  it("returns true when errorExplanation is present", () => {
    expect(hasRecoveryInfo({ error: "fail", errorExplanation: "The voltage was out of range." })).toBe(true);
  });

  it("returns true when both are present", () => {
    expect(
      hasRecoveryInfo({
        error: "fail",
        errorTitle: "Title",
        errorExplanation: "Explanation",
      }),
    ).toBe(true);
  });

  it("returns false when only error is present", () => {
    expect(hasRecoveryInfo({ error: "fail" })).toBe(false);
  });

  it("returns false when errorTitle is non-string", () => {
    expect(hasRecoveryInfo({ error: "fail", errorTitle: 123 })).toBe(false);
  });

  it("returns false for empty object with error only", () => {
    expect(hasRecoveryInfo({ error: "" })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// getErrorTitle
// ---------------------------------------------------------------------------
describe("getErrorTitle", () => {
  it("uses errorTitle when present", () => {
    const data: ErrorRecoveryOutput = { error: "raw", errorTitle: "Calculation could not complete" };
    expect(getErrorTitle(data)).toBe("Calculation could not complete");
  });

  it("falls back to toolName when no errorTitle", () => {
    const data: ErrorRecoveryOutput = { error: "raw", toolName: "calculateIEEE485" };
    expect(getErrorTitle(data)).toBe("calculateIEEE485 failed");
  });

  it("falls back to generic when neither present", () => {
    const data: ErrorRecoveryOutput = { error: "raw" };
    expect(getErrorTitle(data)).toBe("Tool error");
  });

  it("prefers errorTitle over toolName", () => {
    const data: ErrorRecoveryOutput = {
      error: "raw",
      errorTitle: "Custom Title",
      toolName: "someTool",
    };
    expect(getErrorTitle(data)).toBe("Custom Title");
  });
});

// ---------------------------------------------------------------------------
// getErrorSeverity
// ---------------------------------------------------------------------------
describe("getErrorSeverity", () => {
  it("returns warning for 'not found' errors", () => {
    const data: ErrorRecoveryOutput = { error: "Battery not found" };
    expect(getErrorSeverity(data)).toBe("warning");
  });

  it("returns warning for 'no results' errors", () => {
    const data: ErrorRecoveryOutput = { error: "No results matched" };
    expect(getErrorSeverity(data)).toBe("warning");
  });

  it("returns warning for 'empty' errors", () => {
    const data: ErrorRecoveryOutput = { error: "Result set empty" };
    expect(getErrorSeverity(data)).toBe("warning");
  });

  it("returns warning for 'missing' errors", () => {
    const data: ErrorRecoveryOutput = { error: "Missing required parameter" };
    expect(getErrorSeverity(data)).toBe("warning");
  });

  it("returns warning for 'try again' in explanation", () => {
    const data: ErrorRecoveryOutput = {
      error: "Timeout",
      errorExplanation: "The service is busy. Please try again.",
    };
    expect(getErrorSeverity(data)).toBe("warning");
  });

  it("returns error for unrecognized error text", () => {
    const data: ErrorRecoveryOutput = { error: "Internal server failure" };
    expect(getErrorSeverity(data)).toBe("error");
  });

  it("returns error for generic errors", () => {
    const data: ErrorRecoveryOutput = { error: "Something went wrong" };
    expect(getErrorSeverity(data)).toBe("error");
  });

  it("is case-insensitive", () => {
    const data: ErrorRecoveryOutput = { error: "NOT FOUND in database" };
    expect(getErrorSeverity(data)).toBe("warning");
  });
});

// ---------------------------------------------------------------------------
// ToolResultCard routing — ErrorRecoveryCard vs ErrorCard
// ---------------------------------------------------------------------------
describe("getToolCard error routing", () => {
  it("routes to ErrorRecoveryCard when errorTitle is present", () => {
    const result = getToolCard("calculateIEEE485", {
      error: "Voltage out of range",
      errorTitle: "Calculation could not complete",
      errorExplanation: "The system voltage exceeds the supported range.",
    });
    const props = result.props as Record<string, unknown>;
    expect(result.type).toBeDefined();
    expect(props).toHaveProperty("data");
    const data = props.data as Record<string, unknown>;
    expect(data.errorTitle).toBe("Calculation could not complete");
  });

  it("routes to ErrorRecoveryCard when only errorExplanation is present", () => {
    const result = getToolCard("searchBatteries", {
      error: "No batteries matched",
      errorExplanation: "Try broadening your search criteria.",
    });
    const props = result.props as Record<string, unknown>;
    expect(props).toHaveProperty("data");
    const data = props.data as Record<string, unknown>;
    expect(data.errorExplanation).toBe("Try broadening your search criteria.");
  });

  it("routes to ErrorCard when only error is present (backward compat)", () => {
    const result = getToolCard("calculateIEEE485", {
      error: "Something failed",
    });
    const props = result.props as Record<string, unknown>;
    expect(props).toHaveProperty("toolName");
    expect(props).toHaveProperty("error");
    expect(props.toolName).toBe("calculateIEEE485");
    expect(props.error).toBe("Something failed");
  });

  it("routes to ErrorCard when error enrichment fields are non-string", () => {
    const result = getToolCard("someTool", {
      error: "fail",
      errorTitle: 42,
    });
    const props = result.props as Record<string, unknown>;
    expect(props).toHaveProperty("toolName");
    expect(props).toHaveProperty("error");
  });

  it("injects toolName into ErrorRecoveryCard data", () => {
    const result = getToolCard("assessDesignRisk", {
      error: "Risk assessment failed",
      errorTitle: "Assessment incomplete",
    });
    const props = result.props as Record<string, unknown>;
    const data = props.data as Record<string, unknown>;
    expect(data.toolName).toBe("assessDesignRisk");
  });
});

// ---------------------------------------------------------------------------
// System prompt includes error recovery section
// ---------------------------------------------------------------------------
describe("system prompt error recovery", () => {
  it("contains Error Recovery Protocol section", async () => {
    // Dynamic import to avoid bundling system-prompts.ts in test context
    const { BATTERY_ASSISTANT_PROMPT } = await import("../lib/ai/system-prompts");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("## Error Recovery Protocol");
  });

  it("references suggestNextActions for recovery", async () => {
    const { BATTERY_ASSISTANT_PROMPT } = await import("../lib/ai/system-prompts");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("suggestNextActions");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("recovery");
  });

  it("includes common error recovery mappings", async () => {
    const { BATTERY_ASSISTANT_PROMPT } = await import("../lib/ai/system-prompts");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("calculateIEEE485");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("searchBatteries");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("generateQuoteRequest");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("recommendBatteries");
  });

  it("instructs not to repeat raw errors", async () => {
    const { BATTERY_ASSISTANT_PROMPT } = await import("../lib/ai/system-prompts");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Do NOT just repeat the raw error");
  });
});

// ---------------------------------------------------------------------------
// TOOL_DISPLAY_NAMES completeness check
// ---------------------------------------------------------------------------
describe("TOOL_DISPLAY_NAMES", () => {
  it("has entry for suggestNextActions (recovery vehicle)", () => {
    expect(TOOL_DISPLAY_NAMES.suggestNextActions).toBe("Suggesting next steps");
  });
});
