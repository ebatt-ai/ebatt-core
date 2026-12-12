/**
 * Route tests for POST /api/v1/publisher/standard-systems/withdraw (EBATT-677
 * Sprint 3, plan Phase 3.3 / spec test 5). Mock boundary: authenticateRequest
 * and withdrawPublisherSystem only; the capability guard, the body schema and
 * the envelope run for real. Writes use CATALOGUE_WRITE_ROLES, so viewer and
 * member are refused before the query function is reached.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { Capability, MembershipRole } from "@/lib/orgs/types";
import type { PublisherWithdrawOutcome } from "@/lib/dc-systems/publisher-console-queries";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/dc-systems/publisher-console-queries", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/dc-systems/publisher-console-queries")
  >("@/lib/dc-systems/publisher-console-queries");
  return { ...actual, withdrawPublisherSystem: vi.fn() };
});

import { POST } from "@/app/api/v1/publisher/standard-systems/withdraw/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { withdrawPublisherSystem } from "@/lib/dc-systems/publisher-console-queries";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

const mockAuth = vi.mocked(authenticateRequest);
const mockWithdraw = vi.mocked(withdrawPublisherSystem);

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

const URL = "http://localhost/api/v1/publisher/standard-systems/withdraw";

function request(body: string): NextRequest {
  return new NextRequest(URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

const SUCCESS: PublisherWithdrawOutcome = {
  kind: "withdrawn",
  systemCode: "PB-1",
  withdrawn: 2,
  rows: [
    { id: 2, version: 2 },
    { id: 1, version: 1 },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
  mockWithdraw.mockResolvedValue(SUCCESS);
});

afterEach(() => {
  clearCfContext();
  vi.restoreAllMocks();
});

describe("POST /api/v1/publisher/standard-systems/withdraw", () => {
  it("is a 503 envelope without the D1 binding", async () => {
    clearCfContext();
    const res = await POST(request(JSON.stringify({ systemCode: "PB-1" })));
    expect(res.status).toBe(503);
    expect((await res.json()).error.message).toBe("Service temporarily unavailable");
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it("is a 401 when authentication fails", async () => {
    authFail(401);
    const res = await POST(request(JSON.stringify({ systemCode: "PB-1" })));
    expect(res.status).toBe(401);
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it("refuses the org_ebatt custodian with the import route and never withdraws", async () => {
    authAs({ userId: "u-custodian", org: CUSTODIAN, role: "owner", capabilities: ["C1"] });
    const res = await POST(request(JSON.stringify({ systemCode: "PB-1" })));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain("POST /api/v1/dc-systems/import");
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it("refuses an actor without C1", async () => {
    authAs({ userId: "u-noc1", capabilities: [] });
    const res = await POST(request(JSON.stringify({ systemCode: "PB-1" })));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain("does not hold capability C1");
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it.each([["viewer"], ["member"]] as const)(
    "refuses a %s before the write (CATALOGUE_WRITE_ROLES)",
    async (role) => {
      authAs({ userId: `u-${role}`, role });
      const res = await POST(request(JSON.stringify({ systemCode: "PB-1" })));
      expect(res.status).toBe(403);
      expect(mockWithdraw).not.toHaveBeenCalled();
    },
  );

  it.each([["owner"], ["admin"]] as const)(
    "lets an %s withdraw and names the id and version from rows[0]",
    async (role) => {
      authAs({ userId: `u-${role}`, role });
      const res = await POST(request(JSON.stringify({ systemCode: "PB-1" })));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.metadata.standard).toBe("EBATT-677");
      expect(body.result).toEqual({
        withdrawn: 2,
        systemCode: "PB-1",
        id: 2,
        version: 2,
        rows: SUCCESS.kind === "withdrawn" ? SUCCESS.rows : [],
      });
      expect(mockWithdraw).toHaveBeenCalledWith(
        mockDb,
        { orgId: KERERU.id, userId: `u-${role}` },
        "PB-1",
      );
    },
  );

  it("returns the shipped envelope for a withdrawal with one row", async () => {
    authAs({ userId: "u-owner", role: "owner" });
    mockWithdraw.mockResolvedValue({
      kind: "withdrawn",
      systemCode: "PB-1",
      withdrawn: 1,
      rows: [{ id: 7, version: 3 }],
    });
    const body = await (await POST(request(JSON.stringify({ systemCode: "PB-1" })))).json();
    expect(body.result).toEqual({
      withdrawn: 1,
      systemCode: "PB-1",
      id: 7,
      version: 3,
      rows: [{ id: 7, version: 3 }],
    });
  });

  it("rejects a body orgId through .strict() without withdrawing", async () => {
    authAs({ userId: "u-owner", role: "owner" });
    const res = await POST(
      request(JSON.stringify({ systemCode: "PB-1", orgId: "org_ra677_second" })),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Invalid withdraw request");
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON", async () => {
    authAs({ userId: "u-owner", role: "owner" });
    const res = await POST(request("{not json"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Invalid JSON body");
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it("rejects {} with listed issues", async () => {
    authAs({ userId: "u-owner", role: "owner" });
    const res = await POST(request(JSON.stringify({})));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("Invalid withdraw request");
    expect(Array.isArray(body.error.details.issues)).toBe(true);
    expect(body.error.details.issues.length).toBeGreaterThan(0);
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it("rejects a bad system code", async () => {
    authAs({ userId: "u-owner", role: "owner" });
    const res = await POST(request(JSON.stringify({ systemCode: "-bad" })));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Invalid withdraw request");
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it("maps not_found to a 404 naming the code", async () => {
    authAs({ userId: "u-owner", role: "owner" });
    mockWithdraw.mockResolvedValue({ kind: "not_found" });
    const res = await POST(request(JSON.stringify({ systemCode: "PB-1" })));
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toContain("No live row with system code PB-1");
  });

  it("maps forbidden to the upload wording at 403", async () => {
    authAs({ userId: "u-owner", role: "owner" });
    mockWithdraw.mockResolvedValue({ kind: "forbidden" });
    const res = await POST(request(JSON.stringify({ systemCode: "PB-1" })));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe(
      "You can no longer maintain this organisation's catalogue — nothing written",
    );
  });

  it("maps conflict to a 409 with its reason and 'nothing withdrawn'", async () => {
    authAs({ userId: "u-owner", role: "owner" });
    mockWithdraw.mockResolvedValue({ kind: "conflict", reason: "state" });
    const res = await POST(request(JSON.stringify({ systemCode: "PB-1" })));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.message).toContain("nothing withdrawn");
    expect(body.error.details).toEqual({ reason: "state" });
  });

  it("maps not_applied to a 409 saying nothing was withdrawn", async () => {
    authAs({ userId: "u-owner", role: "owner" });
    mockWithdraw.mockResolvedValue({ kind: "not_applied" });
    const res = await POST(request(JSON.stringify({ systemCode: "PB-1" })));
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("nothing withdrawn");
  });

  it("maps partial to a 409 that never claims 'nothing'", async () => {
    authAs({ userId: "u-owner", role: "owner" });
    mockWithdraw.mockResolvedValue({ kind: "partial", withdrawn: 1, planned: 2 });
    const res = await POST(request(JSON.stringify({ systemCode: "PB-1" })));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.message).toContain("1 of 2");
    expect(body.error.message).not.toMatch(/nothing/i);
    expect(body.error.details).toEqual({ withdrawn: 1, planned: 2 });
  });

  it("is a 500 envelope plus one log line when the write throws", async () => {
    authAs({ userId: "u-owner", role: "owner" });
    mockWithdraw.mockRejectedValue(new Error("boom"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(request(JSON.stringify({ systemCode: "PB-1" })));
    expect(res.status).toBe(500);
    expect((await res.json()).error.message).toBe("An unexpected error occurred");
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toContain("publisher_withdraw_error");
  });
});
