/**
 * Route tests for GET /api/v1/admin/public-issues (EBATT-951 Sprint 2, SPEC §5 cases 1–6).
 * Mock boundary: authenticateRequest and listPublicIssues only; requirePlatformRole and the
 * response envelope run for real, so the statuses and bodies are meaningful.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { PublicIssueList } from "@/lib/public-issues/operator";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/public-issues/operator", () => ({
  listPublicIssues: vi.fn(),
}));

import { GET } from "@/app/api/v1/admin/public-issues/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { listPublicIssues } from "@/lib/public-issues/operator";

const mockAuth = vi.mocked(authenticateRequest);
const mockList = vi.mocked(listPublicIssues);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
const URL = "http://localhost/api/v1/admin/public-issues";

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

function setupCfContext(env: Record<string, unknown> = { DB: mockDb }): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

function authAs(role: UserRole = "admin", isOperatorStaff = true): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "u-op",
      email: "operator@example.test",
      tenantId: "ebatt",
      role,
      rateLimitTier: "pro",
      actor: {
        org: null,
        membershipRole: null,
        projectAccess: null,
        canSeeCost: false,
        capabilities: [],
        isOperatorStaff,
      },
    },
    tenant: TENANT,
  });
}

function list(query = ""): NextRequest {
  return new NextRequest(`${URL}${query}`);
}

function listFixture(): PublicIssueList {
  return { rows: [], total: 0 };
}

// any: the test reads arbitrary envelope fields; the response type is not the subject here.
async function json(response: Response): Promise<any> {
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
  mockList.mockResolvedValue(listFixture());
});

afterEach(() => {
  vi.restoreAllMocks();
  clearCfContext();
});

describe("GET /api/v1/admin/public-issues", () => {
  it("1: answers 401 when authentication fails and never lists", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const response = await GET(list());
    expect(response.status).toBe(401);
    expect((await json(response)).error.type).toBe("authentication_error");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("2: refuses a role admin outside the operator organisation with 403", async () => {
    authAs("admin", false);
    const response = await GET(list());
    expect(response.status).toBe(403);
    expect((await json(response)).error).toMatchObject({
      type: "authorization_error",
      message: OPERATOR_ONLY_ERROR,
    });
    expect(mockList).not.toHaveBeenCalled();
  });

  it("3: an operator with no query gets 200 and the defaults, result forwarded unchanged", async () => {
    authAs();
    const fixture = listFixture();
    mockList.mockResolvedValue(fixture);
    const response = await GET(list());
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(fixture);
    expect(body.metadata.standard).toBe("EBATT-951");
    expect(mockList).toHaveBeenCalledWith(mockDb, { visibility: "all", limit: 100 });
    expect(mockList.mock.calls[0]?.[1]).not.toHaveProperty("ref");
  });

  it("4: visibility, ref and limit reach the module as exactly those three values", async () => {
    authAs();
    const response = await GET(list("?visibility=held_filter&ref=RA-1&limit=25"));
    expect(response.status).toBe(200);
    expect(mockList).toHaveBeenCalledWith(mockDb, {
      visibility: "held_filter",
      ref: "RA-1",
      limit: 25,
    });
  });

  it("5: a bad visibility, ref or limit is a 400 validation error and never lists", async () => {
    authAs();
    const bad = [
      "?visibility=maybe",
      `?ref=${encodeURIComponent("100%")}`,
      "?limit=0",
      "?limit=201",
    ];
    for (const query of bad) {
      const response = await GET(list(query));
      expect(response.status, query).toBe(400);
      expect((await json(response)).error.type, query).toBe("validation_error");
    }
    expect(mockList).not.toHaveBeenCalled();
  });

  it("6: no DB is 503 before auth; a thrown module is 500 with a request-id log line", async () => {
    setupCfContext({});
    const missing = await GET(list());
    expect(missing.status).toBe(503);
    expect((await json(missing)).error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();

    setupCfContext();
    authAs();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockList.mockRejectedValue(new Error("d1 unavailable"));
    const response = await GET(list());
    expect(response.status).toBe(500);
    const body = await json(response);
    expect(body.error.type).toBe("internal_error");
    const requestId = body.metadata.requestId as string;
    const line = logged.mock.calls
      .map((call) => String(call[0]))
      .find((entry) => entry.includes("public_issues_list_error"));
    expect(line).toBeDefined();
    expect(JSON.parse(line as string)).toMatchObject({
      event: "public_issues_list_error",
      requestId,
      error: "d1 unavailable",
    });
  });
});
