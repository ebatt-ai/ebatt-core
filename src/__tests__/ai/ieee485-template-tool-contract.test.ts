/**
 * #638 guard: every field the IEEE 485 input template collects must reach a
 * `calculateIEEE485` tool parameter.
 *
 * The template and the tool schema are two hand-maintained lists with nothing
 * enforcing that they agree. They drifted: `agingFactor` and
 * `endOfDischargeVoltage` were collected from the user, discarded at the tool
 * boundary, and an aging factor was then echoed back in the result — so the
 * user saw a number that looked like theirs and was not. Aging factor
 * multiplies required capacity directly, so entering 1.5 against VRLA's 1.25
 * default silently produced a 20 % undersize on the headline figure of a paid
 * engineering report.
 *
 * This is the same defect shape as #573 (`TransparentWhen` declared
 * `behindAngle`/`aboveAngle` in its props type and never destructured them):
 * values declared and collected, silently unread, with the type system
 * satisfied throughout. A guard is the only thing that makes that class fail
 * loudly, because both halves type-check perfectly while disagreeing.
 *
 * Derived from the live objects — the template's own `fields` array and the
 * tool's own Zod schema — never a hand-copied list, so a field added to either
 * side is swept automatically instead of quietly escaping the contract.
 */
import { describe, it, expect, vi } from "vitest";

// Mock header mirrors src/__tests__/ai/ieee485-prompt-contract.test.ts:20-42 —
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
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

/**
 * Template fields that legitimately have no tool parameter. Each entry needs a
 * reason, because an unexplained entry here is how the hole reopens: the fix
 * for a mismatch is to thread the field through, and only demonstrably
 * non-numeric context belongs on this list.
 */
const NON_CALCULATION_FIELDS: Record<string, string> = {
  industry:
    "narrative context for the assistant's prose and suggestProjectTemplate, " +
    "not a sizing input — it feeds no IEEE 485 term",
};

/** The tool set needs an env, but the schema is static so a stub suffices. */
const STUB_ENV = { AI_CACHE: undefined } as unknown as AIEnv;

/**
 * The `ai` SDK types `inputSchema` as an opaque `FlexibleSchema`, so `.shape`
 * and `.safeParse` are not reachable at the type level even though the zod
 * object is there at runtime. Narrowed to exactly the two members this contract
 * needs rather than reaching for `any` — the non-vacuity test below turns a
 * future zod/ai upgrade that breaks introspection into a loud failure.
 */
type IntrospectableSchema = {
  shape?: Record<string, unknown>;
  safeParse?: (value: unknown) => { success: boolean };
};

function toolSchema(): IntrospectableSchema {
  const tools = createCalculationTools(STUB_ENV, testActor());
  return tools.calculateIEEE485.inputSchema as unknown as IntrospectableSchema;
}

const templateFieldIds = IEEE485_SIZING_TEMPLATE.fields.map((f) => f.id);
const toolParams = Object.keys(toolSchema().shape ?? {});

describe("#638 — the IEEE 485 template and calculateIEEE485 agree", () => {
  it("derives both lists non-vacuously", () => {
    // Without these, an empty template or an unreadable schema would make every
    // assertion below pass while proving nothing.
    expect(templateFieldIds.length, "template has no fields").toBeGreaterThanOrEqual(11);
    expect(toolParams.length, "tool schema exposed no parameters").toBeGreaterThanOrEqual(9);
  });

  it("collects no field the tool will silently discard", () => {
    const orphans = templateFieldIds.filter(
      (id) => !toolParams.includes(id) && !(id in NON_CALCULATION_FIELDS),
    );
    expect(
      orphans,
      `these template fields are collected from the user and never reach the ` +
        `engine: ${orphans.join(", ")}. Add each to the calculateIEEE485 schema ` +
        `and thread it through, or — if it genuinely cannot affect the ` +
        `calculation — stop collecting it. Do not add it to ` +
        `NON_CALCULATION_FIELDS without a reason that survives review (#638).`,
    ).toEqual([]);
  });

  it("keeps every allowlisted exemption justified and still present", () => {
    for (const [id, reason] of Object.entries(NON_CALCULATION_FIELDS)) {
      expect(reason.length, `${id} is allowlisted with no reason`).toBeGreaterThan(20);
      // A stale exemption is as bad as a missing one: it silently pre-approves
      // a future field that happens to reuse the id.
      expect(
        templateFieldIds,
        `${id} is allowlisted but no longer in the template — drop the entry`,
      ).toContain(id);
      expect(
        toolParams,
        `${id} is now a tool parameter — remove it from NON_CALCULATION_FIELDS`,
      ).not.toContain(id);
    }
  });

  it("accepts an aging factor and pins its bounds", () => {
    // The regression itself: this parameter did not exist, so a user's value
    // was dropped between the form and the engine.
    expect(toolParams, "calculateIEEE485 lost its agingFactor parameter").toContain(
      "agingFactor",
    );
    const parse = toolSchema().safeParse;
    expect(parse, "tool inputSchema is not introspectable").toBeDefined();
    const base = {
      totalLoadWatts: 10_000,
      autonomyMinutes: 240,
      systemVoltage: 125,
      batteryType: "VRLA",
    };
    expect(parse!({ ...base, agingFactor: 1.5 }).success).toBe(true);
    // Omitted is legal — that is what selects the chemistry default.
    expect(parse!(base).success).toBe(true);
    // Bounds mirror the template field (min 1.0 / max 2.0) so a transcription
    // error surfaces as a schema failure rather than a silent clamp.
    expect(parse!({ ...base, agingFactor: 0.5 }).success).toBe(false);
    expect(parse!({ ...base, agingFactor: 2.5 }).success).toBe(false);
  });

  it("no longer collects end-of-discharge voltage", () => {
    // Removed by #638: the calculation layer has no end-of-discharge concept at
    // all, so the field asked an engineer for a value that changed nothing.
    // Re-adding it is only correct alongside end-voltage-dependent Kt tables —
    // at which point it becomes a tool parameter and the sweep above covers it.
    expect(
      templateFieldIds,
      "endOfDischargeVoltage is back — it must be a calculateIEEE485 parameter " +
        "backed by real Kt tables, not a field that is collected and ignored (#638)",
    ).not.toContain("endOfDischargeVoltage");
  });
});
