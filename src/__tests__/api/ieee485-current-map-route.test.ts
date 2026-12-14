/**
 * POST /api/v1/calculate/ieee485 — the stored current map through the route
 * (EBATT-977 Sprint 3 / SPEC §4.4, §5 S3 cases 7–8).
 *
 * The real engine runs through an `importOriginal` spy, so these cases exercise
 * both the route's map read and the walk's arithmetic: the 11th positional
 * argument carries `currentMap` only for a visible lithium battery with a
 * non-empty stored map.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequestAllowAnon: vi.fn() }));
vi.mock("@/lib/quota/anon-calc-quota", () => ({
  consumeAnonCalcQuota: vi.fn(),
  ANON_CALC_FREE_USES: 3,
}));
vi.mock("@/lib/calculations/server/engine-ieee485", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/calculations/server/engine-ieee485")>();
  return { ...actual, calculateIEEE485BatterySize: vi.fn(actual.calculateIEEE485BatterySize) };
});
vi.mock("@/lib/batteries/queries", () => ({ getBatteryById: vi.fn() }));
vi.mock("@/lib/batteries/visibility", () => ({
  batteryVisibilityForTenantId: vi.fn(async (tenantId: string) => ({
    tenantId,
    scope: "tenant_plus_global",
  })),
}));
vi.mock("@/lib/batteries/current-map-read", () => ({ getBatteryCurrentMap: vi.fn() }));

import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { getBatteryById } from "@/lib/batteries/queries";
import { getBatteryCurrentMap } from "@/lib/batteries/current-map-read";
import type { CurrentMapCell } from "@/lib/batteries/current-map-schemas";
import type { IEEE485LithiumSizing } from "@/lib/calculations/shared/ieee485-lithium-result";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockEngine = calculateIEEE485BatterySize as unknown as ReturnType<typeof vi.fn>;
const mockGetBatteryById = getBatteryById as ReturnType<typeof vi.fn>;
const mockGetBatteryCurrentMap = getBatteryCurrentMap as unknown as ReturnType<typeof vi.fn>;

const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };
const URL_ = "https://ebatt.ai/api/v1/calculate/ieee485";
const BATTERY_ID = 977230;

const FULL_CELLS: CurrentMapCell[] = [
  { temperature_c: 0, state_of_charge_pct: 20, continuous_a: 30, short_time_a: null, short_time_seconds: null },
  { temperature_c: 0, state_of_charge_pct: 80, continuous_a: 100, short_time_a: null, short_time_seconds: null },
];

/** SPEC §4.8: 10 A × 9 h then 60 A × 10 min at 48 V on 15 cells. */
const BODY = {
  loads: [
    { id: 1, type: "dc", power: 0.48, current: 10, startTime: 0, endTime: 540, duration: 540, powerFactor: 1, inverterEfficiency: 1, description: "RA-977 base" },
    { id: 2, type: "dc", power: 2.88, current: 60, startTime: 540, endTime: 550, duration: 10, powerFactor: 1, inverterEfficiency: 1, description: "RA-977 peak" },
  ],
  batteryType: "lithium",
  systemVoltage: 48,
  temperature: 0,
  designMargin: 1.1,
  lithium: { cellsInSeries: 15 },
};

interface CalcResult {
  requiredCellCapacity?: number;
  lithiumSizing?: IEEE485LithiumSizing;
}

interface Envelope {
  success: boolean;
  result?: CalcResult;
  error?: { type: string };
}

interface BatteryFixture {
  battery: { model_name: string; nominal_capacity_ah: number };
  discharge_rates: Record<string, unknown>;
}

const BATTERY: BatteryFixture = {
  battery: { model_name: "RA977-LFP-100", nominal_capacity_ah: 100 },
  discharge_rates: {},
};

let dbStub: { prepare: ReturnType<typeof vi.fn> };

function sessionAuth(): unknown {
  return {
    success: true,
    anon: false,
    tenant: TENANT,
    context: { authMethod: "session", userId: "user-42", email: "u@e.com", tenantId: "ebatt", role: "user", rateLimitTier: "free" },
  };
}

async function post(body: Record<string, unknown>): Promise<{ status: number; data: Envelope }> {
  const { POST } = await import("@/app/api/v1/calculate/ieee485/route");
  const req = new NextRequest(URL_, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  const res = await POST(req);
  return { status: res.status, data: (await res.json()) as Envelope };
}

/** The 11th positional argument (`engine-ieee485.ts:764`) of the last engine call. */
function eleventhArg(): Record<string, unknown> | undefined {
  const call = mockEngine.mock.calls.at(-1);
  return call?.[10] as Record<string, unknown> | undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
  dbStub = { prepare: vi.fn() };
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: dbStub } };
  mockAuth.mockResolvedValue(sessionAuth());
  mockGetBatteryById.mockResolvedValue(BATTERY);
  mockGetBatteryCurrentMap.mockResolvedValue([]);
});

describe("POST ieee485 — the current map is read for a visible lithium battery", () => {
  it("should forward the stored map and return the 300 Ah map block", async () => {
    mockGetBatteryCurrentMap.mockResolvedValueOnce(FULL_CELLS);
    const { status, data } = await post({ ...BODY, batteryId: BATTERY_ID });
    expect(status).toBe(200);
    expect(mockGetBatteryCurrentMap).toHaveBeenCalledTimes(1);
    expect(mockGetBatteryCurrentMap).toHaveBeenCalledWith(dbStub, BATTERY_ID);
    const query = eleventhArg();
    expect(query?.currentMap).toEqual({ cells: FULL_CELLS, moduleAh: 100 });
    const sizing = data.result?.lithiumSizing;
    expect(sizing?.currentMap?.status).toBe("applied");
    expect(sizing?.currentMap?.requiredAh).toBeCloseTo(300, 6);
    expect(sizing?.currentMap?.governed).toBe(true);
    expect(sizing?.currentMap?.modulesRequired).toBe(3);
    expect(sizing?.governedBy).toBe("current");
    expect(sizing?.racks.racksRequired).toBe(3);
    expect(sizing?.racks.racksInstalled).toBe(4);
  });
});

describe("POST ieee485 — every other path carries no map", () => {
  it("should omit the map block when the store returns no cells", async () => {
    mockGetBatteryCurrentMap.mockResolvedValueOnce([]);
    const { status, data } = await post({ ...BODY, batteryId: BATTERY_ID });
    expect(status).toBe(200);
    expect(mockGetBatteryCurrentMap).toHaveBeenCalledTimes(1);
    expect("currentMap" in (eleventhArg() ?? {})).toBe(false);
    expect(data.result?.lithiumSizing?.currentMap).toBeUndefined();
    expect(data.result?.lithiumSizing?.ratedAhOneDecimal).toBe(144.7);
    expect(data.result?.lithiumSizing?.headlineAh).toBe(145);
    expect(data.result?.lithiumSizing?.governedBy).toBe("ampere-hours");
    expect(data.result?.lithiumSizing?.racks.racksRequired).toBe(2);
    expect(data.result?.lithiumSizing?.racks.racksInstalled).toBe(3);
    expect(data.result?.lithiumSizing?.provisional).toContain("no cold derate applied");
  });

  it("should not read the map when the battery is a miss", async () => {
    mockGetBatteryById.mockResolvedValueOnce(null);
    const { status, data } = await post({ ...BODY, batteryId: BATTERY_ID });
    expect(status).toBe(200);
    expect(mockGetBatteryCurrentMap).not.toHaveBeenCalled();
    expect(data.result?.lithiumSizing?.currentMap).toBeUndefined();
  });

  it("should not read the map for a non-lithium chemistry", async () => {
    const { lithium: _lithium, ...withoutLithium } = BODY;
    const { status, data } = await post({
      ...withoutLithium,
      batteryType: "vrla",
      designMargin: 1.15,
      batteryId: BATTERY_ID,
    });
    expect(status).toBe(200);
    expect(mockGetBatteryCurrentMap).not.toHaveBeenCalled();
    expect(eleventhArg()).toBeUndefined();
    expect(data.result?.lithiumSizing).toBeUndefined();
  });

  it("should not read the map when no batteryId is sent", async () => {
    const { status, data } = await post(BODY);
    expect(status).toBe(200);
    expect(mockGetBatteryById).not.toHaveBeenCalled();
    expect(mockGetBatteryCurrentMap).not.toHaveBeenCalled();
    expect(eleventhArg()).not.toHaveProperty("currentMap");
    expect(data.result?.lithiumSizing?.currentMap).toBeUndefined();
  });
});
