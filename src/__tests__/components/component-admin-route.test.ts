/**
 * Route tests for PATCH /api/v1/admin/components/[id] (EBATT-570 Sprint 6, spec
 * S6 cases 1-6). Mock boundary: authenticateRequest, getComponentById and
 * updateComponentAdminFields are mocked; canWriteComponent, requireRole and
 * response.ts run REAL. NOT Runtime Acceptance: §8.A legs RA-570f-k run on a preview.
 * EBATT-704: a body that names review_status is refused before the row lookup.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AuthResult } from "@/lib/api/auth-middleware";
import type { PowerComponentInput } from "@/lib/components/types";

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest: vi.fn() }));
vi.mock("@/lib/components/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/components/queries")>()),
  getComponentById: vi.fn(),
  updateComponentAdminFields: vi.fn(),
}));

import { PATCH } from "@/app/api/v1/admin/components/[id]/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  getComponentById, REVIEW_STATUS_READ_ONLY_MESSAGE, updateComponentAdminFields,
} from "@/lib/components/queries";

const mockAuth = vi.mocked(authenticateRequest);
const mockGet = vi.mocked(getComponentById);
const mockUpdate = vi.mocked(updateComponentAdminFields);
const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const cfGlobal = globalThis as Record<symbol, unknown>;
const ID = "eltek-subrack-a";
const row = (overrides: Partial<PowerComponentInput> = {}): PowerComponentInput =>
  ({ id: ID, tenant_id: null, review_status: "unreviewed", ...overrides }) as PowerComponentInput;

function asRole(role: "user" | "admin", tenantId = "ebatt"): AuthResult {
  return {
    success: true,
    context: { authMethod: "session", userId: "u1", email: "a@b.c", tenantId, role, rateLimitTier: "free" },
  } as AuthResult;
}

function patch(id: string, body: string): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/v1/admin/components/${encodeURIComponent(id)}`, { method: "PATCH", body });
  return PATCH(req, { params: Promise.resolve({ id }) });
}

describe("PATCH /api/v1/admin/components/[id]", () => {
  beforeEach(() => {
    cfGlobal[CF_CONTEXT] = { env: { DB: mockDb } };
    mockAuth.mockResolvedValue(asRole("admin"));
    mockUpdate.mockResolvedValue(true);
  });
  afterEach(() => {
    vi.clearAllMocks();
    delete cfGlobal[CF_CONTEXT];
  });

  it.each<[string, () => void, number, string]>([
    ["the DB binding is absent", () => { delete cfGlobal[CF_CONTEXT]; }, 503, "internal_error"],
    ["authentication fails (status passed through)",
      () => { mockAuth.mockResolvedValue({ success: false, error: "x", status: 401 }); }, 401, "authentication_error"],
    ["the caller's role is user", () => { mockAuth.mockResolvedValue(asRole("user")); }, 403, "authorization_error"],
    ["the row is not visible to the caller", () => { mockGet.mockResolvedValue(null); }, 404, "validation_error"],
    ["the row is outside the caller tenant's write scope (D5)",
      () => { mockGet.mockResolvedValue(row({ tenant_id: "kereru" })); }, 403, "authorization_error"],
  ])("should refuse without updating when %s", async (_case, setup, status, type) => {
    setup();
    const res = await patch(ID, '{"description":"x"}');
    expect(res.status).toBe(status);
    expect((await res.json()).error.type).toBe(type);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("should not read the row when the role check fails", async () => {
    mockAuth.mockResolvedValue(asRole("user"));
    await patch(ID, '{"description":"x"}');
    expect(mockGet).not.toHaveBeenCalled();
  });

  it.each([
    ["verified"], ["unreviewed"], ["approved"],
  ])("should refuse review_status %s with the read-only message before any row lookup", async (reviewStatus) => {
    const res = await patch(ID, JSON.stringify({ review_status: reviewStatus }));
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe(REVIEW_STATUS_READ_ONLY_MESSAGE);
    expect(mockGet).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("should refuse a body that names review_status even alongside a description", async () => {
    const res = await patch(ID, '{"review_status":"unreviewed","description":"x"}');
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error.message).toBe(REVIEW_STATUS_READ_ONLY_MESSAGE);
    expect(mockGet).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it.each([
    [ID, "{"], [ID, "{}"], [ID, '{"power_w":1}'], [ID, '{"description":"x","power_w":1}'],
    ["Bad Id", '{"description":"x"}'],
  ])("should return 400 validation_error for id %s body %s without updating", async (id, body) => {
    const res = await patch(id, body);
    expect(res.status).toBe(400);
    expect((await res.json()).error.type).toBe("validation_error");
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("should update a global row for a default-tenant admin and return the re-read row", async () => {
    mockGet.mockResolvedValueOnce(row()).mockResolvedValueOnce(row({ description: "x" }));
    const res = await patch(ID, '{"description":"x"}');
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith(mockDb, ID, { description: "x" });
    expect(body.result.component).toEqual(row({ description: "x" }));
    expect(body.metadata.standard).toBe("EBATT-570");
  });

  it("should return 404 when the row is gone on the re-read after the update", async () => {
    mockGet.mockResolvedValueOnce(row()).mockResolvedValueOnce(null);
    expect((await patch(ID, '{"description":"x"}')).status).toBe(404);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });
});
