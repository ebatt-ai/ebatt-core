/**
 * Route tests for GET /api/v1/admin/usage (EBATT-883 Sprint 5). Mock boundary: auth and the
 * three query functions only; requirePlatformRole and the response envelope run for real. The
 * preview probe in scripts/verify-cm-usage-counts.ts is the edge evidence.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { Capability, MembershipRole } from "@/lib/orgs/types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/usage/queries", () => ({
  monthlyUsageCounts: vi.fn(),
  monthlyExternalAccounts: vi.fn(),
}));
vi.mock("@/lib/usage/admin-queries", () => ({
  monthlyQuotesByTenant: vi.fn(),
}));

import { GET } from "@/app/api/v1/admin/usage/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { monthlyExternalAccounts, monthlyUsageCounts } from "@/lib/usage/queries";
import { monthlyQuotesByTenant } from "@/lib/usage/admin-queries";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

const mockAuth = vi.mocked(authenticateRequest);
const mockCounts = vi.mocked(monthlyUsageCounts);
const mockExternal = vi.mocked(monthlyExternalAccounts);
const mockQuotes = vi.mocked(monthlyQuotesByTenant);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

function setupCfContext(env: Record<string, unknown> = { DB: mockDb }): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

const TENANT = {
  id: "ebatt",
  domain: "ebatt.ai",
  corsOrigin: "https://ebatt.ai",
  cookieDomain: "ebatt.ai",
  name: "eBatt.ai",
  displayName: "eBatt.ai",
  fromEmail: "eBatt.ai <reports@ebatt.ai>",
  replyToEmail: "support@ebatt.ai",
  stripeProductPrefix: "eBatt.ai",
  sourceSite: "ebatt.ai",
};

const OPERATOR_ORG = {
  id: OPERATOR_ORG_ID,
  slug: "ebatt",
  kind: "operator" as const,
  name: "eBatt.ai",
};

interface AuthOptions {
  role?: UserRole;
  org?: typeof OPERATOR_ORG;
  membershipRole?: MembershipRole;
  capabilities?: Capability[];
  isOperatorStaff?: boolean;
}

function authAs(options: AuthOptions = {}): void {
  const org = options.org ?? OPERATOR_ORG;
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
        org,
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

const URL = "http://localhost/api/v1/admin/usage";

function get(query = ""): NextRequest {
  return new NextRequest(`${URL}${query}`, { method: "GET" });
}

async function json(response: Response): Promise<any> {
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
  mockCounts.mockResolvedValue([]);
  mockExternal.mockResolvedValue([]);
  mockQuotes.mockResolvedValue([]);
});

afterEach(() => {
  clearCfContext();
});

describe("GET /api/v1/admin/usage", () => {
  it("returns the report envelope to an operator", async () => {
    authAs();
    const response = await GET(get("?month=2026-12"));
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.success).toBe(true);
    expect(body.metadata.standard).toBe("EBATT-883");
    expect(body.result.month).toBe("2026-12");
  });

  it("refuses an admin outside the operator organisation", async () => {
    authAs({ isOperatorStaff: false });
    const response = await GET(get());
    expect(response.status).toBe(403);
    expect((await json(response)).error.message).toBe(
      "This action is limited to platform operator staff.",
    );
    expect(mockCounts).not.toHaveBeenCalled();
  });

  it("refuses a user role and a missing session", async () => {
    authAs({ role: "user", isOperatorStaff: false });
    expect((await GET(get())).status).toBe(403);
    mockAuth.mockResolvedValue({
      success: false,
      error: "Authentication required",
      status: 401,
    });
    expect((await GET(get())).status).toBe(401);
    expect(mockCounts).not.toHaveBeenCalled();
  });

  it("returns no email address in the operator body (R10)", async () => {
    authAs();
    const body = await json(await GET(get()));
    expect(JSON.stringify(body)).not.toContain("@");
  });

  it("rejects a malformed month and accepts a valid one", async () => {
    authAs();
    const bad = await GET(get("?month=2026-13"));
    expect(bad.status).toBe(400);
    expect((await json(bad)).error.message).toBe("month must be YYYY-MM");
    mockCounts.mockClear();

    const good = await GET(get("?month=2026-12"));
    expect(good.status).toBe(200);
    expect(mockCounts).toHaveBeenCalledWith(mockDb, { month: "2026-12", tenantId: undefined });
  });

  it("forwards the tenant filter to all three queries", async () => {
    authAs();
    await GET(get("?month=2026-12&tenant=ebatt883-tenant"));
    expect(mockCounts).toHaveBeenCalledWith(mockDb, {
      month: "2026-12",
      tenantId: "ebatt883-tenant",
    });
    expect(mockExternal).toHaveBeenCalledWith(mockDb, {
      month: "2026-12",
      tenantId: "ebatt883-tenant",
    });
    expect(mockQuotes).toHaveBeenCalledWith(mockDb, {
      month: "2026-12",
      tenantId: "ebatt883-tenant",
    });
  });

  it("sums rows into totals and passes the other results through", async () => {
    authAs();
    mockCounts.mockResolvedValue([
      { month: "2026-12", tenantId: "ebatt", segment: "external", kind: "calc.ieee485", count: 2 },
      { month: "2026-12", tenantId: "ebatt", segment: "test", kind: "calc.ieee485", count: 1 },
      { month: "2026-12", tenantId: "ebatt", segment: "external", kind: "calc.spatial", count: 4 },
    ]);
    mockExternal.mockResolvedValue([{ month: "2026-12", externalAccounts: 3 }]);
    mockQuotes.mockResolvedValue([
      { month: "2026-12", tenantId: null, tenantLabel: "Unnamed organisation", quotesIssued: 2 },
    ]);

    const body = await json(await GET(get("?month=2026-12")));
    expect(body.result.totals["calc.ieee485"]).toBe(3);
    expect(body.result.totals["calc.spatial"]).toBe(4);
    expect(body.result.externalAccounts).toEqual([{ month: "2026-12", externalAccounts: 3 }]);
    expect(body.result.quotesByTenant).toHaveLength(1);
  });
});
