/**
 * EBATT-994 Sprint 2: POST /api/v1/user-batteries/confirm carries the save warnings.
 *
 * The route adds `warnings` to the success result only when `saveUserBatteries` pushed a line into
 * its out-parameter; the existing savedCount/batteryIds/extractionId fields keep their shape.
 * Auth and queries are mocked; the module-level rate limiter allows 10 confirmations per minute,
 * so each test uses a distinct userId.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockGetUserExtractionById = vi.fn();
const mockUpdateUserExtractionStatus = vi.fn();
const mockGetUserBatteryCount = vi.fn();
const mockSaveUserBatteries = vi.fn();
vi.mock("@/lib/user-batteries/queries", () => ({
  MAX_USER_BATTERIES: 50,
  getUserExtractionById: (...args: unknown[]) => mockGetUserExtractionById(...args),
  updateUserExtractionStatus: (...args: unknown[]) => mockUpdateUserExtractionStatus(...args),
  getUserBatteryCount: (...args: unknown[]) => mockGetUserBatteryCount(...args),
  saveUserBatteries: (...args: unknown[]) => mockSaveUserBatteries(...args),
}));

const mockDb = { prepare: vi.fn() };

function authSuccess(userId: string) {
  return {
    success: true,
    context: { userId },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function request(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/user-batteries/confirm", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

const VALID_BODY = {
  extractionId: "ext-1",
  manufacturer: "Acme Power",
  batteries: [
    {
      model_name: "FT-12-100",
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
    },
  ],
  dischargeRates: [
    { model_name: "FT-12-100", end_voltage_vpc: 1.75, duration_minutes: 600, amps: 19 },
  ],
};

let POST: (request: NextRequest) => Promise<Response>;

beforeEach(async () => {
  vi.clearAllMocks();
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: mockDb } };
  mockGetUserExtractionById.mockResolvedValue({ status: "review", r2_key: null });
  mockGetUserBatteryCount.mockResolvedValue(0);
  mockUpdateUserExtractionStatus.mockResolvedValue(undefined);
  mockDb.prepare.mockReturnValue({
    bind: vi.fn().mockReturnThis(),
    first: vi.fn().mockResolvedValue(null),
    run: vi.fn().mockResolvedValue({ success: true }),
  });
  const mod = await import("@/app/api/v1/user-batteries/confirm/route");
  POST = mod.POST;
});

describe("POST /api/v1/user-batteries/confirm — save warnings (EBATT-994)", () => {
  it("returns the warnings pushed by the library and keeps the existing fields", async () => {
    const warning =
      "Battery 'FT-12-100': Published discharge data implies up to 190.0 Ah from a 100 Ah battery (1.90× rated) at 600 min. The likely cause is the datasheet's watts per cell stored in the amps column; the battery was saved anyway.";
    mockAuth.mockResolvedValue(authSuccess("route-user-warn"));
    mockSaveUserBatteries.mockImplementation((...args: unknown[]) => {
      (args[7] as string[]).push(warning);
      return Promise.resolve(["b1"]);
    });

    const response = await POST(request(VALID_BODY));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.warnings).toEqual([warning]);
    expect(body.result.savedCount).toBe(1);
    expect(body.result.batteryIds).toEqual(["b1"]);
    expect(body.result.extractionId).toBe("ext-1");
    expect(mockSaveUserBatteries).toHaveBeenCalledTimes(1);
  });

  it("omits the warnings property when the library pushed nothing", async () => {
    mockAuth.mockResolvedValue(authSuccess("route-user-clean"));
    mockSaveUserBatteries.mockResolvedValue(["b1"]);

    const response = await POST(request(VALID_BODY));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.result).not.toHaveProperty("warnings");
    expect(body.result.savedCount).toBe(1);
    expect(body.result.batteryIds).toEqual(["b1"]);
    expect(body.result.extractionId).toBe("ext-1");
  });
});
