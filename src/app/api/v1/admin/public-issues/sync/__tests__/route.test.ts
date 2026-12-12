/**
 * Route tests for POST /api/v1/admin/public-issues/sync (EBATT-934 Sprint 3, SPEC §5 cases 1–9).
 * Mock boundary: authenticateRequest and reconcilePublicIssues only; requirePlatformRole and the
 * response envelope run for real, so the statuses and bodies are meaningful. The §8.A probe
 * (scripts/verify-public-issues-sync.ts) is the Workers-runtime evidence.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { ReconcileResult } from "@/lib/public-issues/reconcile";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/public-issues/reconcile", () => ({
  reconcilePublicIssues: vi.fn(),
}));

import { POST } from "@/app/api/v1/admin/public-issues/sync/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { reconcilePublicIssues } from "@/lib/public-issues/reconcile";

const mockAuth = vi.mocked(authenticateRequest);
const mockReconcile = vi.mocked(reconcilePublicIssues);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
const URL = "http://localhost/api/v1/admin/public-issues/sync";
const NOT_CONFIGURED = "GitHub issue sync is not configured: GITHUB_ISSUES_READ_TOKEN is unset.";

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

function setupCfContext(env: Record<string, unknown> = { DB: mockDb, GITHUB_ISSUES_READ_TOKEN: "tok", GITHUB_API_BASE: "http://gh.test" }): void {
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

function post(body?: string): NextRequest {
  return new NextRequest(URL, {
    method: "POST",
    ...(body === undefined ? {} : { body, headers: { "content-type": "application/json" } }),
  });
}

/** The full result shape, so a changed ReconcileResult contract fails this suite too. */
function resultFixture(overrides: Partial<ReconcileResult> = {}): ReconcileResult {
  return {
    configured: true,
    full: false,
    sources: 1,
    failed: 0,
    processed: 3,
    skipped: 0,
    changed: 3,
    counts: { shown: 1, held_security: 1, held_filter: 1, held_backlog: 0, hidden_spam: 0 },
    failures: [],
    ...overrides,
  };
}

async function json(response: Response): Promise<any> {
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
  mockReconcile.mockResolvedValue(resultFixture());
});

afterEach(() => {
  vi.restoreAllMocks();
  clearCfContext();
});

describe("POST /api/v1/admin/public-issues/sync", () => {
  it("1: answers 401 when authentication fails and never reconciles", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const response = await POST(post());
    expect(response.status).toBe(401);
    expect((await json(response)).error.type).toBe("authentication_error");
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it("2: refuses a role admin outside the operator organisation with 403", async () => {
    authAs("admin", false);
    const response = await POST(post());
    expect(response.status).toBe(403);
    expect((await json(response)).error).toMatchObject({
      type: "authorization_error",
      message: OPERATOR_ONLY_ERROR,
    });
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it("3: an operator with no body gets 200 and the reconcile result forwarded unchanged", async () => {
    authAs();
    const fixture = resultFixture();
    mockReconcile.mockResolvedValue(fixture);
    const response = await POST(post());
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(fixture);
    expect(mockReconcile).toHaveBeenCalledWith(mockDb, {
      token: "tok",
      apiBase: "http://gh.test",
      full: false,
    });
  });

  it("4: {\"full\":true} reaches the reconcile as full true", async () => {
    authAs();
    const response = await POST(post(JSON.stringify({ full: true })));
    expect(response.status).toBe(200);
    expect(mockReconcile).toHaveBeenCalledWith(mockDb, {
      token: "tok",
      apiBase: "http://gh.test",
      full: true,
    });
  });

  it("5: a non-boolean full, an extra key and non-JSON are 400 validation errors", async () => {
    authAs();
    for (const raw of [JSON.stringify({ full: "yes" }), JSON.stringify({ extra: 1 }), "{not json"]) {
      const response = await POST(post(raw));
      expect(response.status).toBe(400);
      expect((await json(response)).error.type).toBe("validation_error");
    }
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it("6: configured false is a 503 with the not-configured message and no counts", async () => {
    authAs();
    mockReconcile.mockResolvedValue(resultFixture({ configured: false, sources: 0, changed: 0 }));
    const response = await POST(post());
    expect(response.status).toBe(503);
    const body = await json(response);
    expect(body.success).toBe(false);
    expect(body.error).toMatchObject({ type: "internal_error", message: NOT_CONFIGURED });
    expect(body.result).toBeUndefined();
  });

  it("7: a thrown reconcile is a 500 and the log names the request id and the error", async () => {
    authAs();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockReconcile.mockRejectedValue(new Error("d1 unavailable"));
    const response = await POST(post());
    expect(response.status).toBe(500);
    const body = await json(response);
    expect(body.error.type).toBe("internal_error");
    const requestId = body.metadata.requestId as string;
    const line = logged.mock.calls
      .map((call) => String(call[0]))
      .find((entry) => entry.includes("public_issues_sync_error"));
    expect(line).toBeDefined();
    expect(JSON.parse(line as string)).toMatchObject({
      event: "public_issues_sync_error",
      requestId,
      error: "d1 unavailable",
    });
  });

  it("8: a missing DB answers 503 before authentication", async () => {
    setupCfContext({});
    const response = await POST(post());
    expect(response.status).toBe(503);
    expect((await json(response)).error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("9: a partial source failure stays a 200 and is forwarded unchanged", async () => {
    authAs();
    const failure = { source: "RA5040", reason: "unauthorized", status: 401 };
    const fixture = resultFixture({ failed: 1, processed: 0, changed: 0, failures: [failure] });
    mockReconcile.mockResolvedValue(fixture);
    const response = await POST(post());
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.success).toBe(true);
    expect(body.result.failed).toBe(1);
    expect(body.result.failures).toEqual([failure]);
  });
});
