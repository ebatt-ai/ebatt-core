/**
 * EBATT-924 Sprint 4: the LFP-1 naming rule in the battery assistant prompt.
 * EBATT-BUGFIX-3457: NiCd is sized to IEEE Std 1115-2025, not IEEE 485.
 */
import { describe, expect, it, vi } from "vitest";

// Mock header mirrors src/__tests__/ai/ieee485-prompt-contract.test.ts:23-44 —
// the `ai` mock is what makes `tools.calculateIEEE485.inputSchema` directly
// introspectable.
vi.mock("server-only", () => ({}));

vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));

vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(),
  getBatteryById: vi.fn(),
  getManufacturers: vi.fn(),
}));

vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) =>
    fetcher(),
  generateCacheKey: (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  CACHE_TTL: { CALCULATION: 300, DISCHARGE_RATE: 3600 },
}));

vi.mock("ai", () => ({ tool: (t: unknown) => t }));

import { EBATT_PERSONA_SENTENCE } from "@/lib/ai/persona";
import { BATTERY_ASSISTANT_PROMPT } from "@/lib/ai/system-prompts";
import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

const mockEnv: AIEnv = {
  ANTHROPIC_API_KEY: "test-key",
  DB: { prepare: vi.fn() } as unknown as AIEnv["DB"],
};

describe("battery assistant prompt LFP-1 naming", () => {
  it("should name the LFP-1 method and forbid IEEE 485 for lithium", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("LFP-1 (ADR-077)");
    expect(BATTERY_ASSISTANT_PROMPT).toContain('never write "IEEE 485" for lithium');
  });

  it("should keep the ventilation and lead-acid standards", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("EN 50272-2");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("For lead-acid sizing reference IEEE 485");
  });

  it("should keep the host brand out of the shared tail (white-label isolation)", () => {
    // A branded tenant replaces only the persona sentence and keeps the rest of
    // the prompt byte-identical (EBATT-683 T1-3), so no host-brand token may
    // appear after it.
    const tail = BATTERY_ASSISTANT_PROMPT.slice(EBATT_PERSONA_SENTENCE.length);
    expect(tail).not.toMatch(/\beBatt\b/);
  });
});

describe("NiCd standard attribution (EBATT-BUGFIX-3457)", () => {
  const tools = createCalculationTools(mockEnv, testActor());
  const description = tools.calculateIEEE485.description ?? "";

  /**
   * The `ai` SDK types `inputSchema` as an opaque `FlexibleSchema`, so `.shape` is
   * not reachable at the type level even though the zod object is there at
   * runtime. Narrow it to the single member this suite needs rather than
   * reaching for `any`; the `toBeDefined()` guard below turns a future
   * zod/ai upgrade that breaks introspection into a loud failure.
   */
  type NumericField = {
    readonly description?: string;
    readonly safeParse: (v: unknown) => { readonly success: boolean; readonly data?: unknown };
  };
  const temperature = (
    tools.calculateIEEE485.inputSchema as unknown as { shape?: Record<string, NumericField> }
  ).shape?.temperature;

  it("Q1: the prompt no longer pairs NiCd with IEEE 485", () => {
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain("lead-acid and NiCd sizing reference IEEE 485");
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain("covers lead-acid/NiCd");
  });

  it("Q2: the prompt names IEEE Std 1115-2025 for NiCd by clause", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toMatch(/For NiCd[^.]*IEEE Std 1115-2025/);
    expect(BATTERY_ASSISTANT_PROMPT).toContain("6.5.3");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("6.3.2");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("complianceNotes");
  });

  it("Q3: the lead-acid and lithium rules survive", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("**IEEE 485** covers lead-acid");
    expect(BATTERY_ASSISTANT_PROMPT).toContain('never write "IEEE 485" for lithium');
  });

  it("Q4: the tool description attributes lead-acid and NiCd to the right standards", () => {
    expect(description).toContain("Lead-acid (VRLA, VLA) uses IEEE 485-2020");
    expect(description).not.toMatch(/NiCd[^.]*IEEE 485/);
    expect(description).toMatch(/NiCd[^.]*IEEE Std 1115-2025/);
    expect(description).toContain("6.5.3");
    expect(description).toContain("6.3.2");
  });

  it("Q5: the temperature field states both bases and keeps its default", () => {
    expect(temperature, "tool inputSchema.shape.temperature is not introspectable").toBeDefined();
    expect(temperature!.description).toContain("25 °C");
    expect(temperature!.description).toContain("20 °C");
    expect(temperature!.description).toContain("IEEE Std 1115-2025");
    expect(temperature!.safeParse(undefined)).toMatchObject({ success: true, data: 25 });
  });
});
