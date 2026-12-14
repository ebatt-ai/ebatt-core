/**
 * POST /api/v1/calculate/ieee485 — NiCd derating wiring (EBATT-964 Sprint 5).
 *
 * The REAL engine runs through the route: auth, quota, tenant visibility and the
 * battery read are mocked, and the engine module is an `importOriginal`
 * spy-delegate (the `ieee485-lfp-route.test.ts:20` idiom), so these cases
 * exercise the 12th positional `nicadPlateType` argument and the
 * `NicadSizingInputError` → 400 arm with the actual arithmetic.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({
    id,
    catalogScope: "tenant_plus_global",
  })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequestAllowAnon: vi.fn(),
}));
vi.mock("@/lib/quota/anon-calc-quota", () => ({
  consumeAnonCalcQuota: vi.fn(),
  ANON_CALC_FREE_USES: 3,
}));
vi.mock("@/lib/batteries/queries", () => ({ getBatteryById: vi.fn() }));
vi.mock("@/lib/calculations/server/engine-ieee485", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/calculations/server/engine-ieee485")
    >();
  return {
    ...actual,
    calculateIEEE485BatterySize: vi.fn(actual.calculateIEEE485BatterySize),
  };
});

import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { getBatteryById } from "@/lib/batteries/queries";
import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockGetBatteryById = getBatteryById as ReturnType<typeof vi.fn>;
const mockEngine = calculateIEEE485BatterySize as unknown as ReturnType<
  typeof vi.fn
>;

const TENANT = {
  id: "ebatt",
  domain: "ebatt.ai",
  corsOrigin: "https://ebatt.ai",
};
const URL_ = "https://ebatt.ai/api/v1/calculate/ieee485";

interface Load {
  id: number;
  type: "dc";
  power: number;
  current: number;
  startTime: number;
  endTime: number;
  duration: number;
  powerFactor: number;
  inverterEfficiency: number;
  description: string;
}

function dcLoad(
  id: number,
  powerKw: number,
  startTime: number,
  endTime: number,
): Load {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Load ${id}`,
  };
}

function nicadBody(
  loads: Load[],
  temperature: number,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    loads,
    batteryType: "nicad",
    temperature,
    designMargin: 1.15,
    systemVoltage: 48,
    ...extra,
  };
}

interface Envelope {
  success: boolean;
  result?: {
    temperatureFactor?: number;
    complianceNotes?: string[];
    warnings?: string[];
    capacityRatingBasis?: { refTempC?: number };
  };
  error?: { type?: string; message?: string };
}

let dbStub: { prepare: ReturnType<typeof vi.fn> };

function sessionAuth(): unknown {
  return {
    success: true,
    anon: false,
    tenant: TENANT,
    context: {
      authMethod: "session",
      userId: "user-42",
      email: "u@e.com",
      tenantId: "ebatt",
      role: "user",
      rateLimitTier: "free",
    },
  };
}

async function post(
  body: Record<string, unknown>,
): Promise<{ status: number; data: Envelope }> {
  const { POST } = await import("@/app/api/v1/calculate/ieee485/route");
  const req = new NextRequest(URL_, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  const res = await POST(req);
  return { status: res.status, data: (await res.json()) as Envelope };
}

/** A battery row shaped like `queries.ts`'s SELECT + `mapBatteryRow` output. */
function batteryRow(
  modelName: string,
  productRange: string | null,
): { battery: Record<string, unknown>; discharge_rates: Record<string, never> } {
  return {
    battery: {
      id: 964,
      manufacturer: "EverExceed",
      model_name: modelName,
      product_range: productRange,
      chemistry: "NiCd",
      nominal_voltage: 1.2,
      cell_count: 1,
      nominal_capacity_ah: 100,
      design_life_years: 20,
      review_status: "approved",
      capacity_rate_hours: 5,
      end_cell_voltage: 1,
      capacity_ref_temp_c: 20,
    },
    discharge_rates: {},
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  dbStub = { prepare: vi.fn() };
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: dbStub },
  };
  mockAuth.mockResolvedValue(sessionAuth());
  mockGetBatteryById.mockResolvedValue(null);
});

describe("POST ieee485 — NiCd refusals are 400 validation_error", () => {
  it("refuses -25 °C naming the special electrolyte", async () => {
    const { status, data } = await post(nicadBody([dcLoad(1, 0.5, 0, 60)], -25));
    expect(status).toBe(400);
    expect(data.error?.type).toBe("validation_error");
    expect(data.error?.message).toMatch(/special electrolyte/);
    expect(data.result).toBeUndefined();
  });

  it("refuses a sintered GNC cell at 10 °C and accepts it at 25 °C", async () => {
    mockGetBatteryById.mockResolvedValue(batteryRow("GNC10", "GNC Series"));
    const cold = await post(
      nicadBody([dcLoad(1, 0.5, 0, 60)], 10, { batteryId: 964 }),
    );
    expect(cold.status).toBe(400);
    expect(cold.data.error?.type).toBe("validation_error");
    expect(cold.data.error?.message).toMatch(/sintered plate/);

    const warm = await post(
      nicadBody([dcLoad(1, 0.5, 0, 60)], 25, { batteryId: 964 }),
    );
    expect(warm.status).toBe(200);
    expect(warm.data.result?.capacityRatingBasis?.refTempC).toBe(20);
  });
});

describe("POST ieee485 — the 12th positional plate type", () => {
  it("passes undefined with no batteryId", async () => {
    const { status } = await post(nicadBody([dcLoad(1, 0.5, 0, 60)], 25));
    expect(status).toBe(200);
    const args = mockEngine.mock.calls.at(-1)!;
    expect(args).toHaveLength(12);
    expect(args[11]).toBeUndefined();
  });

  it("passes L for an EverExceed EBL Range row", async () => {
    mockGetBatteryById.mockResolvedValue(batteryRow("EBL10", "EBL Range"));
    const { status } = await post(
      nicadBody([dcLoad(1, 0.5, 0, 60)], 25, { batteryId: 964 }),
    );
    expect(status).toBe(200);
    expect(mockEngine.mock.calls.at(-1)![11]).toBe("L");
  });

  it("passes undefined for a VRLA body", async () => {
    const { status } = await post({
      loads: [dcLoad(1, 0.5, 0, 60)],
      batteryType: "vrla",
      temperature: 25,
      designMargin: 1.15,
      systemVoltage: 48,
    });
    expect(status).toBe(200);
    expect(mockEngine.mock.calls.at(-1)![11]).toBeUndefined();
  });
});

describe("POST ieee485 — EBL10 at -10 °C yields 1.515 with the source note", () => {
  it("sizes through the real engine and names the Saft source", async () => {
    mockGetBatteryById.mockResolvedValue(batteryRow("EBL10", "EBL Range"));
    const { status, data } = await post(
      nicadBody([dcLoad(1, 0.5, 0, 60)], -10, { batteryId: 964 }),
    );
    expect(status).toBe(200);
    expect(
      Math.abs((data.result?.temperatureFactor ?? 0) - 1 / 0.66),
    ).toBeLessThan(1e-9);
    const notes = (data.result?.complianceNotes ?? []).join("\n");
    expect(notes).toContain("Provisional temperature derating by discharge time");
    expect(notes).toContain("L-type pocket plate cells");
    expect(notes).not.toContain("IEEE Std 485");
    expect(notes).not.toContain("IEEE 485 Table 1");
  });
});
