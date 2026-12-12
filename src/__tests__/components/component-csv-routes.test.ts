/**
 * EBATT-580 Sprint 5 (spec §5 S5 cases 1-9). Mock boundary: authenticateRequest
 * and @/lib/components/import-export are mocked; requireRole, response.ts and the
 * rolling-window limiter run REAL (_resetRollingWindow in beforeEach). NOT Runtime
 * Acceptance: RA-580a-i run on a preview.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AuthResult } from "@/lib/api/auth-middleware";
import type { ComponentImportResult } from "@/lib/components/import-export";

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest: vi.fn() }));
vi.mock("@/lib/components/import-export", () => ({ importComponents: vi.fn(), exportComponentsCsv: vi.fn() }));

import { POST } from "@/app/api/v1/components/import/route";
import { GET } from "@/app/api/v1/components/export/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { exportComponentsCsv, importComponents } from "@/lib/components/import-export";
import { _resetRollingWindow } from "@/lib/rate-limit/rolling-window";

const mockAuth = vi.mocked(authenticateRequest);
const mockImport = vi.mocked(importComponents);
const mockExport = vi.mocked(exportComponentsCsv);
const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const cfGlobal = globalThis as Record<symbol, unknown>;
const BASE = "http://localhost/api/v1/components";
const CSV = "id,type\nra-1,rectifier_module\n";
const RESULT: ComponentImportResult = { type: "components", totalRows: 1, imported: 1, updated: 0, skipped: 0, errors: [], ignoredReviewStatus: 0 };
const AUTH_FAIL: AuthResult = { success: false, error: "Authentication required", status: 401 };

function asRole(role: "user" | "admin", tenantId = "kereru"): AuthResult {
  return {
    success: true,
    context: { authMethod: "session", userId: "u1", email: "a@b.c", tenantId, role, rateLimitTier: "free" },
  } as AuthResult;
}

const postCsv = (body: string): Promise<Response> =>
  POST(new NextRequest(`${BASE}/import`, { method: "POST", headers: { "content-type": "text/csv" }, body }));
const postForm = (fd: FormData): Promise<Response> => POST(new NextRequest(`${BASE}/import`, { method: "POST", body: fd }));
const getExport = (query = ""): Promise<Response> => GET(new NextRequest(`${BASE}/export${query}`));

beforeEach(() => {
  _resetRollingWindow();
  vi.clearAllMocks();
  cfGlobal[CF_CONTEXT] = { env: { DB: mockDb } };
  mockAuth.mockResolvedValue(asRole("admin"));
  mockImport.mockResolvedValue(RESULT);
  mockExport.mockResolvedValue("id\n");
});
afterEach(() => {
  delete cfGlobal[CF_CONTEXT];
});

describe("POST /api/v1/components/import", () => {
  it.each<[string, () => void, number, string]>([
    ["authentication fails", () => { mockAuth.mockResolvedValue(AUTH_FAIL); }, 401, "authentication_error"],
    ["the caller's role is user", () => { mockAuth.mockResolvedValue(asRole("user")); }, 403, "authorization_error"],
  ])("should reject without importing when %s", async (_label, arrange, status, type) => {
    arrange();
    const res = await postCsv(CSV);
    expect(res.status).toBe(status);
    expect((await res.json()).error.type).toBe(type);
    expect(mockImport).not.toHaveBeenCalled();
  });

  it.each([["   \n", "CSV body is empty"], ["x".repeat(2 * 1024 * 1024 + 1), "CSV exceeds 2 MB"]])(
    "should answer 400 for an empty or oversized body (%#)", async (body, message) => {
      const res = await postCsv(body);
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toBe(message);
      expect(mockImport).not.toHaveBeenCalled();
    });

  it("should forward auth.context.tenantId and pass the result through on a text/csv body", async () => {
    const res = await postCsv(CSV);
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(mockImport).toHaveBeenCalledWith(mockDb, "kereru", CSV);
    expect(json.result).toEqual(RESULT);
    expect(json.metadata.standard).toBe("EBATT-580");
  });

  it("should read the multipart file field, and answer 400 when it is missing", async () => {
    const withFile = new FormData();
    withFile.append("file", new File([CSV], "c.csv", { type: "text/csv" }));
    expect((await postForm(withFile)).status).toBe(200);
    expect(mockImport).toHaveBeenCalledWith(mockDb, "kereru", CSV);
    const noFile = new FormData();
    noFile.append("note", "hello");
    const res = await postForm(noFile);
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error.type).toBe("validation_error");
    expect(json.error.message).toBe("No file field in multipart form data");
  });

  it("should answer 429 with retryAfterSec on the 11th import within the window", async () => {
    for (let i = 0; i < 10; i++) expect((await postCsv(CSV)).status).toBe(200);
    const res = await postCsv(CSV);
    const json = await res.json();
    expect(res.status).toBe(429);
    expect(json.error.type).toBe("rate_limit_exceeded");
    expect(json.error.details.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(mockImport).toHaveBeenCalledTimes(10);
  });

  it("should not count rejected 400/403 calls against the budget", async () => {
    for (let i = 0; i < 3; i++) expect((await postCsv("")).status).toBe(400);
    mockAuth.mockResolvedValueOnce(asRole("user"));
    expect((await postCsv(CSV)).status).toBe(403);
    for (let i = 0; i < 10; i++) expect((await postCsv(CSV)).status).toBe(200);
  });
});

describe("GET /api/v1/components/export", () => {
  it.each<[string, () => void, number]>([
    ["authentication fails", () => { mockAuth.mockResolvedValue(AUTH_FAIL); }, 401],
    ["the caller's role is user", () => { mockAuth.mockResolvedValue(asRole("user")); }, 403],
  ])("should reject when %s", async (_label, arrange, status) => {
    arrange();
    expect((await getExport()).status).toBe(status);
    expect(mockExport).not.toHaveBeenCalled();
  });

  it("should answer 400 validation_error with details.issues for an unknown type", async () => {
    const res = await getExport("?type=not_a_type");
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error.type).toBe("validation_error");
    expect(Array.isArray(json.error.details.issues)).toBe(true);
  });

  it("should answer the CSV as a dated no-store attachment for the caller's tenant", async () => {
    const res = await getExport();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="ebatt-components-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(await res.text()).toBe("id\n");
    expect(mockExport).toHaveBeenCalledWith(mockDb, "kereru", {
      type: undefined, sector: "dc_power", reviewStatus: "all", series: undefined,
    });
  });
});
