/**
 * Vendor technical-schedule WRITE API tests (EBATT-333 Sprint 5, SPEC §Sprint 5).
 *
 * POST /api/v1/manufacturer/rfqs/[id]/schedules — a targeted vendor uploads a
 * COMPLETED schedule; the file is filed into the BUYER's project register
 * (`originator='SUPPLIER'`, `user_id` = RFQ owner, all server-derived) and linked
 * `direction='completed'`, `manufacturer_id` = this vendor.
 *
 * Mocks the manufacturer auth middleware, the RFQ-authz JOIN
 * (`getManufacturerRfqById`), the schedule-queries link layer, and the
 * doc-register write primitives + storage. The POST makes TWO direct DB `first()`
 * calls (buyer owner-derive on `project_contexts`, then vendor-name on
 * `manufacturers`); the `prepare` mock switches on the SQL text rather than call
 * order (R4). `MAX_UPLOAD_BYTES` is mocked to a small value so the 413 branch is
 * exercised with a tiny file instead of a real >50 MiB allocation.
 *
 * Cases (map 1:1 to the Sprint 5 plan §Phase 4):
 *   1. targeted sales_rep uploads → 201; SUPPLIER doc in buyer project + completed link
 *   2. viewer role → 403; no doc/upload/link writes
 *   3. non-targeted vendor → 404; no writes
 *   4. over-size file → 413; no doc created
 *   5. missing file → 400
 *   6. unauthenticated → 401; RFQ authz never reached
 *   7. non-allowlisted content-type (text/html) → 415; no writes (SEC-333-S5-01)
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

// --- Mocks ---

const mockAuth = vi.fn();
vi.mock("@/lib/api/manufacturer-auth-middleware", () => ({
  authenticateManufacturerRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockGetRfq = vi.fn();
vi.mock("@/lib/quotes/manufacturer-queries", () => ({
  getManufacturerRfqById: (...args: unknown[]) => mockGetRfq(...args),
}));

const mockCreateLink = vi.fn();
vi.mock("@/lib/quotes/schedule-queries", () => ({
  createScheduleLink: (...args: unknown[]) => mockCreateLink(...args),
  // The route also imports listScheduleDocsForRfq (used by GET, not POST).
  listScheduleDocsForRfq: vi.fn(),
}));

const mockCreateDoc = vi.fn();
const mockCreateVersion = vi.fn();
vi.mock("@/lib/doc-register/queries", () => ({
  createDocInRegister: (...args: unknown[]) => mockCreateDoc(...args),
  createDocVersion: (...args: unknown[]) => mockCreateVersion(...args),
}));

const mockUpload = vi.fn();
vi.mock("@/lib/doc-register/storage", () => ({
  // Small cap: the 413 branch is exercised with a tiny over-size file rather
  // than allocating a real >50 MiB ArrayBuffer in the test.
  MAX_UPLOAD_BYTES: 16,
  uploadAndFinalize: (...args: unknown[]) => mockUpload(...args),
}));

// --- Env / DB / R2 mock ---
// The POST's only direct DB calls are the buyer owner-derive (on project_contexts)
// and the vendor-name lookup (on manufacturers). `first()` receives the SQL text
// and resolves per-query (R4). Everything else goes through mocked modules.
const mockFirst = vi.fn();
const mockDb = {
  prepare: vi.fn((sql: string) => ({
    bind: vi.fn(() => ({
      first: () => mockFirst(sql),
    })),
  })),
};

function mfrAuth(manufacturerId: number, role = "sales_rep") {
  return {
    success: true,
    context: {
      manufacturerId,
      manufacturerUserId: `mu-${manufacturerId}`,
      email: `vendor${manufacturerId}@example.com`,
      role,
      sessionId: "sess-1",
    },
  };
}

function uploadRequest(
  quoteId: string,
  opts: {
    withFile?: boolean;
    size?: number;
    type?: string;
    filename?: string;
  } = {},
): NextRequest {
  const {
    withFile = true,
    size = 4,
    type = "application/pdf",
    filename = "completed.pdf",
  } = opts;
  const form = new FormData();
  if (withFile) {
    const file = new File([new Uint8Array(size)], filename, { type });
    form.append("file", file);
  }
  const req = new Request(
    `https://ebatt.ai/api/v1/manufacturer/rfqs/${quoteId}/schedules`,
    { method: "POST", body: form },
  );
  return req as unknown as NextRequest;
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb, PROJECT_DOCS: { put: vi.fn(), head: vi.fn() } } };
  // Happy-path defaults; individual tests override as needed.
  mockAuth.mockImplementation(async () => mfrAuth(5));
  mockGetRfq.mockResolvedValue({ id: "rfq-1", title: "RFQ One" });
  mockFirst.mockImplementation(async (sql: string) => {
    if (sql.includes("project_contexts")) {
      return { user_id: "owner-1", project_id: "proj-1", tenant_id: "ebatt" };
    }
    if (sql.includes("FROM manufacturers")) {
      return { name: "Vendor Five" };
    }
    return null;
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

describe("POST /api/v1/manufacturer/rfqs/[id]/schedules (vendor upload)", () => {
  it("case 1: targeted sales_rep uploads → 201; SUPPLIER doc in buyer project + completed link", async () => {
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/route"
    );
    const res = await POST(uploadRequest("rfq-1"), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result).toEqual({ docId: "doc-1" });

    // Buyer identity is server-derived: originator SUPPLIER, createdBy = RFQ owner,
    // filed into the buyer project/tenant, titled with the resolved vendor name (R1).
    expect(mockCreateDoc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        docType: "TECH_SCHEDULE",
        originator: "SUPPLIER",
        projectId: "proj-1",
        tenantId: "ebatt",
        createdBy: "owner-1",
        title: "Vendor Five — Technical Schedule",
      }),
    );
    // Vendor attribution on the link: this vendor + the manufacturer user id.
    expect(mockCreateLink).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        quoteRequestId: "rfq-1",
        manufacturerId: 5,
        docId: "doc-1",
        direction: "completed",
        createdBy: "mu-5",
      }),
    );
    // The (allowlisted) content-type flows through to BOTH R2 metadata and the
    // stored doc_versions.file_type — never a fallback/unvalidated MIME (SEC-333-S5-01).
    expect(mockUpload).toHaveBeenCalledWith(
      expect.anything(),
      "doc-1",
      expect.anything(),
      "application/pdf",
    );
    expect(mockCreateVersion).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ fileType: "application/pdf" }),
    );
  });

  it("case 2: viewer role → 403; no doc/upload/link writes", async () => {
    mockAuth.mockImplementationOnce(async () => mfrAuth(5, "viewer"));
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/route"
    );
    const res = await POST(uploadRequest("rfq-1"), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(403);
    expect(mockCreateDoc).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockCreateLink).not.toHaveBeenCalled();
  });

  it("case 3: non-targeted vendor → 404; no writes", async () => {
    mockGetRfq.mockResolvedValueOnce(null);
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/route"
    );
    const res = await POST(uploadRequest("rfq-x"), {
      params: Promise.resolve({ id: "rfq-x" }),
    });
    expect(res.status).toBe(404);
    expect(mockCreateDoc).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockCreateLink).not.toHaveBeenCalled();
  });

  it("case 4: over-size file → 413; no doc created", async () => {
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/route"
    );
    // 32 bytes > mocked MAX_UPLOAD_BYTES (16) → 413 before any write.
    const res = await POST(uploadRequest("rfq-1", { size: 32 }), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(413);
    expect(mockCreateDoc).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("case 5: missing file → 400", async () => {
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/route"
    );
    const res = await POST(uploadRequest("rfq-1", { withFile: false }), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(400);
    expect(mockCreateDoc).not.toHaveBeenCalled();
  });

  it("case 6: unauthenticated → 401; RFQ authz never reached", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Manufacturer authentication required",
      status: 401,
    });
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/route"
    );
    const res = await POST(uploadRequest("rfq-1"), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(401);
    expect(mockGetRfq).not.toHaveBeenCalled();
    expect(mockCreateDoc).not.toHaveBeenCalled();
  });

  it("case 7: non-allowlisted content-type (text/html) → 415; nothing stored or linked (SEC-333-S5-01)", async () => {
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/route"
    );
    // A targeted, authorized vendor uploads an HTML/JS file. It must be rejected
    // before any persistence: were it stored, doc_versions.file_type=text/html
    // would be reflected as an `inline` Content-Type to the buyer → stored XSS in
    // the buyer's authenticated session.
    const res = await POST(
      uploadRequest("rfq-1", { type: "text/html", filename: "x.html" }),
      { params: Promise.resolve({ id: "rfq-1" }) },
    );
    expect(res.status).toBe(415);
    expect(mockCreateDoc).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockCreateVersion).not.toHaveBeenCalled();
    expect(mockCreateLink).not.toHaveBeenCalled();
  });
});
