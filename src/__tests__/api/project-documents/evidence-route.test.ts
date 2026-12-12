/**
 * Route tests for POST /api/v1/project-documents/[id]/evidence (EBATT-925
 * Sprint 4, SPEC tests 1–7). The store and the auth/scope helpers are mocked;
 * the real quote check runs so the matching semantics are what ships.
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
import { POST } from "@/app/api/v1/project-documents/[id]/evidence/route";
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
    status: "review",
    projectType: null,
    extractedParams: null,
    extractionConfidence: null,
    createdAt: 1000,
    updatedAt: 2000,
    projectId: null,
    ...over,
  };
}

function makeRequest(uploadId: string, body: unknown): NextRequest {
  return new NextRequest(`https://ebatt.ai/api/v1/project-documents/${uploadId}/evidence`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function call(uploadId: string, body: unknown): Promise<Response> {
  return POST(makeRequest(uploadId, body), { params: Promise.resolve({ id: uploadId }) });
}

const PAGE_ONE = "Nominal system voltage: 108 VDC\nBackup duration: 8 hrs";

beforeEach(() => {
  setupCfContext();
  vi.clearAllMocks();
});

afterEach(() => clearCfContext());

describe("POST /api/v1/project-documents/[id]/evidence", () => {
  it("returns 401 with no session", async () => {
    authFailure();

    const res = await call("upload-1", { page: 1, quote: "108 VDC" });
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.error.type).toBe("authentication_error");
    expect(mockGetPageTexts).not.toHaveBeenCalled();
  });

  it("returns 404 when the upload is unknown or owned by another user", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(null);

    const res = await call("upload-of-someone-else", { page: 1, quote: "108 VDC" });
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.type).toBe("validation_error");
    expect(mockGetPageTexts).not.toHaveBeenCalled();
  });

  it("returns 400 for page 0 or an empty quote", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload());

    const badPage = await call("upload-1", { page: 0, quote: "108 VDC" });
    expect(badPage.status).toBe(400);
    expect((await badPage.json()).error.type).toBe("validation_error");

    const emptyQuote = await call("upload-1", { page: 1, quote: "   " });
    expect(emptyQuote.status).toBe(400);
    expect(mockGetPageTexts).not.toHaveBeenCalled();
  });

  it("returns 422 page_not_found when the page is not stored", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload());
    mockGetPageTexts.mockResolvedValue([
      { page: 1, text: PAGE_ONE, hasTextLayer: true },
    ]);

    const res = await call("upload-1", { page: 2, quote: "108 VDC" });
    const body = await res.json();

    expect(res.status).toBe(422);
    expect(body.error.details).toEqual({ quote_verified: false, reason: "page_not_found" });
  });

  it("returns 422 no_text_layer for a stored page with no text", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload());
    mockGetPageTexts.mockResolvedValue([{ page: 1, text: "", hasTextLayer: false }]);

    const res = await call("upload-1", { page: 1, quote: "108 VDC" });
    const body = await res.json();

    expect(res.status).toBe(422);
    expect(body.error.details).toEqual({ quote_verified: false, reason: "no_text_layer" });
  });

  it("returns 422 quote_not_found when the quote is absent from the page", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload());
    mockGetPageTexts.mockResolvedValue([
      { page: 1, text: PAGE_ONE, hasTextLayer: true },
    ]);

    const res = await call("upload-1", {
      page: 1,
      quote: "This sentence does not appear in the uploaded document.",
    });
    const body = await res.json();

    expect(res.status).toBe(422);
    expect(body.error.details).toEqual({ quote_verified: false, reason: "quote_not_found" });
  });

  it("returns 200 quote_verified for a quote present on the page", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload());
    mockGetPageTexts.mockResolvedValue([
      { page: 1, text: PAGE_ONE, hasTextLayer: true },
    ]);

    const res = await call("upload-1", { page: 1, quote: "Nominal system voltage: 108 VDC" });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result).toEqual({ uploadId: "upload-1", page: 1, quote_verified: true });
    expect(body.metadata.standard).toBe("EBATT-925");
  });

  it("matches a quote copied across a stored line break", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload());
    mockGetPageTexts.mockResolvedValue([
      { page: 1, text: PAGE_ONE, hasTextLayer: true },
    ]);

    const res = await call("upload-1", { page: 1, quote: "108 VDC Backup duration: 8 hrs" });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result.quote_verified).toBe(true);
  });
});

const T1_PAGES = [
  {
    page: 1,
    text: "Project:   Remote Substation — 108 VDC Standby Power System",
    hasTextLayer: true,
  },
  {
    page: 2,
    text: "Ambient temperature range:   15°C to 30°C , year-round",
    hasTextLayer: true,
  },
  {
    page: 3,
    text: "c) Each charger shall independently be capable of supplying the full connected standing load\n(2500 W) indefinitely while simultaneously recharging its associated battery strings.",
    hasTextLayer: true,
  },
  {
    page: 5,
    text: "Design margin   1.15   Contingency for unforeseen load growth / calculation uncertainty\nTemperature\ncorrection basis   15°C   Coldest ambient in the site's 15–30°C operating range (capacity-\nlimiting case)",
    hasTextLayer: true,
  },
];

describe("POST /api/v1/project-documents/[id]/evidence { params } (EBATT-954)", () => {
  it("returns the read-only evidence map with EBATT-954 metadata", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload());
    mockGetPageTexts.mockResolvedValue(T1_PAGES);

    const res = await call("upload-1", {
      params: {
        systemVoltage: 108,
        totalContinuousLoad: 23.15,
        designMarginPercent: 15,
        ambientTemperature: 15,
      },
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result.uploadId).toBe("upload-1");
    expect(body.result.fields.systemVoltage).toMatchObject({ status: "verified", page: 1 });
    expect(body.result.fields.totalContinuousLoad).toMatchObject({ status: "verified", page: 3 });
    expect(body.result.fields.designMarginPercent).toMatchObject({ status: "verified", page: 5 });
    expect(body.result.fields.ambientTemperature).toMatchObject({ status: "verified", page: 5 });
    expect(body.metadata.standard).toBe("EBATT-954");
    expect(mockGetPageTexts).toHaveBeenCalledTimes(1);
    expect(mockGetUpload).toHaveBeenCalledTimes(1);
  });

  it("returns 400 when params hold more than 64 keys", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload());
    const params: Record<string, number> = {};
    for (let index = 0; index < 65; index += 1) params[`key${index}`] = index;

    const res = await call("upload-1", { params });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.type).toBe("validation_error");
    expect(mockGetPageTexts).not.toHaveBeenCalled();
  });

  it("returns 200 with result.fields when an extracted loadSummary exceeds 200 characters", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload());
    mockGetPageTexts.mockResolvedValue(T1_PAGES);

    const res = await call("upload-1", {
      params: { systemVoltage: 108, loadSummary: "x".repeat(250) },
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(typeof body.result.fields).toBe("object");
    expect(body.result.fields.systemVoltage).toMatchObject({ status: "verified", page: 1 });
    expect(body.metadata.standard).toBe("EBATT-954");
    expect(mockGetPageTexts).toHaveBeenCalledTimes(1);
  });

  it("returns 400 when a params string value exceeds 2,000 characters", async () => {
    authSuccess("user-1");
    mockGetUpload.mockResolvedValue(upload());

    const res = await call("upload-1", { params: { preferredManufacturer: "x".repeat(2001) } });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.type).toBe("validation_error");
    expect(mockGetPageTexts).not.toHaveBeenCalled();
  });
});
