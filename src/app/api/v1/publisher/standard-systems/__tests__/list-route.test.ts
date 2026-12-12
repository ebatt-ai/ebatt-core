/**
 * Route tests for GET /api/v1/publisher/standard-systems (EBATT-677 Sprint 2,
 * plan Phase 2.2 / spec test 4). Mock boundary: authenticateRequest and
 * listPublisherSystems only; the capability guard, the query schema and the
 * envelope run for real. A viewer is authorised because reads use
 * PUBLISHER_READ_ROLES.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { Capability, MembershipRole } from "@/lib/orgs/types";
import type { DcSystemRow } from "@/lib/dc-systems/types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/dc-systems/publisher-console-queries", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/dc-systems/publisher-console-queries")
  >("@/lib/dc-systems/publisher-console-queries");
  return { ...actual, listPublisherSystems: vi.fn() };
});

import { GET } from "@/app/api/v1/publisher/standard-systems/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { listPublisherSystems } from "@/lib/dc-systems/publisher-console-queries";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

const mockAuth = vi.mocked(authenticateRequest);
const mockList = vi.mocked(listPublisherSystems);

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

function authFail(status: 401 | 403 = 401): void {
  mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status });
}

const URL_BASE = "http://localhost/api/v1/publisher/standard-systems";

function request(qs = ""): NextRequest {
  return new NextRequest(`${URL_BASE}${qs}`, { method: "GET" });
}

const ROW = {
  id: 1,
  system_code: "PB-1",
  publisher_org_id: KERERU.id,
  version: 1,
  status: "published",
} as unknown as DcSystemRow;

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
  mockList.mockResolvedValue({ rows: [ROW], truncated: false });
});

afterEach(() => {
  clearCfContext();
  vi.restoreAllMocks();
});

describe("GET /api/v1/publisher/standard-systems", () => {
  it("is a 503 envelope without the D1 binding", async () => {
    clearCfContext();
    const res = await GET(request());
    expect(res.status).toBe(503);
    expect((await res.json()).error.message).toBe("Service temporarily unavailable");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("is a 401 when authentication fails", async () => {
    authFail(401);
    const res = await GET(request());
    expect(res.status).toBe(401);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("refuses the org_ebatt custodian with the import route and never lists", async () => {
    authAs({ userId: "u-custodian", org: CUSTODIAN, role: "owner", capabilities: ["C1"] });
    const res = await GET(request());
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain("POST /api/v1/dc-systems/import");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("refuses an actor without C1", async () => {
    authAs({ userId: "u-noc1", capabilities: [] });
    const res = await GET(request());
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain("does not hold capability C1");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("returns the guard's org and rows for a viewer with the shipped envelope", async () => {
    authAs({ userId: "u-viewer", role: "viewer" });
    const res = await GET(request());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.metadata.standard).toBe("EBATT-677");
    expect(body.result).toEqual({
      orgId: KERERU.id,
      filter: { status: "live" },
      rows: [ROW],
      truncated: false,
    });
  });

  it("ignores a query orgId and uses the guard's org", async () => {
    authAs({ userId: "u-viewer", role: "viewer" });
    await GET(request("?orgId=org_other&status=all"));
    expect(mockList).toHaveBeenCalledWith(mockDb, KERERU.id, { status: "all" });
  });

  it("defaults the filter to status live", async () => {
    authAs({ userId: "u-default" });
    await GET(request());
    expect(mockList).toHaveBeenCalledWith(mockDb, KERERU.id, { status: "live" });
  });

  it.each([
    ["status=bogus"],
    ["batteryVoltage=-1"],
    ["batteryVoltage=1.5"],
    ["systemCode=-bad"],
  ])("rejects %s with a 400 and listed issues", async (qs) => {
    authAs({ userId: "u-bad-query" });
    const res = await GET(request(`?${qs}`));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("Invalid publisher catalogue query");
    expect(Array.isArray(body.error.details.issues)).toBe(true);
    expect(body.error.details.issues.length).toBeGreaterThan(0);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("is a 500 envelope plus one log line when the query throws", async () => {
    authAs({ userId: "u-error" });
    mockList.mockRejectedValue(new Error("boom"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(request());
    expect(res.status).toBe(500);
    expect((await res.json()).error.message).toBe("An unexpected error occurred");
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toContain("publisher_console_list_error");
  });
});
