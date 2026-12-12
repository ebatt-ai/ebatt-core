/**
 * EBATT-927 (W1-6): GET /api/v1/project-documents/[id]/status reports a derived
 * `stalled` / `stalledCode` beside the unchanged stored `status`. Mocks the auth
 * middleware and `getUploadById`; the route only needs the cf-context DB to be
 * truthy.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/project-documents/queries", () => ({
  getUploadById: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { getUploadById } from "@/lib/project-documents/queries";
import { GET } from "@/app/api/v1/project-documents/[id]/status/route";

const mockAuth = vi.mocked(authenticateRequest);
const mockGetUploadById = vi.mocked(getUploadById);

const NOW_MS = 1_700_000_000_000;
const NOW_SECONDS = NOW_MS / 1000;

function setupCfContext(): void {
  (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: {} },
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

function authFailure(): void {
  mockAuth.mockResolvedValue({
    success: false,
    error: "Authentication required",
    status: 401,
  } as unknown as Awaited<ReturnType<typeof authenticateRequest>>);
}

function upload(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "upload-1",
    userId: "user-1",
    filename: "spec.pdf",
    status: "extracting",
    updatedAt: NOW_SECONDS - 600,
    projectType: null,
    extractionConfidence: null,
    extractedParams: null,
    ...over,
  };
}

function makeRequest(uploadId: string): NextRequest {
  return new NextRequest(
    `https://ebatt.ai/api/v1/project-documents/${uploadId}/status`,
    { method: "GET" },
  );
}

function callGet(uploadId: string): Promise<Response> {
  return GET(makeRequest(uploadId), {
    params: Promise.resolve({ id: uploadId }),
  });
}

beforeEach(() => {
  setupCfContext();
  vi.useFakeTimers();
  vi.setSystemTime(NOW_MS);
  vi.clearAllMocks();
});

afterEach(() => {
  clearCfContext();
  vi.useRealTimers();
});

describe("GET /api/v1/project-documents/[id]/status stall flag", () => {
  it("should report an extracting row 600 s old as stalled, keeping the stored status", async () => {
    authSuccess("user-1");
    mockGetUploadById.mockResolvedValue(upload() as never);

    const res = await callGet("upload-1");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.status).toBe("extracting");
    expect(body.result.stalled).toBe(true);
    expect(body.result.stalledCode).toBe("extraction_stalled");
    expect(mockGetUploadById).toHaveBeenCalledWith({}, "upload-1", "user-1");
  });

  it("should report a fresh extracting row as not stalled with a null code", async () => {
    authSuccess("user-2");
    mockGetUploadById.mockResolvedValue(
      upload({ userId: "user-2", updatedAt: NOW_SECONDS - 60 }) as never,
    );

    const res = await callGet("upload-1");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.status).toBe("extracting");
    expect(body.result.stalled).toBe(false);
    expect(body.result.stalledCode).toBeNull();
  });

  it("should not stall a terminal review row an hour old", async () => {
    authSuccess("user-3");
    mockGetUploadById.mockResolvedValue(
      upload({
        userId: "user-3",
        status: "review",
        updatedAt: NOW_SECONDS - 3_600,
      }) as never,
    );

    const res = await callGet("upload-1");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.status).toBe("review");
    expect(body.result.stalled).toBe(false);
    expect(body.result.stalledCode).toBeNull();
  });

  it("should return 404 for an unknown upload", async () => {
    authSuccess("user-4");
    mockGetUploadById.mockResolvedValue(null as never);

    const res = await callGet("missing");

    expect(res.status).toBe(404);
  });

  it("should return 401 for an unauthenticated request", async () => {
    authFailure();

    const res = await callGet("upload-1");

    expect(res.status).toBe(401);
    expect(mockGetUploadById).not.toHaveBeenCalled();
  });
});
