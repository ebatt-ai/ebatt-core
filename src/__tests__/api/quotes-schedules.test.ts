/**
 * Buyer technical-schedule API tests (EBATT-333 Sprint 2, SPEC §Sprint 2 cases).
 *
 * POST/GET  /api/v1/quotes/[id]/schedules
 * DELETE    /api/v1/quotes/[id]/schedules/[scheduleId]
 *
 * Mocks auth + doc-register write primitives + storage + the schedule-queries
 * link layer; the only real DB touch is the ownership JOIN, driven by a
 * configurable `first()` mock. Mirrors the mock pattern in
 * src/__tests__/api/vendor-routes.test.ts and src/__tests__/doc-register/save-velocity.test.ts.
 *
 * Cases (map 1:1 to SPEC §Sprint 2):
 *   1. owner attaches → 201, link direction='blank' / manufacturer_id=null
 *   2. GET returns the blank → 200, one schedule row
 *   3. non-owner → 404, no doc/upload writes
 *   4. RFQ with project_id NULL → 404 + project-required message
 *   5. DELETE by owner removes a blank; DELETE of a completed link → 404 (not called)
 *   6. missing file → 400; auth failure → 401
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

// --- Mocks ---

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockCreateDoc = vi.fn();
const mockCreateVersion = vi.fn();
vi.mock("@/lib/doc-register/queries", () => ({
  createDocInRegister: (...args: unknown[]) => mockCreateDoc(...args),
  createDocVersion: (...args: unknown[]) => mockCreateVersion(...args),
}));

const mockUpload = vi.fn();
vi.mock("@/lib/doc-register/storage", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/doc-register/storage")
  >("@/lib/doc-register/storage");
  return {
    ...actual, // keep the real MAX_UPLOAD_BYTES constant
    uploadAndFinalize: (...args: unknown[]) => mockUpload(...args),
  };
});

const mockCreateLink = vi.fn();
const mockListSchedules = vi.fn();
const mockGetLink = vi.fn();
const mockDeleteLink = vi.fn();
vi.mock("@/lib/quotes/schedule-queries", () => ({
  createScheduleLink: (...args: unknown[]) => mockCreateLink(...args),
  listScheduleDocsForRfq: (...args: unknown[]) => mockListSchedules(...args),
  getScheduleLink: (...args: unknown[]) => mockGetLink(...args),
  deleteScheduleLink: (...args: unknown[]) => mockDeleteLink(...args),
}));

// --- Env / DB mock ---
// The only direct DB call in the routes is the ownership JOIN; its `first()`
// resolves to `mockOwnershipFirst`. Everything else goes through mocked modules.
const mockOwnershipFirst = vi.fn();
const mockDb = {
  prepare: vi.fn(() => ({
    bind: vi.fn(() => ({
      first: mockOwnershipFirst,
      run: vi.fn(async () => ({ success: true })),
    })),
  })),
};

function authSuccess(userId: string) {
  return {
    success: true,
    context: {
      authMethod: "session" as const,
      userId,
      email: `${userId}@ebatt.ai`,
      tenantId: "ebatt",
      role: "user" as const,
      rateLimitTier: "free" as const,
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function attachRequest(quoteId: string, withFile = true): NextRequest {
  const form = new FormData();
  if (withFile) {
    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "sched.pdf", {
      type: "application/pdf",
    });
    form.append("file", file);
  }
  const req = new Request(`https://ebatt.ai/api/v1/quotes/${quoteId}/schedules`, {
    method: "POST",
    body: form,
  });
  return req as unknown as NextRequest;
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb, PROJECT_DOCS: { put: vi.fn() } } };
  // Sensible happy-path defaults; individual tests override as needed.
  mockAuth.mockImplementation(async () => authSuccess("owner-1"));
  mockOwnershipFirst.mockResolvedValue({
    project_id: "proj-1",
    tenant_id: "ebatt",
  });
  mockCreateDoc.mockResolvedValue({ id: "doc-1" });
  mockUpload.mockResolvedValue({
    sha256: "a".repeat(64),
    r2Key: "objects/" + "a".repeat(64),
    fileSizeBytes: 4,
  });
  mockCreateVersion.mockResolvedValue({ success: true });
  mockCreateLink.mockResolvedValue("link-1");
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("POST /api/v1/quotes/[id]/schedules (attach blank)", () => {
  it("case 1: owner attaches → 201 with { scheduleId, docId }; links a blank", async () => {
    const { POST } = await import(
      "@/app/api/v1/quotes/[id]/schedules/route"
    );
    const res = await POST(attachRequest("rfq-1"), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result).toEqual({ scheduleId: "link-1", docId: "doc-1" });

    expect(mockCreateDoc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        docType: "TECH_SCHEDULE",
        originator: "USER",
        projectId: "proj-1",
        tenantId: "ebatt",
      }),
    );
    expect(mockCreateLink).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        quoteRequestId: "rfq-1",
        manufacturerId: null,
        docId: "doc-1",
        direction: "blank",
      }),
    );
  });

  it("case 3: non-owner → 404 and no doc/upload writes", async () => {
    mockOwnershipFirst.mockResolvedValueOnce(null);
    const { POST } = await import(
      "@/app/api/v1/quotes/[id]/schedules/route"
    );
    const res = await POST(attachRequest("rfq-x"), {
      params: Promise.resolve({ id: "rfq-x" }),
    });
    expect(res.status).toBe(404);
    expect(mockCreateDoc).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockCreateLink).not.toHaveBeenCalled();
  });

  it("case 4: RFQ with no project_id → 404 with the project-required message", async () => {
    mockOwnershipFirst.mockResolvedValueOnce(null);
    const { POST } = await import(
      "@/app/api/v1/quotes/[id]/schedules/route"
    );
    const res = await POST(attachRequest("rfq-unlinked"), {
      params: Promise.resolve({ id: "rfq-unlinked" }),
    });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.message).toBe("RFQ not found or not linked to a project");
  });

  it("case 6a: missing file → 400", async () => {
    const { POST } = await import(
      "@/app/api/v1/quotes/[id]/schedules/route"
    );
    const res = await POST(attachRequest("rfq-1", false), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(400);
    expect(mockCreateDoc).not.toHaveBeenCalled();
  });

  it("case 6b: auth failure → 401", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Authentication required",
      status: 401,
    });
    const { POST } = await import(
      "@/app/api/v1/quotes/[id]/schedules/route"
    );
    const res = await POST(attachRequest("rfq-1"), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(401);
    expect(mockOwnershipFirst).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/quotes/[id]/schedules (list)", () => {
  it("case 2: owner GET → 200 listing the blank", async () => {
    mockListSchedules.mockResolvedValueOnce([
      {
        linkId: "link-1",
        quoteRequestId: "rfq-1",
        manufacturerId: null,
        manufacturerName: null,
        direction: "blank",
        docId: "doc-1",
        title: "sched.pdf",
        filename: "sched.pdf",
        fileSizeBytes: 4,
        createdBy: "owner-1",
        createdAt: 1000,
      },
    ]);
    const { GET } = await import(
      "@/app/api/v1/quotes/[id]/schedules/route"
    );
    const req = new NextRequest("https://ebatt.ai/api/v1/quotes/rfq-1/schedules");
    const res = await GET(req, { params: Promise.resolve({ id: "rfq-1" }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.schedules).toHaveLength(1);
    expect(body.result.schedules[0].direction).toBe("blank");
  });

  it("non-owner GET → 404", async () => {
    mockOwnershipFirst.mockResolvedValueOnce(null);
    const { GET } = await import(
      "@/app/api/v1/quotes/[id]/schedules/route"
    );
    const req = new NextRequest("https://ebatt.ai/api/v1/quotes/rfq-x/schedules");
    const res = await GET(req, { params: Promise.resolve({ id: "rfq-x" }) });
    expect(res.status).toBe(404);
    expect(mockListSchedules).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/v1/quotes/[id]/schedules/[scheduleId] (remove blank)", () => {
  it("case 5a: owner deletes a blank link → 200, deleteScheduleLink called", async () => {
    mockGetLink.mockResolvedValueOnce({
      linkId: "link-1",
      quoteRequestId: "rfq-1",
      manufacturerId: null,
      manufacturerName: null,
      direction: "blank",
      docId: "doc-1",
      title: "sched.pdf",
      filename: "sched.pdf",
      fileSizeBytes: 4,
      createdBy: "owner-1",
      createdAt: 1000,
    });
    mockOwnershipFirst.mockResolvedValueOnce({ ok: 1 });
    const { DELETE } = await import(
      "@/app/api/v1/quotes/[id]/schedules/[scheduleId]/route"
    );
    const req = new NextRequest(
      "https://ebatt.ai/api/v1/quotes/rfq-1/schedules/link-1",
      { method: "DELETE" },
    );
    const res = await DELETE(req, {
      params: Promise.resolve({ id: "rfq-1", scheduleId: "link-1" }),
    });
    expect(res.status).toBe(200);
    expect(mockDeleteLink).toHaveBeenCalledWith(expect.anything(), "link-1");
  });

  it("case 5b: DELETE of a completed link → 404, deleteScheduleLink NOT called", async () => {
    mockGetLink.mockResolvedValueOnce({
      linkId: "link-2",
      quoteRequestId: "rfq-1",
      manufacturerId: 42,
      manufacturerName: "Acme",
      direction: "completed",
      docId: "doc-2",
      title: "completed.pdf",
      filename: "completed.pdf",
      fileSizeBytes: 8,
      createdBy: "mu-1",
      createdAt: 2000,
    });
    mockOwnershipFirst.mockResolvedValueOnce({ ok: 1 });
    const { DELETE } = await import(
      "@/app/api/v1/quotes/[id]/schedules/[scheduleId]/route"
    );
    const req = new NextRequest(
      "https://ebatt.ai/api/v1/quotes/rfq-1/schedules/link-2",
      { method: "DELETE" },
    );
    const res = await DELETE(req, {
      params: Promise.resolve({ id: "rfq-1", scheduleId: "link-2" }),
    });
    expect(res.status).toBe(404);
    expect(mockDeleteLink).not.toHaveBeenCalled();
  });

  it("DELETE by non-owner → 404 (ownership gate), link never read", async () => {
    mockOwnershipFirst.mockResolvedValueOnce(null);
    const { DELETE } = await import(
      "@/app/api/v1/quotes/[id]/schedules/[scheduleId]/route"
    );
    const req = new NextRequest(
      "https://ebatt.ai/api/v1/quotes/rfq-x/schedules/link-1",
      { method: "DELETE" },
    );
    const res = await DELETE(req, {
      params: Promise.resolve({ id: "rfq-x", scheduleId: "link-1" }),
    });
    expect(res.status).toBe(404);
    expect(mockGetLink).not.toHaveBeenCalled();
    expect(mockDeleteLink).not.toHaveBeenCalled();
  });
});
