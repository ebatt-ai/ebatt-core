/**
 * POST /api/v1/calculate/ieee485 — LFP-1 route integration (EBATT-912 Sprint 5).
 *
 * The real engine runs through the route: auth, quota and the D1 binding are
 * mocked, and the engine module is an `importOriginal` spy that delegates to the
 * real function (the `equipment-racks-optimize.route.test.ts:33` idiom), so the
 * cases exercise the arithmetic AND the route's 11th and 12th positional
 * arguments (engine-ieee485.ts:824, :832). The route resolves the per-chemistry
 * margin, so a lithium body that sends none must come back at 1.10 with a
 * "default" source.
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

import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockEngine = calculateIEEE485BatterySize as unknown as ReturnType<typeof vi.fn>;

const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };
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

function dcLoad(id: number, powerKw: number, startTime: number, endTime: number): Load {
  return {
    id, type: "dc", power: powerKw, current: 0, startTime, endTime,
    duration: endTime - startTime, powerFactor: 1, inverterEfficiency: 1,
    description: `Load ${id}`,
  };
}

const ROW1: Load[] = [dcLoad(1, 2, 0, 480), dcLoad(2, 0.12, 480, 481)];
const ROW2: Load[] = [dcLoad(1, 2.304, 0, 480), dcLoad(2, 13.824, 480, 481)];
const ROW3: Load[] = [dcLoad(1, 1.44, 0, 240)];
const ROW4: Load[] = [dcLoad(1, 4.8, 0, 30)];
const ROW5: Load[] = [dcLoad(1, 9.6, 0, 15)];
const ROW6: Load[] = [dcLoad(1, 1.152, 0, 60), dcLoad(2, 34.56, 60, 61)];

interface LithiumOptions {
  cellsInSeries?: number;
  coldCapacityFraction?: number;
  lowChargeContinuousC?: number;
  cellChemistry?: string;
  maxDischargeTemperature?: number;
}

interface Body {
  loads: Load[];
  batteryType: "lithium" | "vrla";
  systemVoltage: number;
  temperature?: number;
  designMargin?: number;
  agingFactor?: number;
  minOperatingVoltage?: number;
  cableVoltageDrop?: number;
  lithium?: LithiumOptions;
}

function lithiumBody(loads: Load[], systemVoltage: number, lithium: LithiumOptions, extra: Partial<Body> = {}): Body {
  return { loads, batteryType: "lithium", systemVoltage, temperature: 25, lithium, ...extra };
}

interface CalcResult {
  requiredCellCapacity?: number;
  designMargin?: number;
  warnings?: string[];
  lithiumSizing?: {
    methodVersion?: string;
    governedBy?: string;
    ratedAhOneDecimal?: number;
    provisional?: string | null;
    racks?: { racksRequired?: number; racksInstalled?: number };
    factors?: {
      designMargin?: { value?: number; source?: string };
      cellChemistry?: { value?: string; source?: string };
      maxDischargeTemperature?: { value?: number; source?: string };
    };
  };
}

interface Envelope {
  success: boolean;
  result?: CalcResult;
  metadata?: { standard?: string };
  error?: { type: string; message?: string; details?: { issues?: Array<{ path: string }> } };
}

let dbStub: { prepare: ReturnType<typeof vi.fn> };

function sessionAuth(): unknown {
  return {
    success: true, anon: false, tenant: TENANT,
    context: { authMethod: "session", userId: "user-42", email: "u@e.com", tenantId: "ebatt", role: "user", rateLimitTier: "free" },
  };
}

async function post(body: Body | Record<string, unknown>): Promise<{ status: number; data: Envelope }> {
  const { POST } = await import("@/app/api/v1/calculate/ieee485/route");
  const req = new NextRequest(URL_, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  const res = await POST(req);
  return { status: res.status, data: (await res.json()) as Envelope };
}

beforeEach(() => {
  vi.clearAllMocks();
  dbStub = { prepare: vi.fn() };
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: dbStub } };
  mockAuth.mockResolvedValue(sessionAuth());
});

describe("POST ieee485 — LFP-1 margins resolved by the route", () => {
  it("no margin, lithium row 1: 1.10 with source default and 483 Ah", async () => {
    const { status, data } = await post(lithiumBody(ROW1, 48, { cellsInSeries: 15 }));
    expect(status).toBe(200);
    expect(data.result?.requiredCellCapacity).toBe(483);
    expect(data.result?.designMargin).toBe(1.1);
    expect(data.result?.lithiumSizing?.factors?.designMargin).toEqual({ value: 0.1, source: "default" });
    expect(data.metadata?.standard).toBe("LFP-2 (eBatt method, ADR-077)");
  });

  it("no margin, VRLA row 1: 1.15 and the frozen 480 Ah", async () => {
    const { status, data } = await post({ loads: ROW1, batteryType: "vrla", systemVoltage: 48, temperature: 25 });
    expect(status).toBe(200);
    expect(data.result?.requiredCellCapacity).toBe(480);
    expect(data.result?.designMargin).toBe(1.15);
    expect("lithiumSizing" in (data.result ?? {})).toBe(false);
    expect(data.metadata?.standard).toBe("IEEE 485-2020");
  });

  it("designMargin 1.15, lithium row 1: 1.15 with source entered and 505 Ah", async () => {
    const { status, data } = await post(
      lithiumBody(ROW1, 48, { cellsInSeries: 15 }, { designMargin: 1.15 }),
    );
    expect(status).toBe(200);
    expect(data.result?.requiredCellCapacity).toBe(505);
    expect(data.result?.designMargin).toBe(1.15);
    expect(data.result?.lithiumSizing?.factors?.designMargin).toEqual({ value: 0.15, source: "entered" });
  });
});

interface RowCase {
  label: string;
  loads: Load[];
  voltage: number;
  lithium: LithiumOptions;
  temperature?: number;
  headline: number;
  governedBy: string;
  racksRequired: number;
  racksInstalled: number;
}

const ROWS: RowCase[] = [
  { label: "row-1", loads: ROW1, voltage: 48, lithium: { cellsInSeries: 15 }, headline: 483, governedBy: "ampere-hours", racksRequired: 5, racksInstalled: 6 },
  { label: "row-2", loads: ROW2, voltage: 115.2, lithium: { cellsInSeries: 36 }, headline: 235, governedBy: "ampere-hours", racksRequired: 3, racksInstalled: 4 },
  { label: "row-3", loads: ROW3, voltage: 48, lithium: { cellsInSeries: 15 }, headline: 174, governedBy: "ampere-hours", racksRequired: 2, racksInstalled: 3 },
  { label: "row-4", loads: ROW4, voltage: 48, lithium: { cellsInSeries: 15 }, headline: 110, governedBy: "current", racksRequired: 2, racksInstalled: 3 },
  { label: "row-5", loads: ROW5, voltage: 48, lithium: { cellsInSeries: 15 }, headline: 220, governedBy: "current", racksRequired: 3, racksInstalled: 4 },
  { label: "row-6", loads: ROW6, voltage: 115.2, lithium: { cellsInSeries: 36 }, headline: 330, governedBy: "current", racksRequired: 4, racksInstalled: 5 },
  { label: "row-2-low-charge", loads: ROW2, voltage: 115.2, lithium: { cellsInSeries: 36, lowChargeContinuousC: 0.3 }, headline: 290, governedBy: "low-charge", racksRequired: 3, racksInstalled: 4 },
  { label: "row-2-5c-no-cold", loads: ROW2, voltage: 115.2, lithium: { cellsInSeries: 36 }, temperature: 5, headline: 235, governedBy: "ampere-hours", racksRequired: 3, racksInstalled: 4 },
  { label: "row-2-5c-70", loads: ROW2, voltage: 115.2, lithium: { cellsInSeries: 36, coldCapacityFraction: 0.7 }, temperature: 5, headline: 335, governedBy: "ampere-hours", racksRequired: 4, racksInstalled: 5 },
  { label: "row-2-5c-100", loads: ROW2, voltage: 115.2, lithium: { cellsInSeries: 36, coldCapacityFraction: 1 }, temperature: 5, headline: 235, governedBy: "ampere-hours", racksRequired: 3, racksInstalled: 4 },
  { label: "row-1-16cell", loads: ROW1, voltage: 51.2, lithium: { cellsInSeries: 16 }, headline: 453, governedBy: "ampere-hours", racksRequired: 5, racksInstalled: 6 },
];

describe("POST ieee485 — the eleven LFP-1 cases through the real engine", () => {
  it.each(ROWS)(
    "$label with no margin -> $headline Ah, $governedBy, racks $racksRequired / $racksInstalled",
    async ({ label, loads, voltage, lithium, temperature, headline, governedBy, racksRequired, racksInstalled }) => {
      const { status, data } = await post(
        lithiumBody(loads, voltage, lithium, temperature === undefined ? {} : { temperature }),
      );
      expect(status, label).toBe(200);
      expect(data.result?.requiredCellCapacity, label).toBe(headline);
      expect(data.result?.lithiumSizing?.governedBy, label).toBe(governedBy);
      expect(data.result?.lithiumSizing?.racks?.racksRequired, label).toBe(racksRequired);
      expect(data.result?.lithiumSizing?.racks?.racksInstalled, label).toBe(racksInstalled);
    },
  );

  it("row-2 at 5 °C with no cold figure stamps both provisional sentences", async () => {
    const { data } = await post(lithiumBody(ROW2, 115.2, { cellsInSeries: 36 }, { temperature: 5 }));
    expect(data.result?.lithiumSizing?.ratedAhOneDecimal).toBe(234.5);
    expect(data.result?.lithiumSizing?.provisional).toBe(
      "no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
    );
  });
});

describe("POST ieee485 — the four refusals are 400 validation_error", () => {
  const LOAD = dcLoad(1, 2, 0, 480);
  const base = { loads: [LOAD], temperature: 25, systemVoltage: 48 };

  it.each<[string, Record<string, unknown>, string]>([
    ["lithium on VRLA", { ...base, batteryType: "vrla", lithium: { cellsInSeries: 15 } }, "lithium"],
    ["agingFactor beside endOfLifeFraction", { ...base, batteryType: "lithium", agingFactor: 1.25, lithium: { endOfLifeFraction: 0.8 } }, "agingFactor"],
    ["temperature below the floor", { ...base, batteryType: "lithium", temperature: -25 }, "temperature"],
    ["minOperatingVoltage not above cable drop", { ...base, batteryType: "lithium", minOperatingVoltage: 2, cableVoltageDrop: 2 }, "minOperatingVoltage"],
  ])("refuses %s", async (_label, body, path) => {
    const { status, data } = await post(body);
    expect(status).toBe(400);
    expect(data.error?.type).toBe("validation_error");
    expect(data.error?.details?.issues?.map((i) => i.path)).toContain(path);
  });
});

describe("POST ieee485 — the 11th and 12th positional arguments", () => {
  it("is the lithium query with source default, the first ten args are unchanged, and the plate type is undefined", async () => {
    await post(lithiumBody(ROW6, 115.2, { cellsInSeries: 36 }));
    const args = mockEngine.mock.calls.at(-1)!;
    expect(args).toHaveLength(12);
    expect(args[0]).toEqual(ROW6);
    expect(args[1]).toBe("lithium");
    expect(args[2]).toBe(25);
    expect(args[3]).toBe(1.1);
    expect(args[4]).toBe(115.2);
    expect(args[5]).toBeUndefined();
    expect(args[6]).toEqual({
      endOfDischargeVoltage: undefined,
      equalizeVoltage: undefined,
      minOperatingVoltage: undefined,
      maxChargeVoltage: undefined,
      cableVoltageDrop: 0,
    });
    expect(args[7]).toBe("unknown");
    expect(args[8]).toBe("no-model");
    expect(args[9]).toBeUndefined();
    expect(args[10]).toEqual({ cellsInSeries: 36, designMarginSource: "default" });
    expect(args[11]).toBeUndefined();
  });

  it("marks an entered margin as source entered", async () => {
    await post(lithiumBody(ROW1, 48, { cellsInSeries: 15 }, { designMargin: 1.15 }));
    expect(mockEngine.mock.calls.at(-1)![10]).toEqual({ cellsInSeries: 15, designMarginSource: "entered" });
  });

  it("is undefined for VRLA", async () => {
    await post({ loads: ROW1, batteryType: "vrla", systemVoltage: 48, temperature: 25 });
    expect(mockEngine.mock.calls.at(-1)![10]).toBeUndefined();
  });
});

describe("POST ieee485 — cell chemistry (Sprint 5)", () => {
  const body = (cellChemistry?: string) =>
    lithiumBody(ROW3, 48, cellChemistry === undefined ? { cellsInSeries: 15 } : { cellsInSeries: 15, cellChemistry });

  it("refuses NMC with a 400 validation_error naming LFP-2 and returns no result", async () => {
    const { status, data } = await post(body("NMC"));
    expect(status).toBe(400);
    expect(data.error?.type).toBe("validation_error");
    expect(data.error?.message).toMatch(/not sized by LFP-2/);
    expect(data.error?.message).toMatch(/LFP only/);
    expect(data.result).toBeUndefined();
  });

  it("accepts LFP and discloses an entered factor", async () => {
    const { status, data } = await post(body("LFP"));
    expect(status).toBe(200);
    expect(data.result?.lithiumSizing?.factors?.cellChemistry).toEqual({
      value: "LFP",
      source: "entered",
    });
  });

  it("accepts LiFePO4 as the same entered factor", async () => {
    const { status, data } = await post(body("LiFePO4"));
    expect(status).toBe(200);
    expect(data.result?.lithiumSizing?.factors?.cellChemistry).toEqual({
      value: "LFP",
      source: "entered",
    });
  });

  it("discloses the default LFP chemistry when the body declares none", async () => {
    const { status, data } = await post(body());
    expect(status).toBe(200);
    expect(data.result?.lithiumSizing?.factors?.cellChemistry).toEqual({
      value: "LFP",
      source: "default",
    });
  });
});

describe("POST ieee485 — Sprint 6 LFP-2", () => {
  it("refuses 56 °C with no ceiling and names the 55 °C default", async () => {
    const { status, data } = await post(
      lithiumBody(ROW1, 48, { cellsInSeries: 15 }, { temperature: 56 }),
    );
    expect(status).toBe(400);
    expect(data.error?.type).toBe("validation_error");
    expect(data.error?.message).toMatch(/maximum discharge temperature/);
    expect(data.error?.message).toMatch(/55/);
    expect(data.result).toBeUndefined();
  });

  it("sizes 54 °C against the default ceiling and discloses it", async () => {
    const { status, data } = await post(
      lithiumBody(ROW1, 48, { cellsInSeries: 15 }, { temperature: 54 }),
    );
    expect(status).toBe(200);
    expect(data.result?.lithiumSizing?.factors?.maxDischargeTemperature).toEqual({
      value: 55,
      source: "default",
    });
  });

  it("sizes 56 °C when a 60 °C ceiling is entered", async () => {
    const { status, data } = await post(
      lithiumBody(
        ROW1,
        48,
        { cellsInSeries: 15, maxDischargeTemperature: 60 },
        { temperature: 56 },
      ),
    );
    expect(status).toBe(200);
    expect(data.result?.lithiumSizing?.factors?.maxDischargeTemperature).toEqual({
      value: 60,
      source: "entered",
    });
  });

  it("stamps a 25 °C body without a rating as LFP-2 with the default-current stamp", async () => {
    const { status, data } = await post(lithiumBody(ROW1, 48, { cellsInSeries: 15 }));
    expect(status).toBe(200);
    expect(data.result?.lithiumSizing?.methodVersion).toBe("LFP-2");
    expect(data.result?.lithiumSizing?.provisional).toBe(
      "continuous current rating not entered; 1 C assumed",
    );
  });
});
