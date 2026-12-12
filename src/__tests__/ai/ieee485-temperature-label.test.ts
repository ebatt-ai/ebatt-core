/**
 * EBATT-787 Sprint 3 (case 6, amendment 4): the AI assistant names the IEEE 485
 * sizing temperature the way every other surface does — the lowest expected
 * electrolyte temperature, not "ambient" or "operating".
 *
 * Reads the live objects: the `calculateIEEE485` Zod schema and the
 * `ieee485_sizing` input template.
 */
import { describe, it, expect, vi } from "vitest";

// Mock header mirrors src/__tests__/ai/ieee485-template-tool-contract.test.ts —
// the engine is `server-only`, and the `ai` mock is what makes
// `tools.calculateIEEE485.inputSchema` directly introspectable.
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

import { IEEE485_SIZING_TEMPLATE } from "@/lib/ai/tools/input-templates";
import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import { TEMPERATURE_INPUT_LABEL } from "@/lib/calculations/shared/temperature-basis-copy";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

/** The tool set needs an env, but the schema is static so a stub suffices. */
const STUB_ENV = { AI_CACHE: undefined } as unknown as AIEnv;

/** `inputSchema` is typed as an opaque `FlexibleSchema`; the zod object is there at runtime. */
type IntrospectableSchema = {
  shape?: Record<string, { description?: string } | undefined>;
};

function toolSchema(): IntrospectableSchema {
  const tools = createCalculationTools(STUB_ENV, testActor());
  return tools.calculateIEEE485.inputSchema as unknown as IntrospectableSchema;
}

describe("EBATT-787 — the AI surfaces name the sizing temperature", () => {
  it("case 6: the calculateIEEE485 temperature parameter carries the label and the 25 °C reference", () => {
    const description = toolSchema().shape?.temperature?.description;
    expect(description, "temperature parameter has no description").toBeDefined();
    expect(description).toMatch(new RegExp(TEMPERATURE_INPUT_LABEL, "i"));
    expect(description).toContain("25 °C");
    expect(description).not.toMatch(/ambient/i);
  });

  it("amendment 4: the ieee485_sizing template labels and hints the field the same way", () => {
    const field = IEEE485_SIZING_TEMPLATE.fields.find((f) => f.id === "temperature");
    expect(field, "template has no temperature field").toBeDefined();
    expect(field?.label).toBe(TEMPERATURE_INPUT_LABEL);
    expect(field?.validationHint).toMatch(/lowest expected electrolyte temperature/i);
    expect(field?.validationHint).not.toMatch(/ambient/i);
  });
});
