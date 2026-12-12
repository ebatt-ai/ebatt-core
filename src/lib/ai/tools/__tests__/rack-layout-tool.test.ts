/**
 * EBATT-300 Sprint 1: optimizeRackLayout AI tool unit tests.
 * The rack engine is deliberately NOT mocked (spec §8) — the happy path runs
 * the real enumeration end-to-end over hand-built catalog rows. Only the
 * server-only shim and the D1 catalog read (listCabinets) are mocked.
 * Fixture rows crib migration 0062 seed values via makeRackRow()
 * (rack-config-schemas.test.ts precedent) at two distinct tier counts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";
import { listCabinets } from "@/lib/cabinets/queries";
import type { CabinetRow } from "@/lib/cabinets/types";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";
import { createSpatialTools } from "../spatial-tools";
import type { AIEnv } from "../../provider";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/cabinets/queries", () => ({
  listCabinets: vi.fn(),
}));

const mockListCabinets = vi.mocked(listCabinets);

// AI_CACHE undefined → getCached short-circuits straight to the fetcher.
const baseEnv = {
  ANTHROPIC_API_KEY: "test-key",
  DB: {} as AIEnv["DB"],
  AI_CACHE: undefined,
} as AIEnv;

const execOpts = {
  toolCallId: "call-1",
  messages: [] as never[],
  abortSignal: undefined as unknown as AbortSignal,
};

/** §8.A J1-shaped reference input — known feasible against the 0062 catalog. */
const J1_PARAMS = {
  battery: { widthMm: 210, depthMm: 175, heightMm: 260, weightKg: 25, count: 110 },
  room: { lengthM: 8, widthM: 6, heightM: 3 },
  systemVoltage: 110,
};

/** Migration 0062 row `cab-sub-cd-rack-2t1r`; nullable extras neutral-valid. */
function makeRackRow(overrides: Partial<CabinetRow> = {}): CabinetRow {
  return {
    id: "cab-sub-cd-rack-2t1r",
    name: "C&D 2-Tier 1-Row Battery Rack",
    category: "substation",
    width_mm: 1830,
    height_mm: 1070,
    depth_mm: 560,
    wall_thickness_mm: 0,
    door_type: "front_access",
    nema_rating: null,
    description: null,
    sort_order: 43,
    created_at: "2026-07-06T00:00:00Z",
    compartments: 1,
    divider_thickness_mm: 0,
    manufacturer_id: null,
    ip_rating: null,
    weight_capacity_per_shelf_kg: null,
    max_total_load_kg: 1800,
    internal_width_mm: null,
    internal_depth_mm: null,
    internal_height_mm: null,
    plinth_height_mm: 0,
    top_vent_height_mm: 0,
    electronics_height_mm: 0,
    door_config: "front_access",
    mounting_type: "floor_standing",
    is_open_frame: 1,
    tier_count: 2,
    tier_spacing_mm: 460,
    tier_depth_positions: "[1,1]",
    seismic_rating: "UBC Zone 2",
    max_load_per_tier_kg: 900,
    frame_material: "powder_coated_steel",
    frame_weight_kg: 68,
    review_status: "unreviewed",
    ...overrides,
  };
}

/** Migration 0062 row `cab-sub-enersys-rack-4t1r` — the second, distinct tier count. */
function makeFourTierRow(): CabinetRow {
  return makeRackRow({
    id: "cab-sub-enersys-rack-4t1r",
    name: "EnerSys 4-Tier 1-Row Battery Rack",
    width_mm: 2440,
    height_mm: 1930,
    depth_mm: 510,
    sort_order: 47,
    max_total_load_kg: 3280,
    tier_count: 4,
    tier_spacing_mm: 430,
    tier_depth_positions: "[1,1,1,1]",
    seismic_rating: "UBC Zone 1",
    max_load_per_tier_kg: 820,
    frame_weight_kg: 141,
  });
}

/** Assertion view of the tool's §4.2 summary — only the fields tests touch. */
interface ToolSummary {
  configurationCount: number;
  requestedCount: number;
  stats: { framesConsidered: number; framesFeasible: number; pruned: Partial<Record<string, number>> };
  bestConfiguration: { tierCount: number; reviewStatus: string; scores: { composite: number } } | null;
  alternatives: Array<{ tierCount: number; composite: number }>;
  error?: string;
}

async function runTool(env: AIEnv, params: typeof J1_PARAMS): Promise<ToolSummary> {
  const tools = createSpatialTools(env);
  return (await tools.optimizeRackLayout.execute!(params, execOpts)) as unknown as ToolSummary;
}

beforeEach(() => {
  mockListCabinets.mockReset();
});

describe("optimizeRackLayout tool (EBATT-300 Sprint 1)", () => {
  it("should run the real engine over 2 catalog rows and return a ranked summary", async () => {
    mockListCabinets.mockResolvedValue([makeRackRow(), makeFourTierRow()]);

    const result = await runTool(baseEnv, J1_PARAMS);

    expect(result.error).toBeUndefined();
    expect(result.configurationCount).toBe(2);
    expect(result.stats.framesConsidered).toBe(2);
    expect(result.bestConfiguration).not.toBeNull();
    expect(result.bestConfiguration!.scores.composite).toBeGreaterThan(0);
    expect(result.bestConfiguration!.scores.composite).toBeLessThanOrEqual(1);
    expect(result.alternatives).toHaveLength(1);
    expect(mockListCabinets).toHaveBeenCalledWith(baseEnv.DB, undefined, true);
  });

  it("should return a zero-configuration summary (not an error) for an empty catalog", async () => {
    mockListCabinets.mockResolvedValue([]);

    const result = await runTool(baseEnv, J1_PARAMS);

    expect(result.configurationCount).toBe(0);
    expect(result.bestConfiguration).toBeNull();
    expect("error" in result).toBe(false);
  });

  it("should drop rows failing rackFrameFromCabinetRow decode instead of throwing", async () => {
    mockListCabinets.mockResolvedValue([
      makeRackRow(),
      makeRackRow({ id: "cab-bad-row", tier_count: null }),
    ]);

    const result = await runTool(baseEnv, J1_PARAMS);

    expect(result.error).toBeUndefined();
    expect(result.stats.framesConsidered).toBe(1);
    expect(result.configurationCount).toBe(1);
  });

  it("should return { error } when the D1 read rejects, never throw", async () => {
    mockListCabinets.mockRejectedValue(new Error("D1_ERROR: no such table: cabinets"));

    const result = await runTool(baseEnv, J1_PARAMS);

    expect(result.error).toBe("D1_ERROR: no such table: cabinets");
  });

  it("should serve a KV cache hit without touching D1, under the ai:tool: key prefix", async () => {
    // getCached reads kv.get(key, "json") — the stub must return a parsed object.
    const cachedSummary = {
      configurationCount: 1,
      requestedCount: 110,
      stats: { framesConsidered: 1, framesFeasible: 1, pruned: {} },
      bestConfiguration: null,
      alternatives: [],
    };
    const kvGet = vi.fn(async (_key: string, _type?: string) => cachedSummary);
    const kvPut = vi.fn(async () => undefined);
    const env = {
      ...baseEnv,
      AI_CACHE: { get: kvGet, put: kvPut } as unknown as AIEnv["AI_CACHE"],
    } as AIEnv;

    const result = await runTool(env, J1_PARAMS);

    expect(result).toEqual(cachedSummary);
    expect(mockListCabinets).not.toHaveBeenCalled();
    expect(kvGet).toHaveBeenCalledTimes(1);
    expect(kvGet.mock.calls[0][0]).toMatch(/^ai:tool:optimizeRackLayout:/);
  });

  it("should reject count above MAX_DESIGN_BATTERY_COUNT and a missing battery.weightKg", () => {
    const tools = createSpatialTools(baseEnv);
    const schema = (tools.optimizeRackLayout as { inputSchema?: unknown }).inputSchema as z.ZodType<unknown>;

    const overCount = schema.safeParse({
      ...J1_PARAMS,
      battery: { ...J1_PARAMS.battery, count: MAX_DESIGN_BATTERY_COUNT + 1 },
    });
    expect(overCount.success).toBe(false);

    const { weightKg: _omitted, ...batteryNoWeight } = J1_PARAMS.battery;
    const noWeight = schema.safeParse({ ...J1_PARAMS, battery: batteryNoWeight });
    expect(noWeight.success).toBe(false);
  });
});
