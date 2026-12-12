/**
 * Route tests for POST /api/v1/publisher/standard-systems/ranking-preview
 * (EBATT-677 Sprint 2, plan Phase 2.3 / spec test 5). Mock boundary:
 * authenticateRequest and runDcSystemRecommendation only; the capability
 * guard, the Zod schema and the envelope run for real. `DcSystemEngineError`
 * is the real class, imported from the actual engine module (`server-only` is
 * mocked file-wide).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { Capability, MembershipRole } from "@/lib/orgs/types";
import type { DcSystemCandidateRow } from "@/lib/dc-systems/types";
import type { DcSystemRecommendRun } from "@/lib/dc-systems/recommend-service";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/dc-systems/recommend-service", () => ({
  runDcSystemRecommendation: vi.fn(),
}));

import { POST } from "@/app/api/v1/publisher/standard-systems/ranking-preview/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { DcSystemEngineError } from "@/lib/calculations/server/dc-system/engine";
import { runDcSystemRecommendation } from "@/lib/dc-systems/recommend-service";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

const mockAuth = vi.mocked(authenticateRequest);
const mockRun = vi.mocked(runDcSystemRecommendation);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

function setupCfContext(): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: mockDb } };
}
function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

const TENANT = {
  id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai",
  cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai",
  fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai",
  stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai",
};

const KERERU = { id: "org_kereru", slug: "kereru", kind: "business" as const, name: "Kereru Power" };
const CUSTODIAN = { id: OPERATOR_ORG_ID, slug: "ebatt", kind: "operator" as const, name: "eBatt.ai" };

interface AuthOptions {
  userId: string;
  org?: typeof KERERU | typeof CUSTODIAN;
  role?: MembershipRole;
  capabilities?: Capability[];
}

function authAs(options: AuthOptions): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: options.userId,
      email: "publisher@kereru.example",
      tenantId: "ebatt",
      role: "user" as UserRole,
      rateLimitTier: "pro",
      actor: {
        org: options.org ?? KERERU,
        membershipRole: options.role ?? "admin",
        projectAccess: "all",
        canSeeCost: false,
        capabilities: options.capabilities ?? ["C1"],
        isOperatorStaff: false,
      },
    },
    tenant: TENANT,
  });
}

const URL_PATH = "http://localhost/api/v1/publisher/standard-systems/ranking-preview";

const VALID_BODY = {
  calculation: {
    nominalBatteryVoltage: 48,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    batteryTemperatureDegreesC: 25,
    depthOfDischargePercent: 85,
    rechargeRatePercent: 10,
    loads: [
      { isContinuous: true, powerWatts: 1000, durationMinutes: 60 },
      { isContinuous: false, powerWatts: 500, durationMinutes: 10 },
    ],
  },
  landedCostCurrency: "USD",
};

function request(body: unknown = VALID_BODY): NextRequest {
  return new NextRequest(URL_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const requirement = {
  optimumChargerContinuousRatingA: 100,
  optimumBatteryCapacityAh: 200,
} as unknown as Record<string, unknown>;

function pick(publisherOrgId: string | null) {
  return publisherOrgId === null ? null : ({ publisherOrgId } as unknown as Record<string, unknown>);
}

function runResult(
  rows: Array<{ id: number; publisher_org_id: string }>,
  cheapestOrg: string | null,
  smallestOrg: string | null,
) {
  return {
    payload: {
      requirement,
      recommendation: {
        cheapest: pick(cheapestOrg),
        smallest: pick(smallestOrg),
        candidateCount: rows.length,
        deliveryEstimated: false,
      },
      skippedOriginRows: 0,
    },
    rows: rows as unknown as DcSystemCandidateRow[],
  } as unknown as DcSystemRecommendRun;
}

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
  mockRun.mockResolvedValue(runResult([], null, null));
});

afterEach(() => {
  clearCfContext();
  vi.restoreAllMocks();
});

describe("POST /api/v1/publisher/standard-systems/ranking-preview", () => {
  it("is a 401 when authentication fails", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const res = await POST(request());
    expect(res.status).toBe(401);
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("refuses the custodian and never runs the service", async () => {
    authAs({ userId: "u-custodian", org: CUSTODIAN, role: "owner", capabilities: ["C1"] });
    const res = await POST(request());
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain("POST /api/v1/dc-systems/import");
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("is a 400 for invalid JSON", async () => {
    authAs({ userId: "u-bad-json" });
    const res = await POST(request("not json"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Invalid JSON body");
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("is a 400 with Zod issues for an invalid body", async () => {
    authAs({ userId: "u-bad-body" });
    const res = await POST(request({ calculation: {} }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("Invalid DC system recommendation input");
    expect(Array.isArray(body.error.details.issues)).toBe(true);
    expect(body.error.details.issues.length).toBeGreaterThan(0);
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("maps DcSystemEngineError to a 400", async () => {
    authAs({ userId: "u-engine-error" });
    mockRun.mockRejectedValue(new DcSystemEngineError("no_continuous_load", "A continuous load is required"));
    const res = await POST(request());
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("A continuous load is required");
  });

  it("returns the payload plus sorted ownRowIds and ownPicks", async () => {
    authAs({ userId: "u-ok", role: "viewer" });
    const run = runResult(
      [
        { id: 9, publisher_org_id: KERERU.id },
        { id: 5, publisher_org_id: "org_other" },
        { id: 3, publisher_org_id: KERERU.id },
      ],
      KERERU.id,
      "org_other",
    );
    mockRun.mockResolvedValue(run);
    const res = await POST(request());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.metadata.standard).toBe("EBATT-677");
    expect(body.result.ownRowIds).toEqual([3, 9]);
    expect(body.result.ownPicks).toEqual({ cheapest: true, smallest: false });
    expect(body.result.recommendation).toEqual(run.payload.recommendation);
  });

  it("reports both picks false when the engine returns none", async () => {
    authAs({ userId: "u-null-picks" });
    const res = await POST(request());
    expect(res.status).toBe(200);
    expect((await res.json()).result.ownPicks).toEqual({ cheapest: false, smallest: false });
  });

  it("is a 500 envelope when an unexpected error escapes", async () => {
    authAs({ userId: "u-500" });
    mockRun.mockRejectedValue(new Error("boom"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(request());
    expect(res.status).toBe(500);
    expect((await res.json()).error.message).toBe("An unexpected error occurred");
    expect(String(log.mock.calls[0][0])).toContain("publisher_ranking_preview_error");
  });
});
