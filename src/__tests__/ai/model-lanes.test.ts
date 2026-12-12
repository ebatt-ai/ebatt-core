/**
 * EBATT-928 — the four model lanes and the routing lookup.
 *
 * These assertions pin every lane to today's value. A change to any of them is
 * a deliberate model/effort change, not a refactor (OD-56.8 keeps the Assistant
 * on Sonnet 5 until the eval passes).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MODEL,
  FAST_MODEL,
  INTERVIEWER_MODEL,
  UTILITY_MODEL,
} from "@/lib/ai/provider";
import { MODEL_LANES, buildAnthropicOptions } from "@/lib/ai/provider-options";

const READ_MESSAGE = join(process.cwd(), "src/lib/interviews/ai/read-message.ts");

describe("EBATT-928 — MODEL_LANES", () => {
  it("T1.1 pins the exact model id and options of every lane", () => {
    expect(MODEL_LANES).toEqual({
      "assistant-chat": {
        modelId: DEFAULT_MODEL,
        options: { thinking: { type: "adaptive" }, effort: "medium", fallbacks: "default" },
      },
      "assistant-fast": {
        modelId: FAST_MODEL,
        options: { thinking: { type: "adaptive" }, effort: "high" },
      },
      "assistant-utility": { modelId: UTILITY_MODEL, options: null },
      interviewer: {
        modelId: INTERVIEWER_MODEL,
        options: { structuredOutputMode: "outputFormat", thinking: { type: "disabled" } },
      },
    });
    expect(MODEL_LANES["assistant-chat"].modelId).toBe("claude-opus-5-5");
    expect(MODEL_LANES["assistant-fast"].modelId).toBe("claude-haiku-5-5");
    expect(MODEL_LANES["assistant-utility"].modelId).toBe("claude-sonnet-5");
    expect(MODEL_LANES.interviewer.modelId).toBe("claude-sonnet-5");
  });

  it("T1.2 resolves the chat lane to adaptive thinking at medium effort with the default fallback", () => {
    expect(buildAnthropicOptions(DEFAULT_MODEL)).toEqual({
      anthropic: { thinking: { type: "adaptive" }, effort: "medium", fallbacks: "default" },
    });
  });

  it("T1.3 resolves the fast lane to adaptive thinking at high effort and no fallbacks", () => {
    const options = buildAnthropicOptions(FAST_MODEL);
    expect(options).toEqual({
      anthropic: { thinking: { type: "adaptive" }, effort: "high" },
    });
    expect(options?.anthropic).not.toHaveProperty("fallbacks");
  });

  it("T1.4 returns undefined for an unknown model id", () => {
    expect(buildAnthropicOptions("some-other-model")).toBeUndefined();
  });

  it("T1.5 keeps the two routed lane ids distinct", () => {
    expect(MODEL_LANES["assistant-chat"].modelId).not.toBe(
      MODEL_LANES["assistant-fast"].modelId,
    );
  });

  it("T1.6 pins the interviewer lane to the reader's provider options", () => {
    const source = readFileSync(READ_MESSAGE, "utf-8");
    expect(source).toMatch(/structuredOutputMode:\s*["']outputFormat["']/);
    expect(source).toMatch(/thinking:\s*\{\s*type:\s*["']disabled["']\s*\}/);
    expect(MODEL_LANES.interviewer.options).toEqual({
      structuredOutputMode: "outputFormat",
      thinking: { type: "disabled" },
    });
  });
});
