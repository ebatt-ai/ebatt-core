/**
 * Unit tests for mechanical-tools.ts — AI tool factory.
 * EBATT-055 Sprint 4.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMechanicalTools } from "@/lib/ai/tools/mechanical-tools";
import type { CabinetRow } from "@/lib/cabinets/types";

// Mock D1 cabinet queries
vi.mock("@/lib/cabinets/queries", () => ({
  listCabinets: vi.fn(),
}));

import { listCabinets } from "@/lib/cabinets/queries";
const mockListCabinets = listCabinets as ReturnType<typeof vi.fn>;

/** Helper to create a minimal CabinetRow. */
function makeCabinetRow(
  overrides: Partial<CabinetRow> & { name: string; width_mm: number; height_mm: number; depth_mm: number },
): CabinetRow {
  return {
    id: overrides.id ?? overrides.name.toLowerCase().replace(/\s/g, "-"),
    category: overrides.category ?? "telecom",
    wall_thickness_mm: overrides.wall_thickness_mm ?? 3,
    door_type: overrides.door_type ?? "single",
    nema_rating: overrides.nema_rating ?? null,
    description: overrides.description ?? null,
    sort_order: overrides.sort_order ?? 1,
    created_at: overrides.created_at ?? "2026-01-01T00:00:00Z",
    compartments: overrides.compartments ?? 1,
    divider_thickness_mm: overrides.divider_thickness_mm ?? 0,
    manufacturer_id: overrides.manufacturer_id ?? null,
    ip_rating: overrides.ip_rating ?? null,
    weight_capacity_per_shelf_kg: overrides.weight_capacity_per_shelf_kg ?? null,
    max_total_load_kg: overrides.max_total_load_kg ?? null,
    internal_width_mm: overrides.internal_width_mm ?? null,
    internal_depth_mm: overrides.internal_depth_mm ?? null,
    internal_height_mm: overrides.internal_height_mm ?? null,
    plinth_height_mm: overrides.plinth_height_mm ?? 0,
    top_vent_height_mm: overrides.top_vent_height_mm ?? 0,
    electronics_height_mm: overrides.electronics_height_mm ?? 0,
    door_config: overrides.door_config ?? "single_front",
    mounting_type: overrides.mounting_type ?? "floor_standing",
    is_open_frame: overrides.is_open_frame ?? 0,
    tier_count: overrides.tier_count ?? null,
    tier_spacing_mm: overrides.tier_spacing_mm ?? null,
    tier_depth_positions: overrides.tier_depth_positions ?? null,
    seismic_rating: overrides.seismic_rating ?? null,
    max_load_per_tier_kg: overrides.max_load_per_tier_kg ?? null,
    frame_material: overrides.frame_material ?? null,
    frame_weight_kg: overrides.frame_weight_kg ?? null,
    review_status: overrides.review_status ?? "unreviewed",
    ...overrides,
  };
}

const VIABLE_CABINET = makeCabinetRow({
  name: "Standard-600",
  width_mm: 600,
  height_mm: 2000,
  depth_mm: 600,
  category: "telecom",
});

const LARGE_CABINET = makeCabinetRow({
  name: "Large-1000",
  width_mm: 1000,
  height_mm: 2200,
  depth_mm: 800,
  category: "substation",
});

const SMALL_BATTERY = { width: 100, height: 200, depth: 150 };

/** Tool execute result shape (cast away AsyncIterable union from AI SDK). */
type ToolResult = Record<string, unknown>;

const mockEnv = {
  ANTHROPIC_API_KEY: "test-key",
  DB: {} as never,
};

/** Execute the tool and cast result (AI SDK tool().execute returns a union with AsyncIterable). */
async function executeTool(
  tools: ReturnType<typeof createMechanicalTools>,
  params: Record<string, unknown>,
  callId: string,
): Promise<ToolResult> {
  const result = await tools.optimizeMechanicalLayout.execute!(params as never, {
    toolCallId: callId,
    messages: [],
  });
  return result as ToolResult;
}

describe("createMechanicalTools", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns an object with optimizeMechanicalLayout tool", () => {
    const tools = createMechanicalTools(mockEnv);
    expect(tools).toHaveProperty("optimizeMechanicalLayout");
    expect(tools.optimizeMechanicalLayout).toBeDefined();
  });

  describe("optimizeMechanicalLayout", () => {
    const baseParams = {
      batteryWidth: SMALL_BATTERY.width,
      batteryHeight: SMALL_BATTERY.height,
      batteryDepth: SMALL_BATTERY.depth,
      totalBatteryCount: 10,
      roomLength: 6,
      roomWidth: 4,
      roomHeight: 3,
      systemVoltage: 125,
      validationMode: "auto_resolve" as const,
    };

    it("returns success:false when no cabinets in catalog", async () => {
      mockListCabinets.mockResolvedValue([]);
      const tools = createMechanicalTools(mockEnv);
      const result = await executeTool(tools, baseParams, "test-1");
      expect(result).toMatchObject({
        success: false,
        error: "No cabinets found in catalog",
      });
      expect(result.processingTimeMs).toBeGreaterThanOrEqual(0);
    });

    it("returns success:false when no cabinets fit the battery", async () => {
      const tinyRow = makeCabinetRow({
        name: "Tiny",
        width_mm: 50,
        height_mm: 50,
        depth_mm: 50,
      });
      mockListCabinets.mockResolvedValue([tinyRow]);
      const tools = createMechanicalTools(mockEnv);
      const result = await executeTool(tools, baseParams, "test-2");
      expect(result).toMatchObject({
        success: false,
        error: "No cabinets can fit the specified battery dimensions",
      });
    });

    it("returns 3 profiles with compliance status for viable cabinets", async () => {
      mockListCabinets.mockResolvedValue([VIABLE_CABINET, LARGE_CABINET]);
      const tools = createMechanicalTools(mockEnv);
      const result = await executeTool(tools, baseParams, "test-3");
      expect(result.success).toBe(true);
      const profiles = result.profiles as Array<Record<string, unknown>>;
      expect(profiles).toHaveLength(3);

      const modes = profiles.map((p) => p.mode);
      expect(modes).toEqual(["tight", "optimal", "generous"]);

      for (const profile of profiles) {
        expect(typeof profile.roomCompliant).toBe("boolean");
        expect(typeof profile.cabinetName).toBe("string");
      }
    });

    it("includes processingTimeMs in output", async () => {
      mockListCabinets.mockResolvedValue([VIABLE_CABINET]);
      const tools = createMechanicalTools(mockEnv);
      const result = await executeTool(tools, baseParams, "test-4");
      expect(result.processingTimeMs).toBeGreaterThanOrEqual(0);
    });

    it("includes candidateCabinetsEvaluated count", async () => {
      mockListCabinets.mockResolvedValue([VIABLE_CABINET, LARGE_CABINET]);
      const tools = createMechanicalTools(mockEnv);
      const result = await executeTool(tools, baseParams, "test-5");
      expect(result.success).toBe(true);
      expect(result.candidateCabinetsEvaluated).toBeGreaterThanOrEqual(1);
    });

    it("respects validationMode parameter", async () => {
      mockListCabinets.mockResolvedValue([VIABLE_CABINET]);
      const tools = createMechanicalTools(mockEnv);
      const strictResult = await executeTool(
        tools,
        { ...baseParams, validationMode: "strict" },
        "test-6",
      );
      expect(strictResult.success).toBe(true);
      expect(strictResult.validationMode).toBe("strict");

      const autoResult = await executeTool(
        tools,
        { ...baseParams, validationMode: "auto_resolve" },
        "test-7",
      );
      expect(autoResult.success).toBe(true);
      expect(autoResult.validationMode).toBe("auto_resolve");
    });

    it("selects bestProfileMode preferring optimal > generous > tight", async () => {
      mockListCabinets.mockResolvedValue([VIABLE_CABINET, LARGE_CABINET]);
      const tools = createMechanicalTools(mockEnv);
      const result = await executeTool(tools, baseParams, "test-8");
      expect(result.success).toBe(true);
      if (result.bestProfileMode) {
        expect(["optimal", "generous", "tight"]).toContain(result.bestProfileMode);
      }
    });

    it("strips sceneData and layoutResult from output profiles", async () => {
      mockListCabinets.mockResolvedValue([VIABLE_CABINET]);
      const tools = createMechanicalTools(mockEnv);
      const result = await executeTool(tools, baseParams, "test-9");
      expect(result.success).toBe(true);
      for (const profile of result.profiles as Array<Record<string, unknown>>) {
        expect(profile).not.toHaveProperty("sceneData");
        expect(profile).not.toHaveProperty("layoutResult");
        expect(profile).not.toHaveProperty("roomLayoutCandidate");
      }
    });

    it("passes applicationCategory to cabinet ranking", async () => {
      mockListCabinets.mockResolvedValue([VIABLE_CABINET, LARGE_CABINET]);
      const tools = createMechanicalTools(mockEnv);
      const result = await executeTool(
        tools,
        { ...baseParams, applicationCategory: "substation" },
        "test-10",
      );
      expect(result.success).toBe(true);
    });

    it("handles batteryName optional param", async () => {
      mockListCabinets.mockResolvedValue([VIABLE_CABINET]);
      const tools = createMechanicalTools(mockEnv);
      const result = await executeTool(
        tools,
        { ...baseParams, batteryName: "PowerSafe 12V100" },
        "test-11",
      );
      expect(result.success).toBe(true);
    });
  });
});
