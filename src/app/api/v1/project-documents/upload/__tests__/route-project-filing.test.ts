/**
 * EBATT-539 Sprint 3: POST /api/v1/project-documents/upload files an upload
 * carrying an owned `projectId` into that project's register (SPECIFICATION)
 * before extraction starts, and E1 lists the filed types (T3-1 … T3-9).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/project-documents/queries", () => ({
  createUploadRecord: vi.fn(),
  countRecentUploads: vi.fn(),
  updateUploadStatus: vi.fn(),
}));

vi.mock("@/lib/project-documents/extraction-engine", () => ({
  extractProjectParameters: vi.fn(),
  isExtractionError: vi.fn(() => false),
  isDatasheetRouting: vi.fn(() => false),
}));

vi.mock("@/lib/ai/tools/datasheet-tools", () => ({
  extractBatterySpecs: vi.fn(),
}));

// The route chains `.catch(...)` on the result, so the mock must return a Promise.
vi.mock("@/lib/doc-register/extraction-bg", () => ({
  runExtractionInBackground: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/lib/doc-register/ownership", () => ({
  verifyProjectContextOwnership: vi.fn(),
}));

// Partial mock: ASSISTANT_UPLOAD_DOC_TYPE stays the real constant.
vi.mock("@/lib/doc-register/file-upload", async () => ({
  ...(await vi.importActual<typeof import("@/lib/doc-register/file-upload")>(
    "@/lib/doc-register/file-upload",
  )),
  fileUploadToProject: vi.fn(),
}));

// EBATT-925 Sprint 3: the route calls the page-text intake after filing. Mock it
// so this suite never loads the store's dynamic `unpdf` import.
vi.mock("@/lib/project-documents/page-text/page-text-store", () => ({
  runPageTextIntake: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { createUploadRecord, countRecentUploads } from "@/lib/project-documents/queries";
import { runExtractionInBackground } from "@/lib/doc-register/extraction-bg";
import { verifyProjectContextOwnership } from "@/lib/doc-register/ownership";
import { ASSISTANT_UPLOAD_DOC_TYPE, fileUploadToProject } from "@/lib/doc-register/file-upload";
import { runPageTextIntake } from "@/lib/project-documents/page-text/page-text-store";
import { PHASE_META } from "@/lib/project-workspace/phase-model";
import { stageForDocType } from "@/lib/project-context/doc-type-stage";

const mockAuth = vi.mocked(authenticateRequest);
const mockCreateUpload = vi.mocked(createUploadRecord);
const mockCountRecent = vi.mocked(countRecentUploads);
const mockRunExtraction = vi.mocked(runExtractionInBackground);
const mockOwnership = vi.mocked(verifyProjectContextOwnership);
const mockFile = vi.mocked(fileUploadToProject);
const mockIntake = vi.mocked(runPageTextIntake);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
const mockPut = vi.fn();

// The in-memory rate limiter is module-level; a fresh userId per test keeps the
// 5/hour cap from bleeding between cases.
let userCounter = 0;

function setEnv(withDocs: boolean): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: withDocs ? { DB: mockDb, PROJECT_DOCS: { put: mockPut } } : { DB: mockDb },
  };
}

beforeEach(() => {
  setEnv(true);
  vi.clearAllMocks();
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  userCounter += 1;
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: `user-${userCounter}`,
      email: "test@example.com",
      tenantId: "ebatt",
      rateLimitTier: "free",
      role: "user",
    },
  } as any);
  mockCountRecent.mockResolvedValue(0);
  mockCreateUpload.mockResolvedValue("upload-1");
  mockRunExtraction.mockResolvedValue(undefined);
  mockOwnership.mockResolvedValue(true);
  mockFile.mockResolvedValue({
    docRegisterId: "doc-1",
    docNumber: "PRJ-TEST-SPECIFICATION-001",
    reused: false,
  });
});

afterEach(() => {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const URL = "https://ebatt.ai/api/v1/project-documents/upload";
const PDF_BYTES = "%PDF-1.4\n%%EOF\n";

function uploadRequest(file: File, fields: Record<string, string> = {}): NextRequest {
  const fd = new FormData();
  fd.append("file", file);
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return new NextRequest(URL, { method: "POST", body: fd });
}

function pdfFile(): File {
  return new File([PDF_BYTES], "spec.pdf", { type: "application/pdf" });
}

describe("POST /api/v1/project-documents/upload — project filing (EBATT-539)", () => {
  let POST: typeof import("../route").POST;

  beforeEach(async () => {
    POST = (await import("../route")).POST;
  });

  it("T3-1 should file a PDF with an owned projectId and return the filing", async () => {
    const file = pdfFile();
    const res = await POST(uploadRequest(file, { projectId: "p1" }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result.projectId).toBe("p1");
    expect(body.result.filedDocId).toBe("doc-1");
    expect(body.result.docNumber).toBe("PRJ-TEST-SPECIFICATION-001");
    expect(mockFile).toHaveBeenCalledTimes(1);
    expect(mockFile.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        projectId: "p1",
        uploadId: "upload-1",
        docType: "SPECIFICATION",
        title: "spec.pdf",
        filename: "spec.pdf",
        mimeType: "application/pdf",
        r2Key: expect.stringMatching(/^project-docs\/user-\d+\//),
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        fileSizeBytes: file.size,
      }),
    );
    // The key filed is the one this request stored in R2.
    expect(mockFile.mock.calls[0][1].r2Key).toBe(mockPut.mock.calls[0][0]);
    expect(mockCreateUpload.mock.calls[0][1]).not.toHaveProperty("projectId");
    // EBATT-925: the page-text intake still runs on the filing path.
    expect(mockIntake).toHaveBeenCalledTimes(1);
  });

  it("T3-2 should file the upload before extraction starts", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "k");
    const res = await POST(uploadRequest(pdfFile(), { projectId: "p1" }));

    expect(res.status).toBe(200);
    expect(mockRunExtraction).toHaveBeenCalledTimes(1);
    expect(mockFile.mock.invocationCallOrder[0]).toBeLessThan(
      mockRunExtraction.mock.invocationCallOrder[0],
    );
  });

  it("T3-3 should return 404 and store nothing when the project is not owned", async () => {
    mockOwnership.mockResolvedValue(false);
    const res = await POST(uploadRequest(pdfFile(), { projectId: "p1" }));
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.message).toContain("Project not found");
    expect(mockPut).not.toHaveBeenCalled();
    expect(mockCreateUpload).not.toHaveBeenCalled();
    expect(mockFile).not.toHaveBeenCalled();
    expect(mockRunExtraction).not.toHaveBeenCalled();
  });

  it("T3-4 should return 503 when PROJECT_DOCS is unbound and a projectId is sent", async () => {
    setEnv(false);
    const res = await POST(uploadRequest(pdfFile(), { projectId: "p1" }));
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body.error.message).toContain("Storage not configured");
    expect(mockOwnership).not.toHaveBeenCalled();
    expect(mockCreateUpload).not.toHaveBeenCalled();
    expect(mockFile).not.toHaveBeenCalled();
  });

  it.each([
    ["T3-5 absent", {}],
    ["T3-7 whitespace-only", { projectId: "   " }],
  ])("%s projectId should leave the upload unfiled", async (_label, fields) => {
    const res = await POST(uploadRequest(pdfFile(), fields));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result.projectId).toBeNull();
    expect(body.result.filedDocId).toBeNull();
    expect(body.result.docNumber).toBeNull();
    expect(mockOwnership).not.toHaveBeenCalled();
    expect(mockFile).not.toHaveBeenCalled();
  });

  it("T3-6 should ignore projectId on a CSV upload", async () => {
    const csv = new File(["name,type,rating,duration\nInverter,continuous,4kW,30"], "loads.csv", {
      type: "text/csv",
    });
    const res = await POST(uploadRequest(csv, { projectId: "p1" }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result.status).toBe("parsed");
    expect(mockOwnership).not.toHaveBeenCalled();
    expect(mockFile).not.toHaveBeenCalled();
  });

  it("T3-8 should return 500 and not start extraction when filing throws", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "k");
    mockFile.mockRejectedValue(new Error("batch failed"));
    const res = await POST(uploadRequest(pdfFile(), { projectId: "p1" }));

    expect(res.status).toBe(500);
    expect(mockRunExtraction).not.toHaveBeenCalled();
  });
});

describe("PHASE_META.E1 (EBATT-539)", () => {
  it("T3-9 should list the Assistant upload type and customer requirements under E1's stages", () => {
    const e1 = PHASE_META.E1;
    expect(e1.docTypes).toContain(ASSISTANT_UPLOAD_DOC_TYPE);
    expect(e1.docTypes).toContain("CUSTOMER_REQUIREMENTS");
    for (const dt of e1.docTypes) {
      expect(e1.stages).toContain(stageForDocType(dt));
    }
  });
});
