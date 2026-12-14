/**
 * EBATT-542 Sprint 5 (SPEC §4.6): recommendProjectBatteries sizes against a supplied
 * `requirements.requiredCapacityAh` (the saved IEEE 485 result a project chat fills in)
 * and otherwise keeps the continuous load × backup time estimate.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";

// EBATT-BUGFIX-1531: battery reads resolve the tenant's catalog_scope; answer it without D1.
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));

vi.mock("server-only", () => ({}));
vi.mock("ai", () => ({ tool: (t: unknown) => t, generateObject: vi.fn().mockRejectedValue(new Error("no llm")) }));
const mockSelect = vi.fn();
vi.mock("@/lib/batteries/selection-engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/batteries/selection-engine")>()),
  selectBatteries: (...args: unknown[]) => mockSelect(...args),
}));

import { createRecommendationTools } from "@/lib/ai/tools/recommendation-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";
import { generateReasoning } from "@/lib/batteries/selection-reasoning";
import type { BatteryRow } from "@/lib/batteries/schemas";
import type { Configuration } from "@/lib/batteries/selection-schemas";
import type { DischargeChecks } from "@/lib/batteries/discharge-adequacy";

type Exec = (input: unknown, options: unknown) => Promise<Record<string, unknown>>;
const OPTS = { toolCallId: "t1", messages: [] };
const execute = (requirements: Record<string, unknown>): Promise<Record<string, unknown>> => {
  const t = createRecommendationTools({ ANTHROPIC_API_KEY: "k", DB: {} } as unknown as AIEnv, testActor("u"))
    .recommendProjectBatteries as unknown as { execute: Exec };
  return t.execute({ requirements, includeUserBatteries: false, maxResults: 5 }, OPTS);
};

describe("recommendProjectBatteries capacity basis (EBATT-542 Sprint 5)", () => {
  beforeEach(() => {
    mockSelect.mockReset();
    mockSelect.mockResolvedValue({ recommendation: null, alternatives: [], excluded: [], metadata: { candidatesEvaluated: 0 } });
  });

  it("should size against a supplied project requirement", async () => {
    const out = await execute({
      requiredCapacityAh: 320,
      dcVoltage: 108,
      chemistryPreference: "VRLA",
      backupDuration: { hours: 8, minutes: 0 },
    });
    expect(mockSelect).toHaveBeenCalledWith(expect.anything(), EBATT_VISIBILITY, expect.objectContaining({
      requiredCapacityAh: 320, systemVoltage: 108, dischargeTimeMinutes: 480, chemistry: "VRLA",
    }));
    expect(out.capacityBasis).toBe("supplied requirements.requiredCapacityAh");
    // EBATT-924: the check's below_requirement basis and excluded set ride along.
    expect(out.requiredCapacityAh).toBe(320);
    expect(out.excluded).toEqual({ totalCount: 0, byCause: {}, sample: [], modelNames: [] });
  });

  it("should refuse instead of applying 125 V / 4 h / 100 A / VRLA defaults (EBATT-936)", async () => {
    const out = await execute({});
    expect(out.needsInput).toBe(true);
    expect(out.missing).toEqual(expect.arrayContaining(["systemVoltage", "chemistry", "requiredCapacityAh", "dischargeTimeMinutes"]));
    expect(out).not.toHaveProperty("recommendations");
    expect(mockSelect).not.toHaveBeenCalled();
  });
});

describe("recommendProjectBatteries catalogue visibility (EBATT-BUGFIX-1531)", () => {
  it("should select from the kereru tenant's catalog_scope, not a bare tenant id", async () => {
    mockSelect.mockReset();
    mockSelect.mockResolvedValue({ recommendation: null, alternatives: [], excluded: [], metadata: { candidatesEvaluated: 0 } });
    const t = createRecommendationTools({ ANTHROPIC_API_KEY: "k", DB: {} } as unknown as AIEnv, testActor("u", "kereru"))
      .recommendProjectBatteries as unknown as { execute: Exec };
    await t.execute({
      requirements: {
        requiredCapacityAh: 400,
        dcVoltage: 48,
        chemistryPreference: "VRLA",
        backupDuration: { hours: 4, minutes: 0 },
      },
      includeUserBatteries: false,
      maxResults: 5,
    }, OPTS);
    expect(mockSelect).toHaveBeenCalledWith(
      expect.anything(),
      { tenantId: "kereru", scope: "tenant_plus_global" },
      expect.objectContaining({ requiredCapacityAh: 400 }),
    );
  });
});

describe("recommendProjectBatteries rating-basis rationale (EBATT-990)", () => {
  const NOTE =
    "Rated 100 Ah at 20 h to 1.75 V/cell at 20 °C; compared on the printed rating, not a 10-hour rating.";

  it("should carry the rating note into rationale through the reasoning join (no code change)", async () => {
    const battery: BatteryRow = {
      id: 42,
      manufacturer: "EverExceed",
      model_name: "12-100G",
      product_range: "EE Deep Cycle Gel Range",
      chemistry: "VRLA",
      nominal_voltage: 12,
      cell_count: 6,
      nominal_capacity_ah: 100,
      weight_kg: 30,
      dimensions: { length_mm: 330, width_mm: 171, height_mm: 214 },
      design_life_years: 12,
      rating_basis: { capacity_rate_hours: 20, end_cell_voltage: 1.75, capacity_ref_temp_c: 20 },
    };
    const configuration: Configuration = {
      cellsInSeries: 6,
      stringsInParallel: 1,
      totalUnits: 6,
      totalWeightKg: 30,
      providedCapacityAh: 100,
      capacityMarginPercent: 0,
    };
    const checks: DischargeChecks = {
      peak: { input: null, verdict: { status: "not-applicable" } },
      continuous: { input: null, verdict: { status: "not-applicable" } },
    };
    const reasoning = generateReasoning(battery, configuration, checks);
    expect(reasoning).toContain(NOTE);

    mockSelect.mockReset();
    mockSelect.mockResolvedValue({
      recommendation: {
        battery,
        score: { composite: 90, capacityFit: 100, dischargeRateAdequacy: 100, weightEfficiency: 60 },
        configuration,
        reasoning,
      },
      alternatives: [],
      excluded: [],
      metadata: { candidatesEvaluated: 1, candidatesFiltered: 0, processingTimeMs: 1 },
    });

    const out = await execute({
      requiredCapacityAh: 100,
      dcVoltage: 12,
      chemistryPreference: "VRLA",
      backupDuration: { hours: 1, minutes: 0 },
    });

    const recommendations = out.recommendations as Array<{ rationale: string }>;
    expect(recommendations[0].rationale).toContain(NOTE);
  });
});
