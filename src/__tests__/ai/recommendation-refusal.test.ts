/**
 * EBATT-936 Sprint 1 (SPEC §5 cases 6–8): recommendProjectBatteries refuses instead of
 * inventing 125 V / 4 h / 100 A / VRLA, and the operator dry-run's `generateRationales:
 * false` makes no model call while still filling the template rationale.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ generateObject: vi.fn() }));

vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));
vi.mock("server-only", () => ({}));
vi.mock("ai", () => ({ tool: (t: unknown) => t, generateObject: hoisted.generateObject }));

const mockSelect = vi.fn();
vi.mock("@/lib/batteries/selection-engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/batteries/selection-engine")>()),
  selectBatteries: (...args: unknown[]) => mockSelect(...args),
}));

const mockUserBatteries = vi.fn();
vi.mock("@/lib/user-batteries/queries", () => ({
  getUserBatteries: (...args: unknown[]) => mockUserBatteries(...args),
}));

vi.mock("@/lib/project-context/queries", () => ({ getProjectContext: vi.fn(async () => null) }));

import { createRecommendationTools } from "@/lib/ai/tools/recommendation-tools";
import type { AIEnv } from "@/lib/ai/provider";
import type { ProjectContext } from "@/lib/project-context/types";
import type { UserBatteryRow } from "@/lib/user-batteries/schemas";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

type Exec = (input: unknown, options: unknown) => Promise<Record<string, unknown>>;
const OPTS = { toolCallId: "t1", messages: [] };
const ENV = { ANTHROPIC_API_KEY: "k", DB: {} } as unknown as AIEnv;

const tool = (options: Record<string, unknown> = {}) =>
  createRecommendationTools(ENV, testActor("u"), options).recommendProjectBatteries as unknown as { execute: Exec };

const project = (partial: Record<string, unknown>): ProjectContext =>
  ({
    id: "p-936",
    stage: 9,
    name: "t",
    application: null,
    loadProfile: { presetId: null, steps: [] },
    standards: [],
    ...partial,
  }) as unknown as ProjectContext;

const userBattery = (): UserBatteryRow => ({
  id: "ub-1",
  user_id: "u",
  source_extraction_id: null,
  manufacturer: "Acme",
  model_name: "UB-VRLA",
  product_range: null,
  chemistry: "VRLA",
  nominal_voltage: 12,
  cell_count: null,
  nominal_capacity_ah: 100,
  weight_kg: null,
  length_mm: null,
  width_mm: null,
  height_mm: null,
  design_life_years: null,
  datasheet_r2_key: null,
  created_at: 0,
  updated_at: 0,
});

beforeEach(() => {
  mockSelect.mockReset();
  mockUserBatteries.mockReset();
  hoisted.generateObject.mockReset();
  mockSelect.mockResolvedValue({
    recommendation: null,
    alternatives: [],
    excluded: [],
    metadata: { candidatesEvaluated: 0 },
  });
  mockUserBatteries.mockResolvedValue([]);
});

describe("recommendProjectBatteries refusal (EBATT-936)", () => {
  it("should refuse with the project sizing list and never call the engine (case 6)", async () => {
    const out = await tool({ project: project({ systemVoltageV: 110, chemistryPreference: "VRLA" }) })
      .execute({ requirements: {}, includeUserBatteries: false, maxResults: 5 }, OPTS);

    expect(out.needsInput).toBe(true);
    expect(out.source).toBe("sizing");
    expect(out.missing).toEqual(expect.arrayContaining(["loads", "autonomyMinutes"]));
    expect(out).not.toHaveProperty("recommendations");
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it("should pass the exact four values to the engine on a complete request (case 7)", async () => {
    const out = await tool().execute({
      requirements: {
        requiredCapacityAh: 400,
        dcVoltage: 48,
        chemistryPreference: "VRLA",
        backupDuration: { hours: 4, minutes: 0 },
      },
      includeUserBatteries: false,
      maxResults: 5,
    }, OPTS);

    expect(out).not.toHaveProperty("error");
    expect(mockSelect).toHaveBeenCalledWith(expect.anything(), EBATT_VISIBILITY, expect.objectContaining({
      systemVoltage: 48,
      chemistry: "VRLA",
      requiredCapacityAh: 400,
      dischargeTimeMinutes: 240,
    }));
  });

  it("should skip the model and use the template rationale when generateRationales is false (case 8)", async () => {
    mockUserBatteries.mockResolvedValue([userBattery()]);

    const out = await tool({ generateRationales: false }).execute({
      requirements: {
        requiredCapacityAh: 400,
        dcVoltage: 48,
        chemistryPreference: "VRLA",
        backupDuration: { hours: 4, minutes: 0 },
      },
      includeUserBatteries: true,
      maxResults: 5,
    }, OPTS);

    expect(hoisted.generateObject).not.toHaveBeenCalled();
    const recommendations = out.recommendations as { rationale: string }[];
    expect(recommendations).toHaveLength(1);
    expect(recommendations[0].rationale).toContain("cells in series");
    expect(recommendations[0].rationale).toContain("capacity margin");
  });
});
