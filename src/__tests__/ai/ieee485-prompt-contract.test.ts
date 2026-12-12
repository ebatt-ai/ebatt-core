/**
 * Template -> prompt -> tool contract for the IEEE 485 AI sizing path
 * (EBATT-396 Sprint 3, #502).
 *
 * Two defect classes are locked shut here:
 *
 * 1. The system prompt instructing the model to author the `loads[]` duty cycle
 *    itself and place the momentary step at t=0 — the root cause of the 15.7x
 *    oversize (2,771 Ah against a correct 176 Ah). Sprint 2 removed the `loads`
 *    parameter; Sprint 3 removes the instruction. P1-P3 keep it removed.
 * 2. The input template offering an option value the tool's schema rejects —
 *    which produced both the chemistry mismatch (spec §2.5) and the `loadType`
 *    casing finding F1. C6/C7 assert every template option value against the
 *    LIVE tool schema / normalizer, so a future edit to either side that breaks
 *    the pairing fails here rather than silently at runtime.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Mock header mirrors src/__tests__/ai/calculation-tools.test.ts:5-38 — the `ai`
// mock is what makes `tools.calculateIEEE485.inputSchema` directly introspectable.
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

vi.mock("ai", () => ({
  tool: (t: unknown) => t,
}));

import { BATTERY_ASSISTANT_PROMPT } from "@/lib/ai/system-prompts";
import { IEEE485_SIZING_TEMPLATE } from "@/lib/ai/tools/input-templates";
import { createCalculationTools, LOAD_TYPE_VALUES } from "@/lib/ai/tools/calculation-tools";
import { normalizeBatteryType } from "@/lib/calculations/shared/battery-type-normalizer";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

const mockEnv: AIEnv = {
  ANTHROPIC_API_KEY: "test-key",
  DB: { prepare: vi.fn() } as unknown as AIEnv["DB"],
};

/** Field option values, by field id, from the live template. */
function optionValues(fieldId: string): string[] {
  const field = IEEE485_SIZING_TEMPLATE.fields.find((f) => f.id === fieldId);
  expect(field, `template field "${fieldId}" is missing`).toBeDefined();
  return (field!.options ?? []).map((o) => o.value);
}

describe("BATTERY_ASSISTANT_PROMPT — IEEE 485 duty-cycle instruction (EBATT-396)", () => {
  it("P1: does not instruct the model to place any load step at t=0", () => {
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain("at t=0");
  });

  it("P2: does not instruct the model to build the loads[] array itself", () => {
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain("into the `loads[]` array format");
  });

  it("P3: still documents the scalar pass-through contract", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("calculateIEEE485");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("totalLoadWatts");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("momentaryDurationSeconds");
  });
});

describe("IEEE485_SIZING_TEMPLATE — field set and loadType values", () => {
  it("P4: still has exactly the 11 ordered fields the tool path expects", () => {
    expect(IEEE485_SIZING_TEMPLATE.fields.map((f) => f.id)).toEqual([
      "systemVoltage",
      "batteryType",
      "industry",
      "temperature",
      "designMargin",
      "totalLoadWatts",
      "autonomyMinutes",
      "loadType",
      "momentaryLoadWatts",
      "momentaryDurationSeconds",
      "agingFactor",
    ]);
  });

  it("C5: offers lowercase loadType values with a lowercase default", () => {
    const loadType = IEEE485_SIZING_TEMPLATE.fields.find((f) => f.id === "loadType");
    expect(optionValues("loadType")).toEqual(["dc", "ac"]);
    expect(loadType!.defaultValue).toBe("dc");
  });
});

describe("template -> tool contract (EBATT-396 F1 / spec §2.5)", () => {
  const tools = createCalculationTools(mockEnv, testActor());

  /**
   * The `ai` SDK types `inputSchema` as an opaque `FlexibleSchema`, so `.shape` is not
   * reachable at the type level even though the zod object is there at runtime. Narrow
   * it to the single member this contract needs rather than reaching for `any`; the
   * `toBeDefined()` guard below turns a future zod/ai upgrade that breaks introspection
   * into a loud failure instead of a vacuous pass.
   */
  type ParsesValue = { safeParse: (value: unknown) => { success: boolean } };
  const loadTypeSchema = (
    tools.calculateIEEE485.inputSchema as unknown as { shape?: Record<string, ParsesValue> }
  ).shape?.loadType;

  /** Every value the template can submit for loadType, including its default. */
  function submittedLoadTypes(): string[] {
    const field = IEEE485_SIZING_TEMPLATE.fields.find((f) => f.id === "loadType")!;
    return [...optionValues("loadType"), field.defaultValue as string];
  }

  it("C6: every loadType option value and the default parse through the live tool schema", () => {
    expect(loadTypeSchema, "tool inputSchema.shape.loadType is not introspectable").toBeDefined();

    for (const value of submittedLoadTypes()) {
      const parsed = loadTypeSchema!.safeParse(value);
      expect(parsed.success, `tool schema rejects template loadType value "${value}"`).toBe(true);
    }
  });

  it("C6a: every loadType option value and the default is a member of the tool's accepted set", () => {
    // Same contract asserted against the exported const, so it still holds if a future
    // SDK version makes the schema itself opaque to introspection (plan fallback FB2).
    for (const value of submittedLoadTypes()) {
      expect(
        (LOAD_TYPE_VALUES as readonly string[]).includes(value),
        `template loadType value "${value}" is not in LOAD_TYPE_VALUES`,
      ).toBe(true);
    }
  });

  it("C6b: the schema tolerates the uppercase casing a model may transcribe, and rejects junk", () => {
    for (const value of ["DC", "AC"]) {
      expect(loadTypeSchema!.safeParse(value).success).toBe(true);
    }
    expect(loadTypeSchema!.safeParse("three-phase").success).toBe(false);
  });

  it("C7: every batteryType option value normalizes to an engine key", () => {
    const values = optionValues("batteryType");
    expect(values.length).toBeGreaterThan(0);

    for (const value of values) {
      expect(
        normalizeBatteryType(value),
        `template batteryType value "${value}" has no engine key`,
      ).not.toBeNull();
    }
  });
});

/**
 * EBATT-962 Sprint 2 — the prompt carries the final multi-load/timing rules
 * without growing `system-prompts.ts` past its 657-line cap (SPEC §5 Sprint 2).
 *
 * The old bullet told the model the server "places the momentary load at the
 * END of the discharge per the standard's worst-case convention", which is the
 * claim the sprint removes. The new bullet must name `momentaryEvents`, state
 * the IEEE 485 timing rule, and must not reintroduce the old wording.
 */
describe("BATTERY_ASSISTANT_PROMPT — multi-event timing and profile rules (EBATT-962)", () => {
  it("P5: tells the model to pass momentary loads as momentaryEvents[]", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("momentaryEvents");
  });

  it("P6: states IEEE 485 does not ignore a load that occurs", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("IEEE 485 does not ignore");
  });

  it("P7: no longer claims a worst-case end-placement convention", () => {
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain("worst-case convention");
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain("places the momentary load at the END");
  });

  it("P8: keeps the source file at or below the 657-line cap", () => {
    const content = readFileSync(join(process.cwd(), "src/lib/ai/system-prompts.ts"), "utf8");
    const lineCount = content.endsWith("\n")
      ? content.slice(0, -1).split("\n").length
      : content.split("\n").length;
    expect(lineCount).toBeLessThanOrEqual(657);
  });
});
