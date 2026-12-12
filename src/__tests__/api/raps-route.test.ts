/**
 * POST /api/v1/calculate/raps — route integration (EBATT-941 Sprint 5).
 *
 * Auth, the D1 binding, quota, the usage recorder and the catalogue reads are
 * mocked; `server-only` is stubbed and the REAL `sizeRaps` runs, so each case
 * exercises the route boundary AND the arithmetic (spec §5 Sprint 5 cases 1–6).
 * The catalogue path is driven through the route because `toLeadAcidProduct` is
 * module-private (a Next.js route may not export a helper).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { scheduleMock, recordMock } = vi.hoisted(() => ({
  scheduleMock: vi.fn(),
  recordMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/schedule-background", () => ({ scheduleBackground: scheduleMock }));
vi.mock("@/lib/usage/record", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/usage/record")>();
  return { ...actual, recordUsageEvent: recordMock };
});
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequestAllowAnon: vi.fn(),
}));
vi.mock("@/lib/quota/anon-calc-quota", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/quota/anon-calc-quota")>();
  return { ...actual, consumeAnonCalcQuota: vi.fn() };
});
vi.mock("@/lib/batteries/queries", () => ({ getBatteryById: vi.fn() }));
vi.mock("@/lib/batteries/visibility", () => ({
  batteryVisibilityForTenantId: vi.fn(),
}));

import { POST } from "@/app/api/v1/calculate/raps/route";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { consumeAnonCalcQuota } from "@/lib/quota/anon-calc-quota";
import { getBatteryById } from "@/lib/batteries/queries";
import { batteryVisibilityForTenantId } from "@/lib/batteries/visibility";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockQuota = consumeAnonCalcQuota as ReturnType<typeof vi.fn>;
const mockGetBattery = getBatteryById as ReturnType<typeof vi.fn>;
const mockVisibility = batteryVisibilityForTenantId as ReturnType<typeof vi.fn>;

const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };
const ANON_ID = "11111111-2222-4333-8444-555555555555";
const URL_ = "https://ebatt.ai/api/v1/calculate/raps";
const DESIGN_MARGIN_NOTE =
  "No design margin applied (ADR-078: none by default; enter designMargin to add one).";

interface RapsResult {
  methodVersion?: string;
  standard?: string;
  governedBy?: string;
  dailyEnergyWh?: number;
  headlineAh?: number;
  installedAh?: number;
  parallelStrings?: number | null;
  provisional?: string | null;
  checks?: {
    energyStorage?: { clauses?: string[]; requiredAh?: number };
    dailyDepth?: { requiredAh?: number };
  };
  factors?: { designMargin?: { value: number; source: string } };
  cycleLife?: { status?: string };
  working?: { designMarginNote?: string };
}

interface Envelope {
  success: boolean;
  result?: RapsResult;
  metadata?: { standard?: string };
  error?: { type: string; message?: string; details?: { issues?: Array<{ path: string }> } };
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

function anonAuth(): unknown {
  return {
    success: true,
    anon: true,
    tenant: TENANT,
    context: { authMethod: "anon", tenantId: "ebatt", anonId: ANON_ID },
  };
}

async function post(body: Record<string, unknown>): Promise<{ status: number; data: Envelope }> {
  const req = new NextRequest(URL_, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  const res = await POST(req);
  return { status: res.status, data: (await res.json()) as Envelope };
}

/** Await every scheduled promise so the recorder call is observable (EBATT-883 A1). */
async function settleScheduled(): Promise<void> {
  for (const call of scheduleMock.mock.calls) await call[0];
}

const leadAcidBody = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  chemistry: "vrla",
  systemVoltage: 48,
  temperature: 25,
  dailyLoad: [{ startMinute: 0, endMinute: 1440, watts: 1000 }],
  daysOfAutonomy: 3,
  maxDepthOfDischarge: 0.7,
  dailyDepthOfDischargeLimit: 0.2,
  ...overrides,
});

const fictionalLeadAcidBody = (overrides: Record<string, unknown> = {}): Record<string, unknown> =>
  leadAcidBody({
    dailyLoad: [
      { startMinute: 0, endMinute: 720, watts: 1000 },
      { startMinute: 720, endMinute: 1440, watts: 500 },
    ],
    temperatureDerate: 0.9,
    surgeDemand: { watts: 6000, seconds: 5 },
    leadAcidShortTimeRating: { amps: 200, seconds: 10 },
    cycleLife: {
      cycles: 1500,
      rateC: 0.5,
      temperatureC: 25,
      depthOfDischarge: 0.5,
      endOfHealthFraction: 0.8,
    },
    designLifeYears: 10,
    ...overrides,
  });

const lfpBody = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  chemistry: "lithium",
  systemVoltage: 48,
  temperature: 10,
  dailyLoad: [{ startMinute: 0, endMinute: 1440, watts: 500 }],
  daysOfAutonomy: 3,
  dailyDepthOfDischargeLimit: 0.4,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  dbStub = { prepare: vi.fn() };
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: dbStub } };
  mockAuth.mockResolvedValue(sessionAuth());
  mockQuota.mockResolvedValue({ allowed: true, used: 1, remaining: 2, limit: 3 });
  mockGetBattery.mockResolvedValue(null);
  mockVisibility.mockResolvedValue({ tenantId: "ebatt", scope: "tenant_plus_global" });
  recordMock.mockResolvedValue(undefined);
});

describe("POST /api/v1/calculate/raps — refusals and results", () => {
  it("case 1: lead-acid with no 100-hour figure is the exact 400 and carries no result", async () => {
    const { status, data } = await post(leadAcidBody());
    expect(status).toBe(400);
    expect(data.error?.type).toBe("validation_error");
    expect(data.error?.message).toBe("no 100-hour capacity: cycling duty cannot be sized");
    expect(data.result).toBeUndefined();
  });

  it("case 2: the LFP 500 W / 24 h body sizes by energy storage and stamps the defaults", async () => {
    const { status, data } = await post(lfpBody());
    expect(status).toBe(200);
    expect(data.result?.methodVersion).toBe("CYC-1");
    expect(data.result?.governedBy).toBe("energy-storage");
    expect(data.result?.checks?.energyStorage?.clauses).toEqual(
      expect.arrayContaining(["3.4.7.3", "3.4.7.6"]),
    );
    expect(data.result?.headlineAh).toBe(1172);
    expect(data.result?.provisional).toContain("no cold derate applied");
    expect(data.result?.working?.designMarginNote).toBe(DESIGN_MARGIN_NOTE);
    expect(mockGetBattery).not.toHaveBeenCalled();
  });

  it("case 3: a catalogue 100-hour row yields 2,400 Ah installed and 6 strings", async () => {
    mockGetBattery.mockResolvedValue({
      battery: {
        id: 7,
        chemistry: "VRLA",
        model_name: "Fixture",
        nominal_capacity_ah: 400,
        rating_basis: {
          capacity_rate_hours: 100,
          end_cell_voltage: 1.8,
          capacity_ref_temp_c: 25,
        },
      },
      discharge_rates: {},
    });

    const { status, data } = await post(fictionalLeadAcidBody({ batteryId: 7 }));
    expect(status).toBe(200);
    expect(data.result?.installedAh).toBe(2400);
    expect(data.result?.parallelStrings).toBe(6);
    expect(data.result?.governedBy).toBe("daily-depth");
    expect(mockVisibility).toHaveBeenCalledWith("ebatt", expect.anything());
    expect(mockGetBattery).toHaveBeenCalledWith(dbStub, expect.anything(), 7);
  });

  it("case 4: NMC is refused naming LFP only, and LFP is accepted", async () => {
    const nmc = await post(lfpBody({ lithium: { cellChemistry: "NMC" } }));
    expect(nmc.status).toBe(400);
    expect(nmc.data.error?.type).toBe("validation_error");
    expect(nmc.data.error?.message).toContain("LFP only");
    expect(nmc.data.result).toBeUndefined();

    const lfp = await post(lfpBody({ lithium: { cellChemistry: "LFP" } }));
    expect(lfp.status).toBe(200);
  });

  it("case 5: the envelope standard is CYC-1 and exactly one calc.raps event is scheduled", async () => {
    const { status, data } = await post(lfpBody());
    expect(status).toBe(200);
    expect(data.metadata?.standard).toBe("CYC-1 (AS/NZS 4509.2:2010)");

    await settleScheduled();
    expect(scheduleMock).toHaveBeenCalledTimes(1);
    expect(scheduleMock.mock.calls[0][1]).toBe("usage_event_schedule_failed");
    expect(recordMock).toHaveBeenCalledTimes(1);
    expect(recordMock.mock.calls[0][1]).toMatchObject({
      kind: "calc.raps",
      tenantId: "ebatt",
      userId: "user-42",
      synthetic: false,
    });
  });

  it("case 6: an anonymous caller past the raps allowance gets 429 with the scope's limit", async () => {
    mockAuth.mockResolvedValue(anonAuth());
    mockQuota.mockResolvedValue({ allowed: false, used: 4, remaining: 0, limit: 3 });

    const { status, data } = await post(lfpBody());
    expect(status).toBe(429);
    expect(data.error?.type).toBe("rate_limit_exceeded");
    expect(data.error?.message).toContain("3 calculations");
    expect(mockQuota).toHaveBeenCalledWith(dbStub, ANON_ID, "raps");
  });
});
