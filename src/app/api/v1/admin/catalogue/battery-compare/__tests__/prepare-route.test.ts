/**
 * EBATT-718 Sprint 4, SPEC §5 Sprint 4 cases 4–7: POST /api/v1/admin/catalogue/battery-compare/prepare.
 *
 * D4-5: the mock surface is the smallest that still proves the route. `authenticateRequest`, the two
 * evidence-store reads and the two runner reads are mocked; `checkExtractRateLimit`,
 * `EXTRACTION_MAX_BYTES`, `loadStoredBattery` and the real in-memory SQLite adapter stay real, so the
 * "Battery not found" and hint cases exercise the real read and case 6's counter is the shared one.
 * D4-6: case 6 drives the real upload route five times, then prepare for the same user.
 *
 * R4-2: the limiter Map is module state. Every case that reaches the limit gets its own `userId`,
 * except the deliberate sixth call; the Map is never reset or exported.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AuthResult } from "@/lib/api/auth-middleware";
import type { R2ObjectBody } from "@/lib/cloudflare-types";

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest: vi.fn() }));
vi.mock("@/lib/products/evidence-store", () => ({ getEvidenceDocument: vi.fn(), openEvidenceFile: vi.fn() }));
vi.mock("@/lib/api/tenant", () => ({ resolveTenant: vi.fn() }));
vi.mock("@/lib/batteries/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/batteries/queries")>()),
  upsertManufacturer: vi.fn(),
}));
vi.mock("@/lib/ai/tools/datasheet-tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/tools/datasheet-tools")>()),
  extractBatterySpecs: vi.fn(),
  generateR2Key: vi.fn(),
}));
vi.mock("@/lib/import-export/extraction-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/import-export/extraction-queries")>()),
  createExtraction: vi.fn(),
}));
vi.mock("@/lib/import-export/extraction-run", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/import-export/extraction-run")>()),
  runDatasheetExtraction: vi.fn(),
  findReadingOfObject: vi.fn(),
}));

import { POST, prepareReadingSchema } from "../prepare/route";
import { POST as uploadPOST } from "../../../extract-datasheet/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { generateR2Key, extractBatterySpecs } from "@/lib/ai/tools/datasheet-tools";
import { upsertManufacturer } from "@/lib/batteries/queries";
import { resolveTenant } from "@/lib/api/tenant";
import { createExtraction } from "@/lib/import-export/extraction-queries";
import { EXTRACTION_MAX_BYTES, findReadingOfObject, runDatasheetExtraction } from "@/lib/import-export/extraction-run";
import { createReviewDb } from "@/lib/catalogue-review/__tests__/review-sqlite-harness";
import { getEvidenceDocument, openEvidenceFile } from "@/lib/products/evidence-store";

const mockAuth = vi.mocked(authenticateRequest);
const mockGetDocument = vi.mocked(getEvidenceDocument);
const mockOpenFile = vi.mocked(openEvidenceFile);
const mockFindReading = vi.mocked(findReadingOfObject);
const mockRun = vi.mocked(runDatasheetExtraction);
const mockExtractSpecs = vi.mocked(extractBatterySpecs);
const mockCreateExtraction = vi.mocked(createExtraction);
const mockGenerateR2Key = vi.mocked(generateR2Key);
const mockResolveTenant = vi.mocked(resolveTenant);
const mockUpsertManufacturer = vi.mocked(upsertManufacturer);

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const cfGlobal = globalThis as Record<symbol, unknown>;
const URL_UNDER_TEST = "http://localhost/api/v1/admin/catalogue/battery-compare/prepare";

type AuthOptions = {
  role?: "user" | "admin";
  authMethod?: "session" | "api_key";
  operator?: "yes" | "no" | "absent";
  userId?: string;
};

function authResult(options: AuthOptions = {}): AuthResult {
  const { role = "admin", authMethod = "session", operator = "yes", userId = "u-prep-op" } = options;
  return {
    success: true,
    context: {
      authMethod,
      userId,
      email: "op@example.test",
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
      ...(operator === "yes" ? { actor: { isOperatorStaff: true } } : operator === "no" ? { actor: { isOperatorStaff: false } } : {}),
    },
    tenant: { id: "ebatt" },
  } as unknown as AuthResult;
}

function cfEnv(env: Record<string, unknown>): void {
  cfGlobal[CF_CONTEXT] = { env };
}

/** A stub bucket: the route only hands it to the mocked evidence read, the upload route only puts. */
function stubBucket(): Record<string, unknown> {
  return { put: vi.fn().mockResolvedValue({}) };
}

function prepareRequest(body: unknown): NextRequest {
  return new NextRequest(URL_UNDER_TEST, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function uploadRequest(): NextRequest {
  const formData = new FormData();
  formData.append("file", new Blob(["fake pdf"], { type: "application/pdf" }), "test.pdf");
  formData.append("manufacturer_name", "Enersys");
  return new NextRequest("http://localhost/api/v1/admin/extract-datasheet", { method: "POST", body: formData });
}

interface EnvelopeBody {
  success: boolean;
  result?: { extractionId: number; reused: boolean };
  error: { type: string; message: string; details?: { issues?: Array<{ path: string; message: string }> } };
  metadata?: { standard?: string };
}

function bodyOf(response: Response): Promise<EnvelopeBody> {
  return response.json() as Promise<EnvelopeBody>;
}

type StoredEvidenceDocument = NonNullable<Awaited<ReturnType<typeof getEvidenceDocument>>>;

function evidenceDocument(overrides: Partial<StoredEvidenceDocument> = {}): StoredEvidenceDocument {
  return {
    id: "pdoc_ev_7180",
    documentType: "datasheet",
    title: "Enersys S-series datasheet",
    issuer: "Enersys",
    issuedDate: "2026-01-01",
    sourceUrl: "https://example.test/enersys.pdf",
    sha256: "abc123",
    sizeBytes: 1024,
    mimeType: "application/pdf",
    createdAt: "2026-01-02T00:00:00Z",
    r2Key: "objects/7180abc",
    ...overrides,
  } as StoredEvidenceDocument;
}

function evidenceFile(document: StoredEvidenceDocument): Awaited<ReturnType<typeof openEvidenceFile>> {
  const object = { arrayBuffer: async () => new ArrayBuffer(16) } as unknown as R2ObjectBody;
  return { document, object } as Awaited<ReturnType<typeof openEvidenceFile>>;
}

function extractedOutcome(extractionId = 7180100): Awaited<ReturnType<typeof runDatasheetExtraction>> {
  return {
    kind: "extracted",
    extractionId,
    data: {
      manufacturer: { name: "Enersys" },
      batteries: [],
      dischargeRates: [],
      confidence: 0.9,
      warnings: [],
      pageCount: 1,
    },
  } as Awaited<ReturnType<typeof runDatasheetExtraction>>;
}

let sqlite: ReturnType<typeof createReviewDb>;

beforeEach(() => {
  sqlite = createReviewDb();
  sqlite.db.exec(`
    INSERT INTO manufacturers (id, name, vendor_type) VALUES (7180000, 'Enersys', 'battery');
    INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
      cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years,
      capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c)
    VALUES (7180001, 7180000, 'S-718', 'S-series', 'VRLA', 12, 6, 200, 60, 500, 200, 250, 12, 10, 1.8, 25);
  `);
  mockAuth.mockResolvedValue(authResult());
  mockGetDocument.mockResolvedValue(evidenceDocument());
  mockOpenFile.mockResolvedValue(null);
  mockFindReading.mockResolvedValue(null);
  mockRun.mockResolvedValue(extractedOutcome());
  mockGenerateR2Key.mockReturnValue("datasheets/7180-fixed.pdf");
  mockResolveTenant.mockResolvedValue({ id: "ebatt" } as Awaited<ReturnType<typeof resolveTenant>>);
  mockUpsertManufacturer.mockResolvedValue(7180000);
  cfEnv({ DB: sqlite.d1, DATASHEET_STORAGE: stubBucket() });
});

afterEach(() => {
  sqlite.db.close();
  delete cfGlobal[CF_CONTEXT];
  vi.clearAllMocks();
});

describe("POST /api/v1/admin/catalogue/battery-compare/prepare — case 4 (refusals)", () => {
  it("should answer 503 when the DB or the DATASHEET_STORAGE binding is missing", async () => {
    delete cfGlobal[CF_CONTEXT];
    expect((await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }))).status).toBe(503);

    cfEnv({});
    expect((await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }))).status).toBe(503);

    cfEnv({ DB: sqlite.d1 });
    const noBucket = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(noBucket.status).toBe(503);
    expect((await bodyOf(noBucket)).error.type).toBe("internal_error");
  });

  it("should return the authentication error on a 401", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 } as unknown as AuthResult);
    const response = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(response.status).toBe(401);
    expect((await bodyOf(response)).error.type).toBe("authentication_error");
  });

  it("should refuse a tenant admin and an API-key admin", async () => {
    mockAuth.mockResolvedValue(authResult({ operator: "no", userId: "u-tenant-admin" }));
    const tenantAdmin = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(tenantAdmin.status).toBe(403);
    expect((await bodyOf(tenantAdmin)).error.message).toBe(OPERATOR_ONLY_ERROR);

    mockAuth.mockResolvedValue(authResult({ authMethod: "api_key", userId: "u-api-key" }));
    const apiKey = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(apiKey.status).toBe(403);
    expect((await bodyOf(apiKey)).error.message).toContain("signed-in operator session");
  });

  it("should answer 400 with issues for a malformed body", async () => {
    mockAuth.mockResolvedValue(authResult({ userId: "u-bad-body" }));
    for (const body of [
      { batteryId: "01", evidenceDocumentId: "pdoc_ev_7180" },
      { batteryId: "7180001", evidenceDocumentId: "" },
      { batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180", unknown: true },
    ]) {
      const response = await POST(prepareRequest(body));
      expect(response.status).toBe(400);
      const parsed = await bodyOf(response);
      expect(parsed.error.type).toBe("validation_error");
      expect(parsed.error.message).toBe("Invalid prepare request");
      expect(parsed.error.details?.issues?.length ?? 0).toBeGreaterThan(0);
    }
    expect(prepareReadingSchema.safeParse({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180", reuseOnly: true }).success).toBe(true);
  });
});

describe("POST /api/v1/admin/catalogue/battery-compare/prepare — case 5 (not found, wrong type, reuse)", () => {
  it("should answer 404 for an unknown battery and for an unknown evidence document", async () => {
    mockAuth.mockResolvedValue(authResult({ userId: "u-404" }));
    const noBattery = await POST(prepareRequest({ batteryId: "9999999", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(noBattery.status).toBe(404);
    expect((await bodyOf(noBattery)).error.message).toBe("Battery not found");

    mockGetDocument.mockResolvedValue(null);
    const noDocument = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_missing" }));
    expect(noDocument.status).toBe(404);
    expect((await bodyOf(noDocument)).error.message).toBe("Evidence document not found");
  });

  it("should answer 400 for a price_list document", async () => {
    mockAuth.mockResolvedValue(authResult({ userId: "u-price-list" }));
    mockGetDocument.mockResolvedValue(evidenceDocument({ documentType: "price_list" }));
    const response = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(response.status).toBe(400);
    expect((await bodyOf(response)).error.message).toBe("Only a stored datasheet can be read by the datasheet extraction");
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("should answer 200 reused:true without a model call when a reading exists", async () => {
    mockAuth.mockResolvedValue(authResult({ userId: "u-reuse" }));
    mockFindReading.mockResolvedValue(7);
    const response = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(response.status).toBe(200);
    const body = await bodyOf(response);
    expect(body.result).toEqual({ extractionId: 7, reused: true });
    expect(body.metadata?.standard).toBe("EBATT-718");
    expect(mockRun).not.toHaveBeenCalled();
    expect(mockExtractSpecs).not.toHaveBeenCalled();
    expect(mockCreateExtraction).not.toHaveBeenCalled();
  });

  it("should answer 404 for reuseOnly with no reading, writing nothing and calling no model", async () => {
    mockAuth.mockResolvedValue(authResult({ userId: "u-reuse-only" }));
    const response = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180", reuseOnly: true }));
    expect(response.status).toBe(404);
    expect((await bodyOf(response)).error.message).toBe("No reading of this document for this battery's manufacturer yet");
    expect(mockRun).not.toHaveBeenCalled();
    expect(mockExtractSpecs).not.toHaveBeenCalled();
    expect(mockCreateExtraction).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/admin/catalogue/battery-compare/prepare — case 6 (size, shared limit, missing object)", () => {
  it("should answer 400 for a document over the extraction limit", async () => {
    mockAuth.mockResolvedValue(authResult({ userId: "u-oversize" }));
    mockGetDocument.mockResolvedValue(evidenceDocument({ sizeBytes: EXTRACTION_MAX_BYTES + 1 }));
    const response = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(response.status).toBe(400);
    expect((await bodyOf(response)).error.message).toBe(
      `The stored document is larger than the extraction's ${EXTRACTION_MAX_BYTES / (1024 * 1024)} MB limit`,
    );
    expect(mockRun).not.toHaveBeenCalled();
    expect(mockOpenFile).not.toHaveBeenCalled();
  });

  it("should answer 429 on the sixth extraction for one user, on the upload route's counter", async () => {
    mockAuth.mockResolvedValue(authResult({ userId: "u-limit-shared" }));
    for (let call = 1; call <= 5; call++) {
      const upload = await uploadPOST(uploadRequest());
      expect(upload.status, `upload call ${call}`).toBe(200);
    }
    expect(mockRun).toHaveBeenCalledTimes(5);
    mockRun.mockClear();
    const sixth = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(sixth.status).toBe(429);
    const body = await bodyOf(sixth);
    expect(body.error.type).toBe("rate_limit_exceeded");
    expect(body.error.message).toBe("Extraction rate limit: 5 per hour");
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("should answer 404 when the stored document's file is missing", async () => {
    mockAuth.mockResolvedValue(authResult({ userId: "u-missing-object" }));
    mockOpenFile.mockResolvedValue(null);
    const response = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(response.status).toBe(404);
    expect((await bodyOf(response)).error.message).toBe("The stored document's file is missing");
    expect(mockRun).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/admin/catalogue/battery-compare/prepare — case 7 (one extraction run)", () => {
  it("should pass the object key, the battery's manufacturer, the title and the stored hints", async () => {
    mockAuth.mockResolvedValue(authResult({ userId: "u-run" }));
    mockOpenFile.mockResolvedValue(evidenceFile(evidenceDocument()));
    mockRun.mockResolvedValue(extractedOutcome(7180123));
    const response = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(response.status).toBe(201);
    expect((await bodyOf(response)).result).toEqual({ extractionId: 7180123, reused: false });
    expect(mockRun).toHaveBeenCalledTimes(1);
    const input = mockRun.mock.calls[0]?.[1];
    expect(input?.r2Key).toBe("objects/7180abc");
    expect(input?.manufacturerId).toBe(7180000);
    expect(input?.filename).toBe("Enersys S-series datasheet");
    expect(input?.hints).toEqual({
      manufacturer_name: "Enersys",
      chemistry_hint: "VRLA",
      product_range_hint: "S-series",
    });
  });

  it("should omit the product-range hint when the stored battery has none", async () => {
    mockAuth.mockResolvedValue(authResult({ userId: "u-run-no-range" }));
    sqlite.db.exec(`
      INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
        cell_count, nominal_capacity_ah, length_mm, width_mm, height_mm)
      VALUES (7180002, 7180000, 'S-719', NULL, 'VRLA', 12, 6, 100, 500, 200, 250);
    `);
    mockOpenFile.mockResolvedValue(evidenceFile(evidenceDocument()));
    const response = await POST(prepareRequest({ batteryId: "7180002", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(response.status).toBe(201);
    const input = mockRun.mock.calls[0]?.[1];
    expect(input?.hints).toEqual({ manufacturer_name: "Enersys", chemistry_hint: "VRLA" });
    expect(input?.manufacturerId).toBe(7180000);
  });

  it("should map not_configured to 500 with the upload route's message", async () => {
    mockAuth.mockResolvedValue(authResult({ userId: "u-run-not-configured" }));
    mockOpenFile.mockResolvedValue(evidenceFile(evidenceDocument()));
    mockRun.mockResolvedValue({ kind: "not_configured", extractionId: 7180200 });
    const response = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(response.status).toBe(500);
    expect((await bodyOf(response)).error.message).toBe("AI extraction service not configured");
  });

  it("should map failed to 500 with the extraction's error", async () => {
    mockAuth.mockResolvedValue(authResult({ userId: "u-run-failed" }));
    mockOpenFile.mockResolvedValue(evidenceFile(evidenceDocument()));
    mockRun.mockResolvedValue({ kind: "failed", extractionId: 7180201, error: "model exploded" });
    const response = await POST(prepareRequest({ batteryId: "7180001", evidenceDocumentId: "pdoc_ev_7180" }));
    expect(response.status).toBe(500);
    expect((await bodyOf(response)).error.message).toBe("Extraction failed: model exploded");
  });
});
