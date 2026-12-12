/**
 * EBATT-542 Sprint 6 (#1137, D2): the chat write tools. saveProjectRequirements writes
 * through writeProjectRequirements with source `user`; selectProjectBattery patches
 * exactly `{ selectedBattery }`. Writers and the catalogue read are mocked, no D1.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockWrite = vi.fn();
const mockPatch = vi.fn();
const mockGetBattery = vi.fn();
// EBATT-BUGFIX-1531: battery reads resolve the tenant's catalog_scope; answer it without D1.
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));

vi.mock("@/lib/project-context/requirements", () => ({
  writeProjectRequirements: (...args: unknown[]) => mockWrite(...args),
}));
vi.mock("@/lib/project-context/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-context/queries")>()),
  patchProjectContext: (...args: unknown[]) => mockPatch(...args),
  getProjectContext: vi.fn(),
}));
vi.mock("@/lib/batteries/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/batteries/queries")>()),
  getBatteryById: (...args: unknown[]) => mockGetBattery(...args),
}));

import { buildProjectWriteTools } from "@/lib/ai/tools/project-write-tools";
import { createDesignTools } from "@/lib/ai/tools/design-tools";
import { buildProjectNotFoundResult } from "@/lib/ai/tools/auth-required";
import { collectIdKeys, UNOWNED_ID_KEYS } from "@/lib/ai/tools/tool-ownership-registry";
import type { AIEnv } from "@/lib/ai/provider";
import type { BatteryRow } from "@/lib/batteries/schemas";
import type { ProjectContext } from "@/lib/project-context/types";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

type Exec = (input: unknown, options: unknown) => Promise<Record<string, unknown>>;
interface Callable { inputSchema: { safeParse: (v: unknown) => { success: boolean } }; execute: Exec }

const ENV = { ANTHROPIC_API_KEY: "k", DB: { tag: "db" } as unknown as AIEnv["DB"], AI_CACHE: undefined } as AIEnv;
const OPTS = { toolCallId: "t1", messages: [] };
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ROW: BatteryRow = {
  id: 5420001, manufacturer: "EBATT-542 Fixture Co", model_name: "F-100", product_range: null, chemistry: "VRLA",
  nominal_voltage: 12, cell_count: 6, nominal_capacity_ah: 100, weight_kg: 30,
  dimensions: { length_mm: 300, width_mm: 170, height_mm: 220 }, design_life_years: 10,
};

function pc(partial: Partial<ProjectContext>): ProjectContext {
  return { id: "p", stage: 9, name: "t", application: null, ...partial } as unknown as ProjectContext;
}

function tools(projectId: string | null = "p"): Record<"saveProjectRequirements" | "selectProjectBattery", Callable> {
  return buildProjectWriteTools(ENV, "u", projectId, "ebatt") as unknown as Record<
    "saveProjectRequirements" | "selectProjectBattery", Callable
  >;
}

beforeEach(() => {
  mockWrite.mockReset();
  mockPatch.mockReset();
  mockGetBattery.mockReset();
});

describe("saveProjectRequirements", () => {
  it("should write stated values with source user and return the saved fields and record", async () => {
    mockWrite.mockResolvedValue({
      saved: ["designLifeYears"],
      project: pc({
        sizingInputs: { designLifeYears: 20 },
        requirementsProvenance: { designLifeYears: { source: "user", at: "2026-09-30T00:00:00.000Z", value: 20 } },
      } as Partial<ProjectContext>),
    });
    const out = await tools().saveProjectRequirements.execute({ values: { designLifeYears: 20 } }, OPTS);
    expect(mockWrite).toHaveBeenCalledWith(
      ENV.DB, "p", "u", { values: { designLifeYears: 20 }, source: "user" }, expect.stringMatching(ISO),
    );
    expect(out.saved).toEqual(["designLifeYears"]);
    expect((out.projectRecord as string[]).some((l) => l.includes("Design life: 20 years"))).toBe(true);
  });

  it("should reject a load profile, unknown keys and an empty value set", async () => {
    const t = tools().saveProjectRequirements;
    expect(t.inputSchema.safeParse({ values: { loadProfile: { presetId: null, steps: [] } } }).success).toBe(false);
    expect(t.inputSchema.safeParse({ values: { foo: 1 } }).success).toBe(false);
    expect(t.inputSchema.safeParse({ values: { designLifeYears: 20 } }).success).toBe(true);
    expect(await t.execute({ values: {} }, OPTS)).toEqual({ error: "No value to save." });
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("should return not-found when the writer returns null and an error when it throws", async () => {
    mockWrite.mockResolvedValueOnce(null);
    expect(await tools().saveProjectRequirements.execute({ values: { designLifeYears: 20 } }, OPTS))
      .toEqual(buildProjectNotFoundResult("p"));
    mockWrite.mockRejectedValueOnce(new Error("D1 down"));
    const out = await tools().saveProjectRequirements.execute({ values: { designLifeYears: 20 } }, OPTS);
    expect(String(out.error)).toMatch(/^The values were not saved/);
  });
});

describe("selectProjectBattery", () => {
  it("EBATT-BUGFIX-1531: should look the battery up under kereru's catalog_scope and still patch only the caller's project", async () => {
    mockGetBattery.mockResolvedValue({ battery: ROW, discharge_rates: {} });
    mockPatch.mockImplementation(async (_db, _id, _u, patch) => pc({ selectedBattery: patch.selectedBattery }));
    const kereru = buildProjectWriteTools(ENV, "u", "p", "kereru") as unknown as Record<"selectProjectBattery", Callable>;
    await kereru.selectProjectBattery.execute({ batteryId: 5420001, seriesGroups: 9, parallelGroups: 2 }, OPTS);
    expect(mockGetBattery).toHaveBeenCalledWith(ENV.DB, { tenantId: "kereru", scope: "tenant_plus_global" }, 5420001);
    const [db, id, user] = mockPatch.mock.calls[0] as [unknown, string, string];
    expect([db, id, user]).toEqual([ENV.DB, "p", "u"]);
  });

  it("should patch exactly selectedBattery with the mapped snapshot and no stage keys", async () => {
    mockGetBattery.mockResolvedValue({ battery: ROW, discharge_rates: {} });
    mockPatch.mockImplementation(async (_db, _id, _u, patch) => pc({ selectedBattery: patch.selectedBattery }));
    const out = await tools().selectProjectBattery.execute({ batteryId: 5420001, seriesGroups: 9, parallelGroups: 2 }, OPTS);
    expect(mockGetBattery).toHaveBeenCalledWith(ENV.DB, EBATT_VISIBILITY, 5420001);
    const [db, id, user, patch] = mockPatch.mock.calls[0] as [unknown, string, string, Record<string, unknown>];
    expect([db, id, user]).toEqual([ENV.DB, "p", "u"]);
    expect(Object.keys(patch)).toEqual(["selectedBattery"]);
    expect(patch).not.toHaveProperty("stage");
    expect(patch).not.toHaveProperty("stageStatuses");
    expect(patch.selectedBattery).toEqual({
      batteryId: "5420001", userBatteryId: null, quantity: 18, seriesGroups: 9, parallelGroups: 2,
      snapshot: {
        batteryId: "5420001", model: "F-100", manufacturer: "EBATT-542 Fixture Co", chemistry: "VRLA",
        blockVoltageV: 12, cellCount: 6, capacityAh: 100,
        dimensionsMm: { lengthMm: 300, widthMm: 170, heightMm: 220 }, weightKg: 30, capturedAt: expect.any(String),
      },
    });
    expect(out.saved).toBe(true);
    expect(out.selectedBattery).toMatch(/= 18 units$/);
    // EBATT-719 Sprint 5: the success result also carries the catalogue id it wrote.
    expect(out).toEqual({
      saved: true,
      batteryId: "5420001",
      selectedBattery: expect.stringMatching(/= 18 units$/),
    });
  });

  it("should return an error without patching for an unknown battery or an unrecordable row", async () => {
    mockGetBattery.mockResolvedValueOnce(null);
    const missing = await tools().selectProjectBattery.execute({ batteryId: 9, seriesGroups: 1, parallelGroups: 1 }, OPTS);
    expect(missing).toEqual({ error: "Battery 9 is not in the catalogue." });
    // EBATT-719 Sprint 5: an error result never carries a batteryId (Claim ↔ Effect Parity).
    expect("batteryId" in missing).toBe(false);
    mockGetBattery.mockResolvedValueOnce({ battery: { ...ROW, cell_count: 6.5 }, discharge_rates: {} });
    const bad = await tools().selectProjectBattery.execute({ batteryId: 5420001, seriesGroups: 9, parallelGroups: 2 }, OPTS);
    expect(bad).toEqual({ error: "The catalogue row cannot be recorded as the project's battery." });
    expect("batteryId" in bad).toBe(false);
    expect(mockPatch).not.toHaveBeenCalled();
  });
});

describe("project write tools without a project and in the design lane", () => {
  it("should refuse both tools without I/O when no project is open", async () => {
    const t = tools(null);
    const noProject = { error: "No project is open in this chat." };
    expect(await t.saveProjectRequirements.execute({ values: { designLifeYears: 20 } }, OPTS)).toEqual(noProject);
    expect(await t.selectProjectBattery.execute({ batteryId: 1, seriesGroups: 1, parallelGroups: 1 }, OPTS))
      .toEqual(noProject);
    expect(mockWrite).not.toHaveBeenCalled();
    expect(mockGetBattery).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it("should be spread by createDesignTools with batteryId as the only (unowned) id-like key", () => {
    const design = createDesignTools(ENV, testActor("u"), "p") as unknown as Record<string, Callable>;
    expect(Object.keys(design)).toEqual(expect.arrayContaining(["saveProjectRequirements", "selectProjectBattery"]));
    const keys = ["saveProjectRequirements", "selectProjectBattery"]
      .flatMap((name) => collectIdKeys(design[name].inputSchema).map((k) => k.key));
    expect(keys).toEqual(["batteryId"]);
    expect("batteryId" in UNOWNED_ID_KEYS).toBe(true);
  });
});
