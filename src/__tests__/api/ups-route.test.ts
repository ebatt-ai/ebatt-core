/**
 * POST /api/v1/calculate/ups — route integration (EBATT-943 Sprint 5).
 *
 * Auth, the D1 binding, quota, the usage recorder, visibility and the catalogue
 * entry are mocked; `server-only` is stubbed and the REAL `UpsSizingInputError`
 * class is kept through `importOriginal`, so each case exercises the route
 * boundary (spec §5 Sprint 5 cases 1–7, plus T1: the anon headers survive a
 * domain 400).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { scheduleMock, recordMock, sizeMock } = vi.hoisted(() => ({
  scheduleMock: vi.fn(),
  recordMock: vi.fn(),
  sizeMock: vi.fn(),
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
vi.mock("@/lib/batteries/visibility", () => ({
  batteryVisibilityForTenantId: vi.fn(),
}));
vi.mock("@/lib/calculations/server/ups/sizing-from-catalogue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/calculations/server/ups/sizing-from-catalogue")>();
  return { ...actual, sizeUpsFromCatalogue: sizeMock };
});

import { POST } from "@/app/api/v1/calculate/ups/route";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { consumeAnonCalcQuota } from "@/lib/quota/anon-calc-quota";
import { batteryVisibilityForTenantId } from "@/lib/batteries/visibility";
import { UpsSizingInputError } from "@/lib/calculations/server/ups/sizing-from-catalogue";
import type { UpsSizingResult } from "@/lib/calculations/shared/ups-sizing-types";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockQuota = consumeAnonCalcQuota as ReturnType<typeof vi.fn>;
const mockVisibility = batteryVisibilityForTenantId as ReturnType<typeof vi.fn>;

const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };
const ANON_ID = "11111111-2222-4333-8444-555555555555";
const ANON_COOKIE =
  "ebatt_anon_sid=33333333-4444-4555-8666-777777777777; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000";
const URL_ = "https://ebatt.ai/api/v1/calculate/ups";
const VISIBILITY = { tenantId: "ebatt", scope: "tenant_plus_global" };

const RESULT: UpsSizingResult = {
  methodVersion: "UPS-1",
  duty: { loadKw: 6, durationMinutes: 120, endVoltageV: 46 },
  modules: 4,
  tableEntry: {
    durationMinutes: 120,
    endVoltageV: 46,
    valueW: 2400,
    temperatureC: 25,
    lifeBasis: "BOL",
  },
  modulePowerAtEndOfLifeW: 1920,
  factors: {
    designMargin: { value: 1.1, source: "default" },
    endOfLifeFraction: { value: 0.8, source: "default" },
  },
  temperatureBasis: {
    designTemperatureC: 25,
    tableTemperatureC: 25,
    dischargeWindowMinC: -10,
    dischargeWindowMaxC: 55,
    windowCheck: "ok",
  },
  provisional:
    "provisional: end-of-life power estimated from the beginning-of-life table and the end-of-life fraction",
};

const VALID_BODY = {
  batteryId: 1,
  loadKw: 6,
  durationMinutes: 120,
  endVoltageV: 46,
};

interface Envelope {
  success: boolean;
  result?: UpsSizingResult;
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
    anonCookieToSet: ANON_COOKIE,
  };
}

async function post(
  body: Record<string, unknown>,
): Promise<{ status: number; data: Envelope; headers: Headers }> {
  const req = new NextRequest(URL_, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  const res = await POST(req);
  return { status: res.status, data: (await res.json()) as Envelope, headers: res.headers };
}

/** Await every scheduled promise so the recorder call is observable (EBATT-883 A1). */
async function settleScheduled(): Promise<void> {
  for (const call of scheduleMock.mock.calls) await call[0];
}

function expectAnonHeaders(headers: Headers): void {
  expect(headers.get("Set-Cookie")).toBe(ANON_COOKIE);
  expect(headers.get("X-Anon-Quota-Limit")).toBe("3");
  expect(headers.get("X-Anon-Quota-Remaining")).toBe("2");
}

beforeEach(() => {
  vi.clearAllMocks();
  dbStub = { prepare: vi.fn() };
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: dbStub } };
  mockAuth.mockResolvedValue(sessionAuth());
  mockQuota.mockResolvedValue({ allowed: true, used: 1, remaining: 2, limit: 3 });
  mockVisibility.mockResolvedValue(VISIBILITY);
  sizeMock.mockResolvedValue(RESULT);
  recordMock.mockResolvedValue(undefined);
});

describe("POST /api/v1/calculate/ups", () => {
  it("case 1: a valid session POST returns the UPS-1 result", async () => {
    const { status, data } = await post(VALID_BODY);
    expect(status).toBe(200);
    expect(data.metadata?.standard).toBe("UPS-1 (eBatt method)");
    expect(data.result?.modules).toBe(4);
    expect(mockVisibility).toHaveBeenCalledWith("ebatt", expect.anything());
    expect(sizeMock).toHaveBeenCalledWith(dbStub, VISIBILITY, {
      ...VALID_BODY,
      temperature: 25,
    });
  });

  it("case 2: a body missing batteryId is a 400 naming batteryId and never reaches the entry", async () => {
    const { loadKw, durationMinutes, endVoltageV } = VALID_BODY;
    const { status, data } = await post({ loadKw, durationMinutes, endVoltageV });
    expect(status).toBe(400);
    expect(data.error?.type).toBe("validation_error");
    expect(data.error?.details?.issues?.some((issue) => issue.path === "batteryId")).toBe(true);
    expect(sizeMock).not.toHaveBeenCalled();
  });

  it("case 3: an anon caller past the ups allowance gets 429 with the scope's limit and headers", async () => {
    mockAuth.mockResolvedValue(anonAuth());
    mockQuota.mockResolvedValue({ allowed: false, used: 4, remaining: 0, limit: 3 });

    const { status, data, headers } = await post(VALID_BODY);
    expect(status).toBe(429);
    expect(data.error?.type).toBe("rate_limit_exceeded");
    expect(data.error?.message).toContain("3 calculations");
    expect(headers.get("Set-Cookie")).toBe(ANON_COOKIE);
    expect(headers.get("X-Anon-Quota-Limit")).toBe("3");
    expect(headers.get("X-Anon-Quota-Remaining")).toBe("0");
    expect(sizeMock).not.toHaveBeenCalled();
    expect(mockQuota).toHaveBeenCalledWith(dbStub, ANON_ID, "ups");
  });

  it("case 4: an anon success carries the anon cookie and quota headers", async () => {
    mockAuth.mockResolvedValue(anonAuth());

    const { status, data, headers } = await post(VALID_BODY);
    expect(status).toBe(200);
    expect(data.result?.modules).toBe(4);
    expectAnonHeaders(headers);
  });

  it("case 4b (T1): a domain refusal keeps the anon cookie and quota headers on the 400", async () => {
    mockAuth.mockResolvedValue(anonAuth());
    sizeMock.mockRejectedValue(new UpsSizingInputError("no rating below 2 h"));

    const { status, data, headers } = await post({ ...VALID_BODY, durationMinutes: 30 });
    expect(status).toBe(400);
    expect(data.error?.type).toBe("validation_error");
    expect(data.error?.message).toBe("no rating below 2 h");
    expectAnonHeaders(headers);
  });

  it("case 5: a session-domain refusal is the exact 400 message", async () => {
    sizeMock.mockRejectedValue(new UpsSizingInputError("no rating below 2 h"));

    const { status, data } = await post({ ...VALID_BODY, durationMinutes: 30 });
    expect(status).toBe(400);
    expect(data.error?.type).toBe("validation_error");
    expect(data.error?.message).toBe("no rating below 2 h");
  });

  it("case 6: a missing D1 binding is a 503 before auth", async () => {
    (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: {} };

    const { status, data } = await post(VALID_BODY);
    expect(status).toBe(503);
    expect(data.error?.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("case 7: exactly one calc.ups event is scheduled on success and none on a refusal", async () => {
    const ok = await post(VALID_BODY);
    expect(ok.status).toBe(200);

    await settleScheduled();
    expect(scheduleMock).toHaveBeenCalledTimes(1);
    expect(scheduleMock.mock.calls[0][1]).toBe("usage_event_schedule_failed");
    expect(recordMock).toHaveBeenCalledTimes(1);
    expect(recordMock.mock.calls[0][1]).toMatchObject({
      kind: "calc.ups",
      tenantId: "ebatt",
      userId: "user-42",
      synthetic: false,
    });

    sizeMock.mockRejectedValue(new UpsSizingInputError("no CP table is stored for this product"));
    const refused = await post({ ...VALID_BODY, batteryId: 2 });
    expect(refused.status).toBe(400);
    await settleScheduled();
    expect(scheduleMock).toHaveBeenCalledTimes(1);
    expect(recordMock).toHaveBeenCalledTimes(1);
  });
});
