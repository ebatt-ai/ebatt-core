/**
 * EBATT-927 (W1-6): POST /api/v1/project-documents/[id]/retry accepts a stalled
 * `extracting` row, claims it with one conditional UPDATE, and settles a key-less
 * retry as a coded error instead of leaving the row extracting. Each case uses a
 * distinct userId because the route's 3/hour limiter is a module-level Map that
 * survives `vi.clearAllMocks`.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/project-documents/queries", () => ({
  getUploadById: vi.fn(),
  updateUploadStatus: vi.fn(),
}));

vi.mock("@/lib/project-documents/extraction-engine", () => ({
  extractProjectParameters: vi.fn(),
  isExtractionError: vi.fn(),
  isDatasheetRouting: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  getUploadById,
  updateUploadStatus,
} from "@/lib/project-documents/queries";
import {
  extractProjectParameters,
  isDatasheetRouting,
  isExtractionError,
} from "@/lib/project-documents/extraction-engine";
import { POST } from "@/app/api/v1/project-documents/[id]/retry/route";

const mockAuth = vi.mocked(authenticateRequest);
const mockGetUploadById = vi.mocked(getUploadById);
const mockUpdateUploadStatus = vi.mocked(updateUploadStatus);
const mockExtract = vi.mocked(extractProjectParameters);
const mockIsExtractionError = vi.mocked(isExtractionError);
const mockIsDatasheetRouting = vi.mocked(isDatasheetRouting);

const NOW_MS = 1_700_000_000_000;
const NOW_SECONDS = NOW_MS / 1000;
const UPLOAD_ID = "upload-1";

let claimChanges = 1;

const mockR2Get = vi.fn();
const mockRun = vi.fn();
const mockBind = vi.fn(() => ({ run: mockRun }));
const mockPrepare = vi.fn(() => ({ bind: mockBind }));

function setupCfContext(): void {
  (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: { prepare: mockPrepare }, PROJECT_DOCS: { get: mockR2Get } },
  };
}

function clearCfContext(): void {
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
}

function authSuccess(userId: string): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: { userId },
  } as unknown as Awaited<ReturnType<typeof authenticateRequest>>);
}

function doc(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: UPLOAD_ID,
    userId: "user-1",
    filename: "spec.pdf",
    fileType: "pdf",
    r2Key: "docs/spec.pdf",
    status: "extracting",
    updatedAt: NOW_SECONDS - 600,
    ...over,
  };
}

function makeRequest(uploadId: string): NextRequest {
  return new NextRequest(
    `https://ebatt.ai/api/v1/project-documents/${uploadId}/retry`,
    { method: "POST" },
  );
}

function callPost(uploadId: string): Promise<Response> {
  return POST(makeRequest(uploadId), {
    params: Promise.resolve({ id: uploadId }),
  });
}

beforeEach(() => {
  setupCfContext();
  vi.useFakeTimers();
  vi.setSystemTime(NOW_MS);
  vi.clearAllMocks();
  delete process.env.ANTHROPIC_API_KEY;
  claimChanges = 1;
  mockRun.mockResolvedValue({ meta: { changes: claimChanges } });
  mockR2Get.mockResolvedValue({
    arrayBuffer: async () => new ArrayBuffer(8),
  });
  mockUpdateUploadStatus.mockResolvedValue(undefined);
});

afterEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
  clearCfContext();
  vi.useRealTimers();
});

describe("POST /api/v1/project-documents/[id]/retry stall handling", () => {
  it("should accept a stalled extracting row with no key and settle it as provider_auth", async () => {
    authSuccess("user-7");
    mockGetUploadById.mockResolvedValue(doc({ userId: "user-7" }) as never);

    const res = await callPost(UPLOAD_ID);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.retried).toBe(true);
    expect(body.result.status).toBe("error");
    expect(body.result.failureCode).toBe("provider_auth");
    expect(mockRun).toHaveBeenCalledTimes(1);
    expect(mockUpdateUploadStatus).toHaveBeenCalledTimes(1);
    const [, , params] = mockUpdateUploadStatus.mock.calls[0];
    expect(params.status).toBe("error");
    expect(JSON.parse(params.extractedParams as string)).toEqual({
      code: "provider_auth",
      phase: "extraction",
    });
    expect(mockExtract).not.toHaveBeenCalled();
  });

  it("should refuse a fresh extracting row with 409 and never read R2", async () => {
    authSuccess("user-8");
    mockGetUploadById.mockResolvedValue(
      doc({ userId: "user-8", updatedAt: NOW_SECONDS - 10 }) as never,
    );

    const res = await callPost(UPLOAD_ID);

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.message).toContain("stalled");
    expect(mockR2Get).not.toHaveBeenCalled();
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("should return 409 when the claim changes 0 rows and not run extraction", async () => {
    authSuccess("user-9");
    mockGetUploadById.mockResolvedValue(
      doc({ userId: "user-9", status: "error" }) as never,
    );
    claimChanges = 0;
    mockRun.mockResolvedValue({ meta: { changes: 0 } });

    const res = await callPost(UPLOAD_ID);

    expect(res.status).toBe(409);
    expect(mockRun).toHaveBeenCalledTimes(1);
    expect(mockExtract).not.toHaveBeenCalled();
    expect(mockUpdateUploadStatus).not.toHaveBeenCalled();
  });

  it("should keep the shipped error-row retry path when a key is configured", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    authSuccess("user-10");
    mockGetUploadById.mockResolvedValue(
      doc({ userId: "user-10", status: "error" }) as never,
    );
    mockIsExtractionError.mockReturnValue(false);
    mockIsDatasheetRouting.mockReturnValue(false);
    mockExtract.mockResolvedValue({
      projectType: "general",
      confidence: 0.8,
      params: { systemVoltage: 125 },
      gaps: [],
      warnings: [],
    } as never);

    const res = await callPost(UPLOAD_ID);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.retried).toBe(true);
    expect(body.result.status).toBe("review");
    expect(mockExtract).toHaveBeenCalledTimes(1);
  });
});
