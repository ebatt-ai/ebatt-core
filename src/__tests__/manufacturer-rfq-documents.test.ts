/**
 * Vendor supporting-document upload API tests (EBATT-334 Sprint 2).
 *
 * POST /api/v1/manufacturer/rfqs/[id]/documents — a targeted vendor uploads one
 * supporting document; the file is filed into the BUYER's project register via the
 * Sprint-1 primitive `fileVendorDocument` (mocked here — its own DB/R2 write path is
 * unit-tested in the Sprint-1 suite). This suite exercises the ROUTE's guard chain:
 * auth → viewer-block → rate-limit → vendor→RFQ match → multipart validation →
 * content-type allowlist → filing → 201/422.
 *
 * `@/lib/quotes/vendor-documents` is mocked with `importActual` so the real
 * `VENDOR_UPLOAD_DOC_TYPES` (which `schemas.ts` builds the real
 * `vendorDocumentCategorySchema` from) and the real `VendorDocError` class survive;
 * only `fileVendorDocument` is replaced. `MAX_UPLOAD_BYTES` is mocked small so the
 * over-size branch is exercised with a few KB instead of a real >50 MiB allocation.
 *
 * Cases (map 1:1 to the Sprint 2 plan §Phase 2):
 *   1. unauthenticated → 401; RFQ authz + filing never reached
 *   2. viewer role → 403; no filing
 *   3. non-matched vendor (getManufacturerRfqById → null) → 404; no filing
 *   4. missing file field → 400
 *   5. missing/invalid docCategory → 400
 *   6. non-allowlisted content-type (text/html) → 415; fileVendorDocument NOT called (SEC-333-S5-01)
 *   7. over-size file → 400; no filing
 *   8. orphan quote (VendorDocError 'no_project') → 422 with error.details.code
 *   9. happy path (valid pdf, matched RFQ) → 201 with document.docRegisterId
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

const mockGetName = vi.fn();
vi.mock("@/lib/quotes/response-queries", () => ({
  getManufacturerName: (...args: unknown[]) => mockGetName(...args),
}));

// Preserve the real module (VENDOR_UPLOAD_DOC_TYPES feeds the real
// vendorDocumentCategorySchema; VendorDocError must be the SAME class the route
// checks `instanceof` against) and override ONLY the filing primitive.
const mockFileDoc = vi.fn();
vi.mock("@/lib/quotes/vendor-documents", async (importActual) => {
  const actual =
    await importActual<typeof import("@/lib/quotes/vendor-documents")>();
  return {
    ...actual,
    fileVendorDocument: (...args: unknown[]) => mockFileDoc(...args),
  };
});

vi.mock("@/lib/doc-register/storage", () => ({
  // Small cap: the over-size branch is exercised with a few-KB file rather than a
  // real >50 MiB ArrayBuffer. Comfortably above the happy-path multipart overhead
  // so the content-length pre-check does not false-trip the 201 case.
  MAX_UPLOAD_BYTES: 1024,
}));

// env.DB is only ever handed to the (mocked) query/filing functions — the route
// itself issues no direct prepare()/first() calls — so a bare object suffices.
const mockDb = {};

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
    withCategory?: boolean;
    size?: number;
    type?: string;
    filename?: string;
    docCategory?: string;
  } = {},
): NextRequest {
  const {
    withFile = true,
    withCategory = true,
    size = 8,
    type = "application/pdf",
    filename = "calc.pdf",
    docCategory = "VENDOR_CALC_IEEE485",
  } = opts;
  const form = new FormData();
  if (withFile) {
    form.append("file", new File([new Uint8Array(size)], filename, { type }));
  }
  if (withCategory) {
    form.append("docCategory", docCategory);
  }
  const req = new Request(
    `https://ebatt.ai/api/v1/manufacturer/rfqs/${quoteId}/documents`,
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
  mockGetName.mockResolvedValue("Vendor Five");
  mockFileDoc.mockResolvedValue({
    docRegisterId: "doc-reg-1",
    docVersionId: "ver-1",
    docNumber: "DOC-001",
    projectId: "proj-1",
  });
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("POST /api/v1/manufacturer/rfqs/[id]/documents (vendor doc upload)", () => {
  it("case 1: unauthenticated → 401; RFQ authz + filing never reached", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Manufacturer authentication required",
      status: 401,
    });
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/documents/route"
    );
    const res = await POST(uploadRequest("rfq-1"), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(401);
    expect(mockGetRfq).not.toHaveBeenCalled();
    expect(mockFileDoc).not.toHaveBeenCalled();
  });

  it("case 2: viewer role → 403; no filing", async () => {
    mockAuth.mockImplementationOnce(async () => mfrAuth(5, "viewer"));
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/documents/route"
    );
    const res = await POST(uploadRequest("rfq-1"), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(403);
    expect(mockFileDoc).not.toHaveBeenCalled();
  });

  it("case 3: non-matched vendor → 404; no filing", async () => {
    mockGetRfq.mockResolvedValueOnce(null);
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/documents/route"
    );
    const res = await POST(uploadRequest("rfq-x"), {
      params: Promise.resolve({ id: "rfq-x" }),
    });
    expect(res.status).toBe(404);
    expect(mockFileDoc).not.toHaveBeenCalled();
  });

  it("case 4: missing file field → 400", async () => {
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/documents/route"
    );
    const res = await POST(uploadRequest("rfq-1", { withFile: false }), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(400);
    expect(mockFileDoc).not.toHaveBeenCalled();
  });

  it("case 5: missing/invalid docCategory → 400", async () => {
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/documents/route"
    );
    const res = await POST(
      uploadRequest("rfq-1", { docCategory: "NOT_A_CATEGORY" }),
      { params: Promise.resolve({ id: "rfq-1" }) },
    );
    expect(res.status).toBe(400);
    expect(mockFileDoc).not.toHaveBeenCalled();
  });

  it("case 6: non-allowlisted content-type (text/html) → 415; fileVendorDocument NOT called (SEC-333-S5-01)", async () => {
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/documents/route"
    );
    // A targeted, authorized vendor uploads an HTML/JS file. It must be rejected
    // before any persistence: were it filed, doc_versions.file_type=text/html would
    // be reflected as an `inline` Content-Type to the buyer → stored XSS in the
    // buyer's authenticated session.
    const res = await POST(
      uploadRequest("rfq-1", { type: "text/html", filename: "x.html" }),
      { params: Promise.resolve({ id: "rfq-1" }) },
    );
    expect(res.status).toBe(415);
    expect(mockFileDoc).not.toHaveBeenCalled();
  });

  it("case 7: over-size file → 400; no filing", async () => {
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/documents/route"
    );
    // 4096 bytes > mocked MAX_UPLOAD_BYTES (1024) → 400 before any filing.
    const res = await POST(uploadRequest("rfq-1", { size: 4096 }), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(400);
    expect(mockFileDoc).not.toHaveBeenCalled();
  });

  it("case 8: orphan quote (VendorDocError 'no_project') → 422 with error.details.code", async () => {
    const { VendorDocError } = await import("@/lib/quotes/vendor-documents");
    mockFileDoc.mockRejectedValueOnce(
      new VendorDocError(
        "no_project",
        "This RFQ is not linked to a project, so vendor documents cannot be filed.",
      ),
    );
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/documents/route"
    );
    const res = await POST(uploadRequest("rfq-1"), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.details.code).toBe("no_project");
  });

  it("case 9: happy path (valid pdf, matched RFQ) → 201 with document.docRegisterId", async () => {
    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/documents/route"
    );
    const res = await POST(uploadRequest("rfq-1"), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.document.docRegisterId).toBe("doc-reg-1");
    expect(body.result.document.projectId).toBe("proj-1");

    // The vendor→RFQ authz gate ran; the file is filed with server-derived vendor
    // identity + the resolved vendor name, the parsed category, and the
    // (allowlisted) content-type flowing through as the stored file_type.
    expect(mockFileDoc).toHaveBeenCalledWith(
      expect.objectContaining({
        quoteRequestId: "rfq-1",
        manufacturerId: 5,
        manufacturerName: "Vendor Five",
        docType: "VENDOR_CALC_IEEE485",
        fileType: "application/pdf",
        filename: "calc.pdf",
      }),
    );
  });
});
