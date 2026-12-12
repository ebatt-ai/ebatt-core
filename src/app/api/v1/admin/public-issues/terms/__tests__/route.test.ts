/**
 * Route tests for GET|POST|DELETE /api/v1/admin/public-issues/terms (EBATT-951 Sprint 4,
 * SPEC §4.6, cases 1–7). Mock boundary: authenticateRequest and the three operator module
 * functions only — requirePlatformRole and the response envelope run for real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { RedactionTerm } from "@/lib/public-issues/types";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/public-issues/operator", () => ({
  listTerms: vi.fn(),
  saveTerm: vi.fn(),
  removeTerm: vi.fn(),
}));

import { DELETE, GET, POST } from "@/app/api/v1/admin/public-issues/terms/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { listTerms, removeTerm, saveTerm } from "@/lib/public-issues/operator";

const mockAuth = vi.mocked(authenticateRequest);
const mockList = vi.mocked(listTerms);
const mockSave = vi.mocked(saveTerm);
const mockRemove = vi.mocked(removeTerm);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
const URL = "http://localhost/api/v1/admin/public-issues/terms";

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

const get = (): NextRequest => new NextRequest(URL);
const post = (body = JSON.stringify({ term: "Acme", kind: "name" })): NextRequest =>
  new NextRequest(URL, { method: "POST", body, headers: { "content-type": "application/json" } });
const remove = (query = "?term=Acme"): NextRequest =>
  new NextRequest(`${URL}${query}`, { method: "DELETE" });

// any: the test reads arbitrary envelope fields; the response type is not the subject here.
async function json(response: Response): Promise<any> {
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
  authAs();
  mockList.mockResolvedValue([{ term: "Acme", kind: "name" }]);
  mockSave.mockResolvedValue(undefined);
  mockRemove.mockResolvedValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  clearCfContext();
});

describe("/api/v1/admin/public-issues/terms", () => {
  it("1: a failed authentication is 401 on GET, POST and DELETE and calls nothing", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    for (const response of [await GET(get()), await POST(post()), await DELETE(remove())]) {
      expect(response.status).toBe(401);
      expect((await json(response)).error.type).toBe("authentication_error");
    }
    expect(mockList).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("2: a non-operator admin is 403 on every handler and calls nothing", async () => {
    authAs("admin", false);
    for (const response of [await GET(get()), await POST(post()), await DELETE(remove())]) {
      expect(response.status).toBe(403);
      expect((await json(response)).error).toMatchObject({
        type: "authorization_error",
        message: OPERATOR_ONLY_ERROR,
      });
    }
    expect(mockList).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("3: GET forwards the rows unchanged and names the standard", async () => {
    const fixture: RedactionTerm[] = [{ term: "Acme", kind: "name" }];
    mockList.mockResolvedValue(fixture);
    const response = await GET(get());
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.result.terms).toEqual(fixture);
    expect(body.metadata.standard).toBe("EBATT-951");
    expect(mockList).toHaveBeenCalledWith(mockDb);
  });

  it("4: POST trims the term and echoes the stored values", async () => {
    const response = await POST(post(JSON.stringify({ term: "  Acme  ", kind: "name" })));
    expect(response.status).toBe(200);
    expect((await json(response)).result).toEqual({ term: "Acme", kind: "name" });
    expect(mockSave).toHaveBeenCalledWith(mockDb, "Acme", "name");
  });

  it("5: a short, long, wrong-kind, extra-key or non-JSON body is 400 and writes nothing", async () => {
    const bodies = [
      JSON.stringify({ term: "abc", kind: "name" }),
      JSON.stringify({ term: "a".repeat(65), kind: "name" }),
      JSON.stringify({ term: "Acme", kind: "other" }),
      JSON.stringify({ term: "Acme", kind: "name", extra: 1 }),
      "{not json",
    ];
    for (const body of bodies) {
      const response = await POST(post(body));
      expect(response.status, body).toBe(400);
      expect((await json(response)).error.type, body).toBe("validation_error");
    }
    expect(mockSave).not.toHaveBeenCalled();
  });

  it("6: DELETE maps true and false; a missing or short term is 400 without a call", async () => {
    expect((await DELETE(remove("?term=Acme"))).status).toBe(200);
    expect((await json(await DELETE(remove("?term=Acme")))).result).toEqual({ removed: true });
    expect(mockRemove).toHaveBeenCalledWith(mockDb, "Acme");

    mockRemove.mockResolvedValue(false);
    expect((await json(await DELETE(remove("?term=Acme")))).result).toEqual({ removed: false });

    mockRemove.mockClear();
    for (const query of ["", "?term=abc", "?term="]) {
      const response = await DELETE(remove(query));
      expect(response.status, query).toBe(400);
      expect((await json(response)).error.type, query).toBe("validation_error");
    }
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("7: no DB is 503 before auth; a rejected list is 500 with a request-id log line", async () => {
    setupCfContext({});
    const missing = await GET(get());
    expect(missing.status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();

    setupCfContext();
    authAs();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockList.mockRejectedValue(new Error("d1 unavailable"));
    const response = await GET(get());
    expect(response.status).toBe(500);
    const body = await json(response);
    expect(body.error.type).toBe("internal_error");
    const requestId = body.metadata.requestId as string;
    const line = logged.mock.calls
      .map((call) => String(call[0]))
      .find((entry) => entry.includes("public_issues_terms_error"));
    expect(line).toBeDefined();
    expect(JSON.parse(line as string)).toMatchObject({
      event: "public_issues_terms_error",
      requestId,
      error: "d1 unavailable",
    });
  });
});
