/**
 * Route tests for GET /api/v1/project-documents/[id]/pages (EBATT-925 Sprint 3,
 * SPEC test 11). Reads the stored rows through the page-text store; the store
 * and the auth/scope helpers are mocked.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/project-documents/queries", () => ({
  getUploadById: vi.fn(),
}));
vi.mock("@/lib/project-documents/page-text/page-text-store", () => ({
  getPageTexts: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { getUploadById } from "@/lib/project-documents/queries";
import { getPageTexts } from "@/lib/project-documents/page-text/page-text-store";
import { GET } from "@/app/api/v1/project-documents/[id]/pages/route";
import type { ProjectDocument } from "@/lib/project-documents/types";

const mockAuth = vi.mocked(authenticateRequest);
const mockGetUpload = vi.mocked(getUploadById);
const mockGetPageTexts = vi.mocked(getPageTexts);

const mockDb = { prepare: vi.fn() };

function setupCfContext(): void {
  (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
}

function clearCfContext(): void {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")];
}

function authSuccess(userId: string): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: { userId },
  } as unknown as Awaited<ReturnType<typeof authenticateRequest>>);
}

function authFailure(): void {
  mockAuth.mockResolvedValue({
    success: false,
    error: "Authentication required",
    status: 401,
  } as unknown as Awaited<ReturnType<typeof authenticateRequest>>);
}

function upload(over: Partial<ProjectDocument> = {}): ProjectDocument {
  return {
    id: "upload-1",
    userId: "user-1",
    workflowId: null,
    filename: "spec.pdf",
    fileType: "pdf",
    r2Key: "uploads/spec.pdf",
    fileSizeBytes: 71807,
    status: "pending",
    projectType: null,
    extractedParams: null,
    extractionConfidence: null,
    createdAt: 1000,
    updatedAt: 2000,
    projectId: null,
    ...over,
  };
}

function makeRequest(uploadId: string): NextRequest {
  return new NextRequest(`https://ebatt.ai/api/v1/project-documents/${uploadId}/pages`, {
    method: "GET",
  });
}

function call(uploadId: string): Promise<Response> {
  return GET(makeRequest(uploadId), { params: Promise.resolve({ id: uploadId }) });
}

beforeEach(() => {
  setupCfContext();
  vi.clearAllMocks();
});

afterEach(() => clearCfContext());

describe("GET /api/v1/project-documents/[id]/pages", () => {
  it("returns 401 with no session", async () => {
    authFailure();

    const res = await call("upload-1");
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.error.type).toBe("authentication_error");
  });

  it("returns 404 when the upload is unknown or owned by another user", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(null);

    const res = await call("upload-of-someone-else");
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.type).toBe("validation_error");
    expect(mockGetPageTexts).not.toHaveBeenCalled();
  });

  it("returns intake not_applicable for a non-PDF", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload({ fileType: "docx" }));

    const res = await call("upload-1");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result).toEqual({
      uploadId: "upload-1",
      fileType: "docx",
      pageCount: 0,
      pages: [],
      intake: "not_applicable",
    });
    expect(mockGetPageTexts).not.toHaveBeenCalled();
  });

  it("returns intake complete and the stored pages for a pdf with rows", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload());
    mockGetPageTexts.mockResolvedValue([
      { page: 1, text: "Nominal system voltage: 108 VDC", hasTextLayer: true },
      { page: 2, text: "Backup duration: 8 hrs", hasTextLayer: true },
    ]);

    const res = await call("upload-1");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockGetPageTexts).toHaveBeenCalledWith(mockDb, "upload-1");
    expect(body.result.intake).toBe("complete");
    expect(body.result.pageCount).toBe(2);
    expect(body.result.pages).toEqual([
      { page: 1, text: "Nominal system voltage: 108 VDC", hasTextLayer: true },
      { page: 2, text: "Backup duration: 8 hrs", hasTextLayer: true },
    ]);
  });

  it("returns intake unavailable for a pdf with no stored rows", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload());
    mockGetPageTexts.mockResolvedValue([]);

    const res = await call("upload-1");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result.intake).toBe("unavailable");
    expect(body.result.pageCount).toBe(0);
    expect(body.result.pages).toEqual([]);
  });
});
