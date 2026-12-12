/**
 * EBATT-714 Sprint 2 (spec §5 Sprint 2 cases 1–5, plan Phase 2.3): POST
 * /api/v1/admin/catalogue/evidence; Sprint 6 adds the list GET (case 8).
 *
 * `authenticateRequest` is mocked flat. The evidence store is mocked *around* the shipped module
 * (`vi.mock` + `importOriginal`): the outcome cases stub one return value, while case 17 runs the
 * real store, the registry harness and a fake bucket under the route, so the row assertion is the
 * shipped write path. Every multipart request carries an explicit content-length because a
 * constructed `NextRequest` from a `FormData` body has none (plan T2, measured) and the route's A2
 * gate refuses a missing header by design.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AuthResult } from "@/lib/api/auth-middleware";
import type { R2Bucket, R2Object, R2ObjectBody } from "@/lib/cloudflare-types";
import type { EvidenceDocument } from "@/lib/products/evidence-types";

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest: vi.fn() }));
vi.mock("@/lib/products/evidence-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/products/evidence-store")>()),
  storeUploadedEvidence: vi.fn(),
  storeMirroredEvidence: vi.fn(),
  listEvidenceDocuments: vi.fn(),
}));

import { GET, POST } from "../route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { MAX_UPLOAD_BYTES } from "@/lib/doc-register/storage";
import { createReviewDb, rowsOf } from "@/lib/catalogue-review/__tests__/review-sqlite-harness";
import { listEvidenceDocuments, storeMirroredEvidence, storeUploadedEvidence, type EvidenceStoreOutcome } from "@/lib/products/evidence-store";

const mockAuth = vi.mocked(authenticateRequest);
const mockUpload = vi.mocked(storeUploadedEvidence);
const mockMirror = vi.mocked(storeMirroredEvidence);
const mockList = vi.mocked(listEvidenceDocuments);

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const cfGlobal = globalThis as Record<symbol, unknown>;
const URL_UNDER_TEST = "http://localhost/api/v1/admin/catalogue/evidence";
/** Starts with "%PDF-", so the real store's magic check passes in case 17. */
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
/** Over `MAX_UPLOAD_BYTES` but inside A2's content-length bound, so only the post-parse cap sees it. */
const OVERSIZE_PDF = new Uint8Array(MAX_UPLOAD_BYTES + 1).fill(0x41).map((byte, index) => (index < PDF.length ? PDF[index] : byte));
const METADATA = { documentType: "datasheet", title: "RA-714 datasheet", issuer: "Eltek", issuedDate: "2026-02-01" };
const UPLOAD_SIZE_MESSAGE = "The upload's content-length is missing, not an integer, or over the upload limit";
const CONTENT_TYPE_MESSAGE = "Send multipart/form-data with a PDF file, or JSON with an https url";

let sqlite: ReturnType<typeof createReviewDb> | null = null;
let actualUpload: typeof storeUploadedEvidence;
let actualMirror: typeof storeMirroredEvidence;

beforeAll(async () => {
  const actual = await vi.importActual<typeof import("@/lib/products/evidence-store")>("@/lib/products/evidence-store");
  actualUpload = actual.storeUploadedEvidence;
  actualMirror = actual.storeMirroredEvidence;
});

type FakeBucket = R2Bucket & { puts: string[]; objects: Map<string, Uint8Array> };

function objectMeta(key: string, size: number): R2Object {
  return { key, size, etag: "x", uploaded: new Date() };
}

function makeBucket(): FakeBucket {
  const objects = new Map<string, Uint8Array>();
  const bucket = {
    puts: [] as string[],
    objects,
    put: async (key: string, value: ArrayBuffer | ReadableStream | string | Blob): Promise<R2Object> => {
      const bytes = value instanceof ArrayBuffer ? new Uint8Array(value.slice(0)) : new Uint8Array(0);
      objects.set(key, bytes);
      bucket.puts.push(key);
      return objectMeta(key, bytes.byteLength);
    },
    head: async (key: string): Promise<R2Object | null> => {
      const bytes = objects.get(key);
      return bytes === undefined ? null : objectMeta(key, bytes.byteLength);
    },
    get: async (key: string): Promise<R2ObjectBody | null> => {
      const bytes = objects.get(key);
      if (bytes === undefined) return null;
      return {
        ...objectMeta(key, bytes.byteLength),
        body: new Blob([bytes as unknown as BlobPart]).stream(),
        arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
        text: async () => new TextDecoder().decode(bytes),
        json: async () => JSON.parse(new TextDecoder().decode(bytes)) as unknown,
        blob: async () => new Blob([bytes as unknown as BlobPart]),
      } as unknown as R2ObjectBody;
    },
    delete: async (): Promise<void> => undefined,
    list: async () => ({ objects: [], truncated: false }),
  };
  return bucket as unknown as FakeBucket;
}

function stubDb(): Record<string, unknown> {
  return { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
}

function cfEnv(env: Record<string, unknown>): void {
  cfGlobal[CF_CONTEXT] = { env };
}

type AuthOptions = {
  role?: "user" | "admin";
  authMethod?: "session" | "api_key";
  operator?: "yes" | "no" | "absent";
};

function authResult(options: AuthOptions = {}): AuthResult {
  const { role = "admin", authMethod = "session", operator = "yes" } = options;
  return {
    success: true,
    context: {
      authMethod,
      userId: "u-op",
      email: "op@example.test",
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
      ...(operator === "yes" ? { actor: { isOperatorStaff: true } } : operator === "no" ? { actor: { isOperatorStaff: false } } : {}),
    },
    tenant: { id: "ebatt" },
  } as unknown as AuthResult;
}

function document(overrides: Partial<EvidenceDocument> = {}): EvidenceDocument {
  return {
    id: "pdoc_ev_ra714",
    documentType: "datasheet",
    title: "RA-714 datasheet",
    issuer: "Eltek",
    issuedDate: "2026-02-01",
    sourceUrl: "/api/v1/admin/catalogue/evidence/pdoc_ev_ra714",
    sha256: "a".repeat(64),
    sizeBytes: PDF.byteLength,
    mimeType: "application/pdf",
    createdAt: "2026-11-15 12:00:00",
    ...overrides,
  };
}

function stored(overrides: Partial<EvidenceDocument> = {}): EvidenceStoreOutcome {
  return { kind: "stored", document: document(overrides) };
}

function pdfFile(bytes: Uint8Array = PDF): File {
  return new File([bytes as unknown as BlobPart], "evidence.pdf", { type: "application/pdf" });
}

function multipart(file: Blob | null, fields: Record<string, string>, headers: Record<string, string> = {}): NextRequest {
  const form = new FormData();
  if (file !== null) form.set("file", file, "evidence.pdf");
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return new NextRequest(URL_UNDER_TEST, { method: "POST", body: form, headers });
}

function jsonRequest(body: unknown, contentType = "application/json"): NextRequest {
  return new NextRequest(URL_UNDER_TEST, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": contentType },
  });
}

/** A request whose body is never read: only `headers.get` and `formData` exist (A2's spy case). */
function fakeRequest(headers: Record<string, string>): { request: NextRequest; formData: ReturnType<typeof vi.fn> } {
  const formData = vi.fn(async () => new FormData());
  const request = { headers: new Headers(headers), formData, json: vi.fn() } as unknown as NextRequest;
  return { request, formData };
}

/** The offset a client must declare for the route to parse the body; the route never compares sizes. */
function declaredLength(bytes: Uint8Array = PDF): Record<string, string> {
  return { "content-length": String(bytes.byteLength) };
}

interface EnvelopeBody {
  success: boolean;
  result?: { document: EvidenceDocument };
  error: { type: string; message: string; details?: { issues: Array<{ path: string; message: string }> } };
  metadata?: { standard?: string };
}

function bodyOf(response: Response): Promise<EnvelopeBody> {
  return response.json() as Promise<EnvelopeBody>;
}

interface ListEnvelopeBody {
  success: boolean;
  result?: { documents: EvidenceDocument[] };
  error: { type: string; message: string };
  metadata?: { standard?: string };
}

function listBodyOf(response: Response): Promise<ListEnvelopeBody> {
  return response.json() as Promise<ListEnvelopeBody>;
}

beforeEach(() => {
  vi.resetAllMocks();
  mockUpload.mockImplementation(actualUpload);
  mockMirror.mockImplementation(actualMirror);
  mockList.mockResolvedValue([]);
  mockAuth.mockResolvedValue(authResult());
  cfEnv({ DB: stubDb(), DATASHEET_STORAGE: makeBucket() });
});

afterEach(() => {
  sqlite?.db.close();
  sqlite = null;
  delete cfGlobal[CF_CONTEXT];
  vi.restoreAllMocks();
});

describe("POST /api/v1/admin/catalogue/evidence", () => {
  it("should answer 503 when the CF context or DATASHEET_STORAGE is missing", async () => {
    delete cfGlobal[CF_CONTEXT];
    const noContext = await POST(multipart(pdfFile(), METADATA, declaredLength()));
    expect(noContext.status).toBe(503);
    expect((await bodyOf(noContext)).error.type).toBe("internal_error");

    cfEnv({ DB: stubDb() });
    const noBucket = await POST(multipart(pdfFile(), METADATA, declaredLength()));
    expect(noBucket.status).toBe(503);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockMirror).not.toHaveBeenCalled();
  });

  it("should return the authentication error on a 401", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const response = await POST(jsonRequest({}));
    expect(response.status).toBe(401);
    const body = await bodyOf(response);
    expect(body.error?.type).toBe("authentication_error");
    expect(body.error?.message).toBe("Authentication required");
  });

  it("should refuse a role user with 403", async () => {
    mockAuth.mockResolvedValue(authResult({ role: "user" }));
    const response = await POST(jsonRequest({}));
    expect(response.status).toBe(403);
    expect((await bodyOf(response)).error.type).toBe("authorization_error");
    expect(mockMirror).not.toHaveBeenCalled();
  });

  it("should refuse an admin who is not operator staff with OPERATOR_ONLY_ERROR", async () => {
    for (const operator of ["absent", "no"] as const) {
      mockAuth.mockResolvedValue(authResult({ operator }));
      const response = await POST(jsonRequest({}));
      expect(response.status).toBe(403);
      expect((await bodyOf(response)).error.message).toBe(OPERATOR_ONLY_ERROR);
    }
    expect(mockMirror).not.toHaveBeenCalled();
  });

  it("should refuse an operator admin on the API-key path before any store call", async () => {
    mockAuth.mockResolvedValue(authResult({ authMethod: "api_key" }));
    const response = await POST(multipart(pdfFile(), METADATA, declaredLength()));
    expect(response.status).toBe(403);
    expect((await bodyOf(response)).error.message).toContain("signed-in operator session");
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockMirror).not.toHaveBeenCalled();
  });

  it("should store a multipart PDF with complete metadata and return 201", async () => {
    cfEnv({ DB: stubDb(), DATASHEET_STORAGE: makeBucket() });
    mockUpload.mockResolvedValue(stored());
    const response = await POST(multipart(pdfFile(), METADATA, declaredLength()));
    expect(response.status).toBe(201);
    const body = await bodyOf(response);
    expect(body.result?.document.title).toBe("RA-714 datasheet");
    expect(body.metadata?.standard).toBe("EBATT-714");
    expect(mockUpload).toHaveBeenCalledTimes(1);
    const [db, bucket, metadata, bytes] = mockUpload.mock.calls[0];
    expect(db).toBeDefined();
    expect(bucket).toBeDefined();
    expect(metadata).toEqual(METADATA);
    expect(new Uint8Array(bytes)).toEqual(PDF);
  });

  it("should refuse a multipart body with no file field", async () => {
    const response = await POST(multipart(null, METADATA, declaredLength()));
    expect(response.status).toBe(400);
    expect((await bodyOf(response)).error.message).toContain("A PDF file is required");
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("should refuse invalid metadata and name the field", async () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{ ...METADATA, title: "" }, "title"],
      [{ ...METADATA, issuedDate: "2026-02-30" }, "issuedDate"],
      [{ ...METADATA, documentType: "manual" }, "documentType"],
    ];
    for (const [fields, field] of cases) {
      const response = await POST(multipart(pdfFile(), fields, declaredLength()));
      expect(response.status).toBe(400);
      expect((await bodyOf(response)).error.message).toContain(field);
    }
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("should refuse a missing, non-integer or oversized content-length before reading the body", async () => {
    for (const value of [undefined, "12x", String(MAX_UPLOAD_BYTES + 65_537)]) {
      const headers: Record<string, string> = { "content-type": "multipart/form-data; boundary=ra714" };
      if (value !== undefined) headers["content-length"] = value;
      const { request, formData } = fakeRequest(headers);
      const response = await POST(request);
      expect(response.status).toBe(400);
      expect((await bodyOf(response)).error.message).toBe(UPLOAD_SIZE_MESSAGE);
      expect(formData).not.toHaveBeenCalled();
    }
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("should refuse a file over the cap after parsing when content-length is inside the bound", async () => {
    const response = await POST(multipart(pdfFile(OVERSIZE_PDF), METADATA, declaredLength(OVERSIZE_PDF)));
    expect(response.status).toBe(400);
    expect((await bodyOf(response)).error.message).toContain("exceeds");
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("should refuse an unsupported content type", async () => {
    const response = await POST(jsonRequest({ ...METADATA, url: "https://example.test/ra.pdf" }, "text/plain"));
    expect(response.status).toBe(400);
    expect((await bodyOf(response)).error.message).toBe(CONTENT_TYPE_MESSAGE);
    expect(mockMirror).not.toHaveBeenCalled();
  });

  it("should take the JSON branch when the content type carries a charset suffix", async () => {
    mockMirror.mockResolvedValue(stored({ sourceUrl: "https://example.test/ra.pdf" }));
    const response = await POST(
      jsonRequest({ ...METADATA, url: "https://example.test/ra.pdf" }, "application/json; charset=utf-8"),
    );
    expect(response.status).toBe(201);
    expect(mockMirror).toHaveBeenCalledTimes(1);
    expect(mockMirror.mock.calls[0][2]).toEqual({ ...METADATA, url: "https://example.test/ra.pdf" });
  });

  it("should refuse an http URL and an over-long URL with issues naming the field", async () => {
    for (const url of ["http://example.test/ra.pdf", `https://example.test/${"a".repeat(2049)}`]) {
      const response = await POST(jsonRequest({ ...METADATA, url }));
      expect(response.status).toBe(400);
      const body = await bodyOf(response);
      expect(body.error?.message).toBe("Invalid evidence request");
      expect(body.error?.details?.issues.some((issue: { path: string }) => issue.path === "url")).toBe(true);
    }
    expect(mockMirror).not.toHaveBeenCalled();
  });

  it("should map the store's invalid outcome to 400 and unreachable to 422", async () => {
    mockUpload.mockResolvedValue({ kind: "invalid", message: "not a PDF" });
    const invalid = await POST(multipart(pdfFile(), METADATA, declaredLength()));
    expect(invalid.status).toBe(400);
    expect((await bodyOf(invalid)).error.message).toBe("not a PDF");

    mockMirror.mockResolvedValue({ kind: "unreachable", message: "mirror refused" });
    const unreachable = await POST(jsonRequest({ ...METADATA, url: "https://example.test/ra.pdf" }));
    expect(unreachable.status).toBe(422);
    expect((await bodyOf(unreachable)).error.message).toBe("mirror refused");
  });

  it("should log one catalogue_evidence_stored line naming the user and document", async () => {
    mockUpload.mockResolvedValue(stored());
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const response = await POST(multipart(pdfFile(), METADATA, declaredLength()));
      expect(response.status).toBe(201);
      const lines = info.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
      const line = lines.find((entry) => entry.event === "catalogue_evidence_stored");
      expect(line).toMatchObject({ userId: "u-op", documentId: "pdoc_ev_ra714", sha256: "a".repeat(64) });
    } finally {
      info.mockRestore();
    }
  });

  it("should answer 500 and log catalogue_evidence_error when the store rejects", async () => {
    mockUpload.mockRejectedValue(new Error("boom"));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await POST(multipart(pdfFile(), METADATA, declaredLength()));
      expect(response.status).toBe(500);
      expect((await bodyOf(response)).error.type).toBe("internal_error");
      const lines = errorLog.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
      const line = lines.find((entry) => entry.event === "catalogue_evidence_error");
      expect(line?.error).toBe("boom");
    } finally {
      errorLog.mockRestore();
    }
  });

  it("should write the row through the shipped store over real SQLite", async () => {
    sqlite = createReviewDb();
    const bucket = makeBucket();
    cfEnv({ DB: sqlite.d1, DATASHEET_STORAGE: bucket });
    const response = await POST(multipart(pdfFile(), METADATA, declaredLength()));
    expect(response.status).toBe(201);
    const body = await bodyOf(response);
    const documentId = String(body.result?.document.id);
    const row = rowsOf(sqlite.db, "SELECT * FROM product_documents WHERE id = ?", documentId)[0];
    expect(row.source_table).toBe("catalogue_evidence");
    expect(row.owner_org_id).toBe("org_ebatt");
    expect(row.visibility).toBe("org_private");
    expect(row.sha256).toBe(body.result?.document.sha256);
    expect(bucket.puts).toEqual([`objects/${String(row.sha256)}`]);
  });
});

describe("GET /api/v1/admin/catalogue/evidence", () => {
  it("should answer 503 when the CF context or DATASHEET_STORAGE is missing", async () => {
    delete cfGlobal[CF_CONTEXT];
    expect((await GET(new NextRequest(URL_UNDER_TEST))).status).toBe(503);
    cfEnv({ DB: stubDb() });
    expect((await GET(new NextRequest(URL_UNDER_TEST))).status).toBe(503);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("should return the authentication error on a 401 without listing", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const response = await GET(new NextRequest(URL_UNDER_TEST));
    expect(response.status).toBe(401);
    expect((await listBodyOf(response)).error.type).toBe("authentication_error");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("should refuse a role user, a non-operator admin and the API-key path before listing", async () => {
    mockAuth.mockResolvedValue(authResult({ role: "user" }));
    expect((await GET(new NextRequest(URL_UNDER_TEST))).status).toBe(403);
    for (const operator of ["absent", "no"] as const) {
      mockAuth.mockResolvedValue(authResult({ operator }));
      const response = await GET(new NextRequest(URL_UNDER_TEST));
      expect(response.status).toBe(403);
      expect((await listBodyOf(response)).error.message).toBe(OPERATOR_ONLY_ERROR);
    }
    mockAuth.mockResolvedValue(authResult({ authMethod: "api_key" }));
    const apiKey = await GET(new NextRequest(URL_UNDER_TEST));
    expect(apiKey.status).toBe(403);
    expect((await listBodyOf(apiKey)).error.message).toContain("signed-in operator session");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("should return the store's newest documents list with the EBATT-714 standard", async () => {
    mockList.mockResolvedValue([document(), document({ id: "pdoc_ev_second", title: "RA-714 second" })]);
    const response = await GET(new NextRequest(URL_UNDER_TEST));
    expect(response.status).toBe(200);
    const body = await listBodyOf(response);
    expect(body.metadata?.standard).toBe("EBATT-714");
    expect(body.result?.documents.map((entry) => entry.id)).toEqual(["pdoc_ev_ra714", "pdoc_ev_second"]);
    expect(mockList).toHaveBeenCalledTimes(1);
  });

  it("should answer 500 and log catalogue_evidence_error when the store rejects", async () => {
    mockList.mockRejectedValue(new Error("list boom"));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await GET(new NextRequest(URL_UNDER_TEST));
      expect(response.status).toBe(500);
      expect((await listBodyOf(response)).error.type).toBe("internal_error");
      const lines = errorLog.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
      expect(lines.find((entry) => entry.event === "catalogue_evidence_error")?.error).toBe("list boom");
    } finally {
      errorLog.mockRestore();
    }
  });
});
