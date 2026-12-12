/**
 * Tests for AI comparison tool and chat card (EBATT-046 Phase 2).
 * Covers tool factory, prompt building, card helpers, ToolResultCard wiring.
 */
import { describe, it, expect, vi } from "vitest";

// Mock server-only
vi.mock("server-only", () => ({}));

import { createComparisonTools } from "@/lib/ai/tools/comparison-tools";
import { BATTERY_ASSISTANT_PROMPT } from "@/lib/ai/system-prompts";
import {
  formatPrice,
  getScoreColor,
  getScoreBg,
} from "@/components/ai/cards/comparison-cards";
import { TOOL_DISPLAY_NAMES } from "@/components/ai/ToolResultCard";

describe("createComparisonTools", () => {
  it("should create a compareQuoteResponses tool", () => {
    const tools = createComparisonTools({} as any, "user-1");
    expect(tools).toHaveProperty("compareQuoteResponses");
    expect(tools.compareQuoteResponses).toBeDefined();
  });

  it("should have correct tool description", () => {
    const tools = createComparisonTools({} as any, "user-1");
    const toolDef = tools.compareQuoteResponses;
    expect(toolDef.description).toContain("Compare and rank");
  });
});

describe("system prompt — comparison guidance", () => {
  it("should include comparison tool guidance", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("compareQuoteResponses");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Quote Comparison");
  });

  it("should mention default weights", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("price (35%)");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("lead time (25%)");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("warranty (15%)");
  });

  it("should mention cross-currency warning", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Cross-currency warning");
  });
});

describe("comparison-cards helpers", () => {
  describe("formatPrice", () => {
    it("should format USD with dollar sign", () => {
      expect(formatPrice(1234.5, "USD")).toBe("$1,234.50");
    });

    it("should format EUR with euro sign", () => {
      expect(formatPrice(900, "EUR")).toBe("\u20AC900.00");
    });

    it("should handle unknown currency with code prefix", () => {
      expect(formatPrice(500, "CHF")).toBe("CHF 500.00");
    });

    it("should handle zero amount", () => {
      expect(formatPrice(0, "USD")).toBe("$0.00");
    });
  });

  describe("getScoreColor", () => {
    it("should return green for scores >= 80", () => {
      expect(getScoreColor(80)).toBe("text-[--ok]");
      expect(getScoreColor(100)).toBe("text-[--ok]");
    });

    it("should return amber for scores >= 50 and < 80", () => {
      expect(getScoreColor(50)).toBe("text-[--warn]");
      expect(getScoreColor(79)).toBe("text-[--warn]");
    });

    it("should return red for scores < 50", () => {
      expect(getScoreColor(0)).toBe("text-[--fault]");
      expect(getScoreColor(49)).toBe("text-[--fault]");
    });
  });

  describe("getScoreBg", () => {
    it("should return green bg for scores >= 80", () => {
      expect(getScoreBg(80)).toContain("bg-[--ok]/20");
    });

    it("should return amber bg for scores >= 50", () => {
      expect(getScoreBg(50)).toContain("bg-[--warn]/20");
    });

    it("should return red bg for scores < 50", () => {
      expect(getScoreBg(0)).toContain("bg-[--fault]/20");
    });
  });
});

describe("ToolResultCard wiring", () => {
  it("should have compareQuoteResponses in TOOL_DISPLAY_NAMES", () => {
    expect(TOOL_DISPLAY_NAMES.compareQuoteResponses).toBe("Comparing quote responses");
  });
});
