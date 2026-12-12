/**
 * Route tests for GET|PUT /api/v1/admin/public-issues/sources (EBATT-951 Sprint 4, SPEC §4.7 with
 * A1 and A11, cases 1–9). Mock boundary: authenticateRequest, listSources, saveSource and
 * releaseBacklog only — requirePlatformRole and the envelope run for real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { PublicIssueSource } from "@/lib/public-issues/types";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/public-issues/operator", () => ({
  listSources: vi.fn(),
  saveSource: vi.fn(),
  releaseBacklog: vi.fn(),
}));

import { GET, PUT } from "@/app/api/v1/admin/public-issues/sources/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import {
  listSources,
  releaseBacklog,
  saveSource,
  type SaveSourceResult,
} from "@/lib/public-issues/operator";

const mockAuth = vi.mocked(authenticateRequest);
const mockList = vi.mocked(listSources);
const mockSave = vi.mocked(saveSource);
const mockRelease = vi.mocked(releaseBacklog);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
const URL = "http://localhost/api/v1/admin/public-issues/sources";
const NOTICE = "2026-01-01T00:00:00.000Z";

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

function sourceFixture(overrides: Partial<PublicIssueSource> = {}): PublicIssueSource {
  return {
    source: "RA5050",
    owner: "ra5050-owner",
    repo: "ra5050-repo",
    prefix: "RA5050",
    notice_live_at: NOTICE,
    backlog_released: 0,
    last_synced_at: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

function sourceBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source: " RA5050 ",
    owner: " ra5050-owner ",
    repo: " ra5050-repo ",
    prefix: " RA5050 ",
    noticeLiveAt: NOTICE,
    ...overrides,
  };
}

const get = (): NextRequest => new NextRequest(URL);
const put = (body: unknown = sourceBody()): NextRequest =>
  new NextRequest(URL, {
    method: "PUT",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

// any: the test reads arbitrary envelope fields; the response type is not the subject here.
async function json(response: Response): Promise<any> {
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
  authAs();
  mockList.mockResolvedValue([sourceFixture()]);
  mockSave.mockResolvedValue({ ok: true });
  mockRelease.mockResolvedValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  clearCfContext();
});

describe("/api/v1/admin/public-issues/sources", () => {
  it("1: a failed authentication is 401 on GET and PUT and calls nothing", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    for (const response of [await GET(get()), await PUT(put())]) {
      expect(response.status).toBe(401);
      expect((await json(response)).error.type).toBe("authentication_error");
    }
    expect(mockList).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockRelease).not.toHaveBeenCalled();
  });

  it("2: a non-operator admin is 403 on GET and PUT and calls nothing", async () => {
    authAs("admin", false);
    for (const response of [await GET(get()), await PUT(put())]) {
      expect(response.status).toBe(403);
      expect((await json(response)).error).toMatchObject({
        type: "authorization_error",
        message: OPERATOR_ONLY_ERROR,
      });
    }
    expect(mockList).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockRelease).not.toHaveBeenCalled();
  });

  it("3: GET forwards the rows unchanged and names the standard", async () => {
    const fixture = [sourceFixture()];
    mockList.mockResolvedValue(fixture);
    const response = await GET(get());
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.result.sources).toEqual(fixture);
    expect(body.metadata.standard).toBe("EBATT-951");
    expect(mockList).toHaveBeenCalledWith(mockDb);
  });

  it("4: a plain PUT saves the five trimmed fields and never releases", async () => {
    const response = await PUT(put());
    expect(response.status).toBe(200);
    expect((await json(response)).result).toEqual({ saved: true });
    expect(mockSave).toHaveBeenCalledWith(mockDb, {
      source: "RA5050",
      owner: "ra5050-owner",
      repo: "ra5050-repo",
      prefix: "RA5050",
      noticeLiveAt: NOTICE,
    });
    expect(mockRelease).not.toHaveBeenCalled();
  });

  it("5: a release without the security tick is 400 on securityLabelled before any write", async () => {
    const response = await PUT(put(sourceBody({ releaseBacklog: true })));
    expect(response.status).toBe(400);
    const body = await json(response);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.details.issues.map((issue: { path: string }) => issue.path)).toContain(
      "securityLabelled",
    );
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockRelease).not.toHaveBeenCalled();
  });

  it("6: a confirmed release saves then releases; a false release is 409", async () => {
    const response = await PUT(put(sourceBody({ releaseBacklog: true, securityLabelled: true })));
    expect(response.status).toBe(200);
    expect((await json(response)).result).toEqual({ saved: true });
    expect(mockSave.mock.invocationCallOrder[0]).toBeLessThan(
      mockRelease.mock.invocationCallOrder[0] as number,
    );
    expect(mockRelease).toHaveBeenCalledWith(mockDb, "RA5050");

    mockRelease.mockResolvedValue(false);
    const vanished = await PUT(put(sourceBody({ releaseBacklog: true, securityLabelled: true })));
    expect(vanished.status).toBe(409);
    expect((await json(vanished)).error).toMatchObject({
      type: "validation_error",
      message: "Source not found",
    });
  });

  it("7: every typed save failure is a 409 naming the conflict or the frozen fields", async () => {
    const failures: {
      result: Extract<SaveSourceResult, { ok: false }>;
      message: string;
      details: Record<string, unknown>;
    }[] = [
      {
        result: { ok: false, reason: "repository_conflict", conflictSource: "OTHER" },
        message: "Repository is already used by source OTHER",
        details: { reason: "repository_conflict", conflictSource: "OTHER" },
      },
      {
        result: { ok: false, reason: "prefix_conflict", conflictSource: "OTHER" },
        message: "Prefix is already used by source OTHER",
        details: { reason: "prefix_conflict", conflictSource: "OTHER" },
      },
      {
        result: { ok: false, reason: "identity_frozen", fields: ["owner", "prefix"] },
        message: "A source's owner, repo and prefix are fixed after creation",
        details: { reason: "identity_frozen", fields: ["owner", "prefix"] },
      },
    ];
    for (const failure of failures) {
      mockSave.mockResolvedValue(failure.result);
      const response = await PUT(put());
      expect(response.status, failure.result.reason).toBe(409);
      expect((await json(response)).error, failure.result.reason).toMatchObject({
        type: "validation_error",
        message: failure.message,
        details: failure.details,
      });
    }
    expect(mockRelease).not.toHaveBeenCalled();
  });

  it("8: bad identity, prefix, date, an extra key or non-JSON is 400 and writes nothing", async () => {
    const bodies: unknown[] = [
      sourceBody({ owner: "ra 5050" }),
      sourceBody({ owner: "." }),
      sourceBody({ repo: ".." }),
      sourceBody({ prefix: "RA-5050" }),
      sourceBody({ prefix: "RA505050505050505050505" }),
      sourceBody({ noticeLiveAt: "2026-01-01" }),
      sourceBody({ extra: 1 }),
      "{not json",
    ];
    for (const body of bodies) {
      const response = await PUT(put(body));
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect((await json(response)).error.type, JSON.stringify(body)).toBe("validation_error");
    }
    expect(mockSave).not.toHaveBeenCalled();
  });

  it("9: no DB is 503 before auth; a rejected list is 500 with a request-id log line", async () => {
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
      .find((entry) => entry.includes("public_issues_sources_error"));
    expect(line).toBeDefined();
    expect(JSON.parse(line as string)).toMatchObject({
      event: "public_issues_sources_error",
      requestId,
      error: "d1 unavailable",
    });
  });
});
