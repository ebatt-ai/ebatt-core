/**
 * Route tests for PATCH /api/v1/admin/public-issues/[ref] (EBATT-951 Sprint 3, SPEC §4.4 + A4,
 * cases 1–5 plus the malformed-ref case). Mock boundary: authenticateRequest, getPublicIssue,
 * setOperatorOverride and setDetailShown only — requirePlatformRole and the envelope run for real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { PublicIssue } from "@/lib/public-issues/types";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/public-issues/operator", () => ({
  getPublicIssue: vi.fn(),
  setOperatorOverride: vi.fn(),
  setDetailShown: vi.fn(),
}));

import { PATCH } from "@/app/api/v1/admin/public-issues/[ref]/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import {
  getPublicIssue,
  setDetailShown,
  setOperatorOverride,
} from "@/lib/public-issues/operator";

const mockAuth = vi.mocked(authenticateRequest);
const mockGet = vi.mocked(getPublicIssue);
const mockOverride = vi.mocked(setOperatorOverride);
const mockDetail = vi.mocked(setDetailShown);

const REF = "RA-1";
const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
const URL = `http://localhost/api/v1/admin/public-issues/${REF}`;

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

function patch(body = JSON.stringify({ operatorOverride: "hide" })): NextRequest {
  return new NextRequest(URL, {
    method: "PATCH",
    body,
    headers: { "content-type": "application/json" },
  });
}

function params(ref = REF): { params: Promise<{ ref: string }> } {
  return { params: Promise.resolve({ ref }) };
}

function issueFixture(overrides: Partial<PublicIssue> = {}): PublicIssue {
  return {
    ref: REF,
    source: "github",
    issue_number: 1,
    kind: "fault",
    origin: "internal",
    area: null,
    title_public: "Queue stalls",
    detail_public: null,
    detail_shown: 0,
    state: "Logged",
    visibility: "held_filter",
    operator_override: null,
    opened_at: "2026-12-01T00:00:00Z",
    closed_at: null,
    synced_at: "2026-12-01T00:00:00Z",
    content_hash: "hash",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
  authAs();
  mockGet.mockResolvedValue(issueFixture());
  mockOverride.mockResolvedValue(true);
  mockDetail.mockResolvedValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  clearCfContext();
});

describe("PATCH /api/v1/admin/public-issues/[ref]", () => {
  it("1: a failed auth is 401, a non-operator is 403, and no setter runs", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const unauthorized = await PATCH(patch(), params());
    expect(unauthorized.status).toBe(401);

    authAs("admin", false);
    const forbidden = await PATCH(patch(), params());
    expect(forbidden.status).toBe(403);
    expect((await forbidden.json()).error).toMatchObject({
      type: "authorization_error",
      message: OPERATOR_ONLY_ERROR,
    });
    expect(mockOverride).not.toHaveBeenCalled();
    expect(mockDetail).not.toHaveBeenCalled();
  });

  it("2: hide, show and null reach setOperatorOverride; the result is the row", async () => {
    const row = issueFixture();
    mockGet.mockResolvedValue(row);
    for (const value of ["hide", "show", null] as const) {
      const response = await PATCH(patch(JSON.stringify({ operatorOverride: value })), params());
      expect(response.status).toBe(200);
      expect(mockOverride).toHaveBeenLastCalledWith(mockDb, REF, value);
      expect((await response.json()).result).toEqual(row);
    }
  });

  it("3: detailShown true/false and both keys call the matching setters", async () => {
    expect((await PATCH(patch(JSON.stringify({ detailShown: true })), params())).status).toBe(200);
    expect(mockDetail).toHaveBeenLastCalledWith(mockDb, REF, true);
    expect((await PATCH(patch(JSON.stringify({ detailShown: false })), params())).status).toBe(200);
    expect(mockDetail).toHaveBeenLastCalledWith(mockDb, REF, false);
    await PATCH(patch(JSON.stringify({ operatorOverride: "show", detailShown: true })), params());
    expect(mockOverride).toHaveBeenLastCalledWith(mockDb, REF, "show");
    expect(mockDetail).toHaveBeenLastCalledWith(mockDb, REF, true);
  });

  it("4: an unknown ref is 404; a bad body is 400 before any setter", async () => {
    mockOverride.mockResolvedValue(false);
    const missing = await PATCH(patch(), params("NO-9"));
    expect(missing.status).toBe(404);
    expect((await missing.json()).error).toMatchObject({
      type: "validation_error",
      message: "Unknown reference",
    });

    mockOverride.mockClear();
    const badBodies = [
      "{}",
      JSON.stringify({ operatorOverride: "maybe" }),
      JSON.stringify({ extra: 1 }),
      "{not json",
    ];
    for (const body of badBodies) {
      const response = await PATCH(patch(body), params());
      expect(response.status, body).toBe(400);
      expect((await response.json()).error.type, body).toBe("validation_error");
    }
    expect(mockOverride).not.toHaveBeenCalled();
    expect(mockDetail).not.toHaveBeenCalled();
  });

  it("5: no DB is 503; a thrown setter is 500 with a request-id log line", async () => {
    setupCfContext({});
    const missing = await PATCH(patch(), params());
    expect(missing.status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();

    setupCfContext();
    authAs();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockOverride.mockRejectedValue(new Error("d1 unavailable"));
    const response = await PATCH(patch(), params());
    expect(response.status).toBe(500);
    const requestId = (await response.json()).metadata.requestId as string;
    const line = logged.mock.calls
      .map((call) => String(call[0]))
      .find((entry) => entry.includes("public_issues_update_error"));
    expect(line).toBeDefined();
    expect(JSON.parse(line as string)).toMatchObject({
      event: "public_issues_update_error",
      requestId,
      error: "d1 unavailable",
    });
  });

  it("5b: a malformed ref is 404 before any setter", async () => {
    const response = await PATCH(patch(), params("<script>"));
    expect(response.status).toBe(404);
    expect((await response.json()).error.message).toBe("Unknown reference");
    expect(mockOverride).not.toHaveBeenCalled();
    expect(mockDetail).not.toHaveBeenCalled();
  });
});
