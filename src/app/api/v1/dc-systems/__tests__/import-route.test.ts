/**
 * Route-level tests for POST /api/v1/dc-systems/import (EBATT-717 Sprint 4,
 * spec §5 case 7). Mock boundary (the cabinets import-export-routes.test.ts
 * precedent): mock @/lib/api/auth-middleware (drive 401 + role ctx), PARTIAL-
 * mock @/lib/dc-systems/import-export (importDcSystems only); requireRole /
 * response / dataVintageSchema run REAL so status/envelope assertions are
 * meaningful. Each admin case uses a distinct userId — the rate limiter is
 * module-level state shared across cases. NOT a Runtime Acceptance check —
 * vitest mocks the Workers boundary (drawings-500 #304); sprint 4's runtime
 * surface is leg 2370 and the §8.A probe is sprint 6's.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { DcSystemImportOutcome } from "@/lib/dc-systems/import-export";

// --- Mocks (hoisted above imports) ---

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/dc-systems/import-export", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/dc-systems/import-export")
  >("@/lib/dc-systems/import-export");
  return { ...actual, importDcSystems: vi.fn() };
});

import { POST } from "@/app/api/v1/dc-systems/import/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { importDcSystems } from "@/lib/dc-systems/import-export";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

const mockAuth = vi.mocked(authenticateRequest);
const mockImport = vi.mocked(importDcSystems);

// --- CF context + auth helpers (cabinets route-test precedent) ---

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

function setupCfContext(): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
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

function authAs(
  role: UserRole,
  userId: string,
  isOperatorStaff = true,
): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session", userId, email: "admin@ebatt.ai",
      tenantId: "ebatt", role, rateLimitTier: "enterprise",
      actor: {
        org: null, membershipRole: null, projectAccess: null,
        canSeeCost: false, capabilities: [], isOperatorStaff,
      },
    },
    tenant: TENANT,
  });
}

function authFail(status: 401 | 403 | 429 = 401): void {
  mockAuth.mockResolvedValue({
    success: false,
    error: "Authentication required",
    status,
  });
}

// --- Request builder + fixtures ---

const IMPORT_URL = "http://localhost/api/v1/dc-systems/import";
const SAMPLE_CSV = "system_code,battery_voltage\nEBATT-1,108";

function importReq(
  qs: string,
  body: string = SAMPLE_CSV,
  contentType = "text/csv",
): NextRequest {
  return new NextRequest(`${IMPORT_URL}${qs}`, {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
}

const APPLIED_OUTCOME: DcSystemImportOutcome = {
  kind: "applied",
  result: {
    type: "dc_systems", format: "native", totalRows: 3,
    inserted: 1, superseded: 0, withdrawn: 0, unchanged: 2,
    applied: true, complete: true, errors: [], ignoredReviewStatus: 0,
  },
};

const PREVIEW_OUTCOME: DcSystemImportOutcome = {
  kind: "preview",
  result: {
    type: "dc_systems", format: "native", totalRows: 3,
    inserted: 1, superseded: 0, withdrawn: 0, unchanged: 2,
    applied: false, complete: false, errors: [], ignoredReviewStatus: 0,
  },
};

const INVALID_OUTCOME: DcSystemImportOutcome = {
  kind: "invalid",
  result: {
    type: "dc_systems", format: "native", totalRows: 3,
    inserted: 0, superseded: 0, withdrawn: 0, unchanged: 0,
    applied: false, complete: false, ignoredReviewStatus: 0,
    errors: [{ row: 2, field: "currency_type", message: "Invalid enum value" }],
  },
};

const CONFLICT_MESSAGE =
  "The custodian catalogue changed while this file was applied; nothing was written. Export again and retry.";

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
});

afterEach(() => {
  clearCfContext();
});

describe("POST /api/v1/dc-systems/import", () => {
  it("R1: returns 401 when unauthenticated", async () => {
    authFail(401);
    const res = await POST(importReq("?mode=replace"));
    expect(res.status).toBe(401);
    expect((await res.json()).error.type).toBe("authentication_error");
  });

  it("R2: returns 403 for a non-admin (real requireRole) and never reaches importDcSystems", async () => {
    authAs("user", "u-nonadmin");
    const res = await POST(importReq("?mode=replace"));
    expect(res.status).toBe(403);
    expect((await res.json()).error.type).toBe("authorization_error");
    expect(mockImport).not.toHaveBeenCalled();
  });

  it("R2b: refuses a kereru-home admin with the operator-only message", async () => {
    authAs("admin", "u-kereru-admin", false);
    const res = await POST(importReq("?mode=replace"));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockImport).not.toHaveBeenCalled();
  });

  it("R2c: the kereru-home refusal precedes the mode check (403, not 400)", async () => {
    authAs("admin", "u-kereru-admin-nomode", false);
    const res = await POST(importReq(""));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockImport).not.toHaveBeenCalled();
  });

  it("R3: missing mode / mode=append → 400 naming both modes and 'nothing is deleted'", async () => {
    authAs("admin", "u-admin-mode");
    for (const qs of ["", "?mode=append"]) {
      const res = await POST(importReq(qs));
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.type).toBe("validation_error");
      expect(body.error.message).toMatch(/mode=replace/);
      expect(body.error.message).toMatch(/mode=preview/);
      expect(body.error.message).toMatch(/nothing is deleted/);
      expect(body.error.message).toMatch(/operator-custodian/);
      expect(body.error.message).toMatch(/untouched/);
    }
    expect(mockImport).not.toHaveBeenCalled();
  });

  it("R4: invalid data_vintage param → 400", async () => {
    authAs("admin", "u-admin-vintage");
    const res = await POST(importReq("?mode=replace&data_vintage=20x4"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/data_vintage/);
    expect(mockImport).not.toHaveBeenCalled();
  });

  it("R5: multipart content-type → 400 (raw text/csv only, plan D3)", async () => {
    authAs("admin", "u-admin-multipart");
    const res = await POST(
      importReq("?mode=replace", SAMPLE_CSV, "multipart/form-data; boundary=x"),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/multipart/);
    expect(mockImport).not.toHaveBeenCalled();
  });

  it("R6: empty body → 400 'CSV body is empty'", async () => {
    authAs("admin", "u-admin-empty");
    const res = await POST(importReq("?mode=replace", ""));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("CSV body is empty");
    expect(mockImport).not.toHaveBeenCalled();
  });

  it("R7: body over 10MB → 400 size message", async () => {
    authAs("admin", "u-admin-size");
    const res = await POST(importReq("?mode=replace", "x".repeat(10 * 1024 * 1024 + 1)));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/maximum size of 10MB/);
    expect(mockImport).not.toHaveBeenCalled();
  });

  it("R8: the 6th import in the window is rate-limited (429)", async () => {
    authAs("admin", "u-admin-ratelimit");
    mockImport.mockResolvedValue(APPLIED_OUTCOME);
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let i = 0; i < 6; i++) {
      last = await POST(importReq("?mode=replace"));
      statuses.push(last.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect((await last!.json()).error.type).toBe("rate_limit_exceeded");
    expect(mockImport).toHaveBeenCalledTimes(5);
  });

  it("R9: happy path → 200, result passed through, importDcSystems gets body + vintage + preview:false", async () => {
    authAs("admin", "u-admin-happy");
    mockImport.mockResolvedValue(APPLIED_OUTCOME);
    const res = await POST(importReq("?mode=replace&data_vintage=2024"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.applied).toBe(true);
    expect(body.result.inserted).toBe(1);
    expect(mockImport).toHaveBeenCalledTimes(1);
    expect(mockImport.mock.calls[0][2]).toBe(SAMPLE_CSV);
    expect(mockImport.mock.calls[0][3]).toEqual({ dataVintage: "2024", preview: false });
  });

  it("case 7: mode=preview → 200, preview:true, and the result's applied:false passes through", async () => {
    authAs("admin", "u-admin-preview");
    mockImport.mockResolvedValue(PREVIEW_OUTCOME);
    const res = await POST(importReq("?mode=preview"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.applied).toBe(false);
    expect(body.result.complete).toBe(false);
    expect(mockImport.mock.calls[0][3]).toEqual({ dataVintage: undefined, preview: true });
  });

  it("case 7: a forbidden outcome → 403 'Operator staff only — nothing imported'", async () => {
    authAs("admin", "u-admin-forbidden");
    mockImport.mockResolvedValue({ kind: "forbidden" });
    const res = await POST(importReq("?mode=replace"));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe("Operator staff only — nothing imported");
  });

  it("case 7: a conflict outcome → 409 with the retry message", async () => {
    authAs("admin", "u-admin-conflict");
    mockImport.mockResolvedValue({ kind: "conflict" });
    const res = await POST(importReq("?mode=replace"));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe(CONFLICT_MESSAGE);
  });

  it("R10: an invalid outcome → 400 with the full result in error.details (nothing imported)", async () => {
    authAs("admin", "u-admin-rowerr");
    mockImport.mockResolvedValue(INVALID_OUTCOME);
    const res = await POST(importReq("?mode=replace"));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("CSV validation failed — nothing imported");
    expect(body.error.details.applied).toBe(false);
    expect(body.error.details.errors).toHaveLength(1);
    expect(body.error.details.errors[0].row).toBe(2);
    expect(body.error.details.ignoredReviewStatus).toBe(0);
  });
});
