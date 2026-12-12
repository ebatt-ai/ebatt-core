/**
 * Route tests for GET|POST /api/v1/admin/public-issues/[ref]/hide (EBATT-951 Sprint 3,
 * SPEC §4.5 + A4; cases 7–8 moved here from the Sprint 2 outline, plus the A4 cases).
 * Mock boundary: authenticateRequest, getPublicIssue and setOperatorOverride only —
 * requirePlatformRole, resolveAdminRequest, hideLinkPath and the HTML shell run for real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { PublicIssue } from "@/lib/public-issues/types";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/public-issues/operator", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/public-issues/operator")>();
  return { ...actual, getPublicIssue: vi.fn(), setOperatorOverride: vi.fn() };
});

import { GET, POST } from "@/app/api/v1/admin/public-issues/[ref]/hide/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { getPublicIssue, hideLinkPath, setOperatorOverride } from "@/lib/public-issues/operator";

const mockAuth = vi.mocked(authenticateRequest);
const mockGet = vi.mocked(getPublicIssue);
const mockSet = vi.mocked(setOperatorOverride);

const REF = "RA-1";
const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
const URL = `http://localhost/api/v1/admin/public-issues/${REF}/hide`;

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

function authAs(
  role: UserRole = "admin",
  isOperatorStaff = true,
  authMethod: "session" | "api_key" = "session",
): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod,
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

function req(method: "GET" | "POST" = "GET"): NextRequest {
  return new NextRequest(URL, { method });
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
    title_public: "Queue stalls <script>alert(1)</script>",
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
  mockSet.mockResolvedValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  clearCfContext();
});

describe("GET|POST /api/v1/admin/public-issues/[ref]/hide", () => {
  it("7a: GET without a session is HTML 401 with Continue and a sign-in return link", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const response = await GET(req(), params());
    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    const body = await response.text();
    const path = hideLinkPath(REF);
    expect(body).toContain(`href="${path}"`);
    expect(body).toContain("Continue");
    expect(body).toContain(`/auth/login?returnTo=${encodeURIComponent(path)}`);
    expect(mockGet).not.toHaveBeenCalled();
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("7b: GET and POST by a non-operator are HTML 403 and write nothing", async () => {
    authAs("admin", false);
    for (const handler of [GET, POST]) {
      const response = await handler(req(handler === POST ? "POST" : "GET"), params());
      expect(response.status).toBe(403);
      expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(await response.text()).toContain("limited to platform operator staff");
    }
    expect(mockGet).not.toHaveBeenCalled();
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("7c: POST without a session or as a non-operator is 401 / 403 HTML and writes nothing", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const denied = await POST(req("POST"), params());
    expect(denied.status).toBe(401);
    expect(await denied.text()).toContain("Sign in to use this link.");

    authAs("admin", false);
    const forbidden = await POST(req("POST"), params());
    expect(forbidden.status).toBe(403);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("8a: GET of a known row is an escaped 200 HTML page and writes nothing", async () => {
    const response = await GET(req(), params());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const body = await response.text();
    expect(body).toContain(REF);
    expect(body).toContain("Queue stalls &lt;script&gt;");
    expect(body).not.toContain("<script");
    expect(body).toContain('method="post"');
    expect(body).toContain('href="/admin-13"');
    expect(mockGet).toHaveBeenCalledWith(mockDb, REF);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("8b: GET of an unknown ref is an HTML 404 and makes no write claim", async () => {
    mockGet.mockResolvedValue(null);
    const response = await GET(req(), params("NO-9"));
    expect(response.status).toBe(404);
    const body = await response.text();
    expect(body).not.toContain('method="post"');
    expect(body).not.toContain("Hidden");
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("8c: POST of a known row stores hide and renders Hidden; an unknown ref is 404", async () => {
    const response = await POST(req("POST"), params());
    expect(response.status).toBe(200);
    expect(mockSet).toHaveBeenCalledTimes(1);
    expect(mockSet).toHaveBeenCalledWith(mockDb, REF, "hide");
    expect(await response.text()).toContain("Hidden");

    mockSet.mockResolvedValue(false);
    const missing = await POST(req("POST"), params("NO-9"));
    expect(missing.status).toBe(404);
  });

  it("8d: an API-key caller is HTML 403 and writes nothing", async () => {
    authAs("admin", true, "api_key");
    const response = await POST(req("POST"), params());
    expect(response.status).toBe(403);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(mockGet).not.toHaveBeenCalled();
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("8e: a malformed ref is an escaped 404 before authentication or any DB read", async () => {
    setupCfContext({});
    const response = await GET(req(), params("<script>alert(1)</script>"));
    expect(response.status).toBe(404);
    const body = await response.text();
    expect(body).toContain("&lt;");
    expect(body).not.toContain("<script");
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("8f: a missing DB binding is an HTML 503", async () => {
    setupCfContext({});
    const response = await GET(req(), params());
    expect(response.status).toBe(503);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await response.text()).toContain("temporarily unavailable");
  });
});
