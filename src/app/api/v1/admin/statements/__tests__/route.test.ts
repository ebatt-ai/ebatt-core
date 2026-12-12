/**
 * EBATT-884 Sprint 5 — GET /api/v1/admin/statements.
 *
 * Boundary mocks: auth and the report query only. The switch, requirePlatformRole and the
 * envelope run for real. The body must never carry an email or an org_u_ id (B1/R10).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { Capability, MembershipRole } from "@/lib/orgs/types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest: vi.fn() }));
vi.mock("@/lib/statements/admin-queries", () => ({ adminStatementReport: vi.fn() }));

import { GET } from "@/app/api/v1/admin/statements/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { adminStatementReport } from "@/lib/statements/admin-queries";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

const mockAuth = vi.mocked(authenticateRequest);
const mockReport = vi.mocked(adminStatementReport);
const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

function setupCfContext(env: Record<string, unknown> = { DB: mockDb }): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env };
}
function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

const TENANT = {
  id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai", cookieDomain: "ebatt.ai",
  name: "eBatt.ai", displayName: "eBatt.ai", fromEmail: "eBatt.ai <reports@ebatt.ai>",
  replyToEmail: "support@ebatt.ai", stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai",
};
const OPERATOR_ORG = { id: OPERATOR_ORG_ID, slug: "ebatt", kind: "operator" as const, name: "eBatt.ai" };

interface AuthOptions {
  role?: UserRole;
  membershipRole?: MembershipRole;
  capabilities?: Capability[];
  isOperatorStaff?: boolean;
}

function authAs(options: AuthOptions = {}): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "u-op",
      email: "operator@example.com",
      tenantId: "ebatt",
      role: options.role ?? "admin",
      rateLimitTier: "pro",
      actor: {
        org: OPERATOR_ORG,
        membershipRole: options.membershipRole ?? "owner",
        projectAccess: "all",
        canSeeCost: true,
        capabilities: options.capabilities ?? [],
        isOperatorStaff: options.isOperatorStaff ?? true,
      },
    },
    tenant: TENANT,
  });
}

function get(query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/v1/admin/statements${query}`, { method: "GET" });
}
async function json(response: Response): Promise<any> {
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("VENDOR_STATEMENTS_ENABLED", "true");
  setupCfContext();
  mockReport.mockResolvedValue([]);
});

afterEach(() => {
  clearCfContext();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("GET /api/v1/admin/statements", () => {
  it("returns 404 while the switch is off, before auth or the report", async () => {
    vi.stubEnv("VENDOR_STATEMENTS_ENABLED", "false");
    expect((await GET(get())).status).toBe(404);
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockReport).not.toHaveBeenCalled();
  });

  it("returns 401 without a session", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const response = await GET(get());
    expect(response.status).toBe(401);
    expect((await json(response)).error.type).toBe("authentication_error");
    expect(mockReport).not.toHaveBeenCalled();
  });

  it("returns 403 for an admin outside the operator org and for a user role", async () => {
    authAs({ isOperatorStaff: false });
    const outside = await GET(get());
    expect(outside.status).toBe(403);
    expect((await json(outside)).error.message).toBe(
      "This action is limited to platform operator staff.",
    );

    authAs({ role: "user", isOperatorStaff: false });
    expect((await GET(get())).status).toBe(403);
    expect(mockReport).not.toHaveBeenCalled();
  });

  it("rejects a malformed period", async () => {
    authAs();
    const response = await GET(get("?period=2026-13"));
    expect(response.status).toBe(400);
    expect((await json(response)).error.message).toBe("period must be YYYY-MM");
    expect(mockReport).not.toHaveBeenCalled();
  });

  it("returns the operator report for a valid period", async () => {
    authAs();
    const response = await GET(get("?period=2026-11"));
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.metadata.standard).toBe("EBATT-884");
    expect(body.result.period).toBe("2026-11");
    expect(mockReport).toHaveBeenCalledWith(mockDb, "2026-11");
  });

  it("defaults to the last complete month", async () => {
    authAs();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
    const response = await GET(get());
    expect(response.status).toBe(200);
    expect((await json(response)).result.period).toBe("2026-11");
    expect(mockReport).toHaveBeenCalledWith(mockDb, "2026-11");
  });

  it("answers the probe without running the report (B2)", async () => {
    authAs();
    const response = await GET(get("?probe=1"));
    expect(response.status).toBe(200);
    expect((await json(response)).result.enabled).toBe(true);
    expect(mockReport).not.toHaveBeenCalled();
  });

  it("carries no @ and no org_u_ string in the operator body (B1/R10)", async () => {
    authAs();
    mockReport.mockResolvedValue([
      {
        vendorKey: "0",
        vendorLabel: "Alpha One",
        lines: 1,
        confirmed: 1,
        challenged: 0,
        unanswered: 0,
        confirmRate: 1,
        reasons: [],
        entries: [],
        totals: [],
      },
    ]);
    const body = await json(await GET(get("?period=2026-11")));
    expect(JSON.stringify(body)).not.toContain("@");
    const strings: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === "string") strings.push(value);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") Object.values(value).forEach(walk);
    };
    walk(body);
    expect(strings.some((value) => value.startsWith("org_u_"))).toBe(false);
  });
});
