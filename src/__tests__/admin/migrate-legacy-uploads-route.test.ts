/**
 * EBATT-657 Sprint 2 — POST /api/v1/admin/migrate-legacy-uploads.
 * Order under test: 503 missing binding -> 401 unauth -> 403 role hierarchy ->
 * 403 operator-only (non-member super_admin) -> dryRun default true -> explicit
 * dryRun false. The importer is mocked; this file owns the guard and the
 * body/default contract only (the importer has its own coverage).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockMigrate = vi.fn();
vi.mock("@/lib/project-documents/migration", () => ({
  migrateLegacyUploadsToDocRegister: (...args: unknown[]) => mockMigrate(...args),
}));

const DB = { prepare: vi.fn() };
const R2 = { get: vi.fn() };

const OPERATOR_ACTOR = {
  org: null,
  membershipRole: null,
  projectAccess: null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: true,
};

function authSuccess(role: string, userId = "admin-7") {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId,
      email: "admin@example.com",
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
      actor: OPERATOR_ACTOR,
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function authFailure() {
  return {
    success: false,
    error: "Authentication required",
    status: 401,
  };
}

function setEnv(env: Record<string, unknown>) {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env };
}

function dryRunResult(dryRun: boolean) {
  return { scanned: 3, migrated: 0, skipped: 0, dryRun, errors: [] };
}

async function callMigrate(body?: unknown): Promise<Response> {
  const { POST } = await import(
    "@/app/api/v1/admin/migrate-legacy-uploads/route"
  );
  const url = "https://ebatt.ai/api/v1/admin/migrate-legacy-uploads";
  const req =
    body === undefined
      ? new NextRequest(url, { method: "POST" })
      : new NextRequest(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
  return POST(req);
}

beforeEach(() => {
  setEnv({ DB, PROJECT_DOCS: R2 });
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("POST /api/v1/admin/migrate-legacy-uploads", () => {
  it("should return 503 when the DB binding is missing", async () => {
    setEnv({ PROJECT_DOCS: R2 });

    const res = await callMigrate();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error.type).toBe("internal_error");
    // The binding check precedes auth.
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockMigrate).not.toHaveBeenCalled();
  });

  it("should return 503 when the PROJECT_DOCS binding is missing", async () => {
    setEnv({ DB });

    const res = await callMigrate();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error.type).toBe("internal_error");
    expect(mockMigrate).not.toHaveBeenCalled();
  });

  it("should return 401 for an unauthenticated request", async () => {
    mockAuth.mockResolvedValue(authFailure());

    const res = await callMigrate();
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.type).toBe("authentication_error");
    expect(mockMigrate).not.toHaveBeenCalled();
  });

  it("should return 403 with the hierarchy message for an admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));

    const res = await callMigrate();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toContain("super_admin");
    expect(body.error.message).not.toBe(OPERATOR_ONLY_ERROR);
    expect(mockMigrate).not.toHaveBeenCalled();
  });

  it("should return 403 for a super_admin outside the operator organisation", async () => {
    const base = authSuccess("super_admin");
    mockAuth.mockResolvedValue({
      ...base,
      context: {
        ...base.context,
        actor: { ...OPERATOR_ACTOR, isOperatorStaff: false },
      },
    });

    const res = await callMigrate();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockMigrate).not.toHaveBeenCalled();
  });

  it("should default dryRun to true for a body-less POST", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockMigrate.mockResolvedValue(dryRunResult(true));

    const res = await callMigrate();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.dryRun).toBe(true);
    expect(mockMigrate).toHaveBeenCalledTimes(1);
    expect(mockMigrate).toHaveBeenCalledWith({ db: DB, r2: R2, dryRun: true });
  });

  it("should pass an explicit dryRun false through to the importer", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockMigrate.mockResolvedValue(dryRunResult(false));

    const res = await callMigrate({ dryRun: false });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.dryRun).toBe(false);
    expect(mockMigrate).toHaveBeenCalledTimes(1);
    expect(mockMigrate).toHaveBeenCalledWith({ db: DB, r2: R2, dryRun: false });
  });
});
