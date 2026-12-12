/**
 * Tests for GET /api/download/[token] route handler
 *
 * Mocks: verifyDownloadToken, getPDFStream from @/lib/delivery/pdf-storage
 * Note: Next.js 15 uses async params: { params: Promise<{ token: string }> }
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

// Mock the pdf-storage module before importing the route
vi.mock("@/lib/delivery/pdf-storage", () => ({
  verifyDownloadToken: vi.fn(),
  getPDFStream: vi.fn(),
}));

import { GET, POST } from "../route";
import { verifyDownloadToken, getPDFStream } from "@/lib/delivery/pdf-storage";

const mockVerify = vi.mocked(verifyDownloadToken);
const mockGetPDF = vi.mocked(getPDFStream);

// ── Helpers ──────────────────────────────────────────────────────────

function makeRequest(
  token: string,
  ip: string = "1.2.3.4",
): { request: NextRequest; params: { params: Promise<{ token: string }> } } {
  const url = `https://ebatt.ai/api/download/${token}`;
  const request = new NextRequest(url, {
    headers: {
      "CF-Connecting-IP": ip,
    },
  });
  return {
    request,
    params: { params: Promise.resolve({ token }) },
  };
}

// ── Setup / Teardown ──────────────────────────────────────────────────

beforeEach(() => {
  mockVerify.mockReset();
  mockGetPDF.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ── GET handler ──────────────────────────────────────────────────────

describe("GET handler", () => {
  it("returns 429 HTML error page when rate limited", async () => {
    // The rate limit is 10 per hour per IP
    // Use a unique IP for this test to avoid interference
    const testIP = "10.0.0.1";
    mockVerify.mockReturnValue({ isValid: false, fileKey: "" });

    let lastResponse;
    for (let i = 0; i < 11; i++) {
      const { request, params } = makeRequest("some-token", testIP);
      lastResponse = await GET(request, params);
    }

    expect(lastResponse!.status).toBe(429);
    expect(lastResponse!.headers.get("Retry-After")).toBe("3600");
    expect(lastResponse!.headers.get("Content-Type")).toBe("text/html");
    const body = await lastResponse!.text();
    expect(body).toContain("<!DOCTYPE html>");
    expect(body).toContain("Too Many Requests");
  });

  it("returns 400 HTML error page when token param is empty", async () => {
    const { request, params } = makeRequest("", "10.0.0.2");
    const response = await GET(request, params);
    expect(response.status).toBe(400);
    expect(response.headers.get("Content-Type")).toBe("text/html");
    const body = await response.text();
    expect(body).toContain("<!DOCTYPE html>");
    expect(body).toContain("Invalid Download Link");
  });

  it("returns 401 for an invalid/tampered token", async () => {
    mockVerify.mockReturnValue({ isValid: false, fileKey: "" });

    const { request, params } = makeRequest("garbage-token", "10.0.0.3");
    const response = await GET(request, params);

    expect(response.status).toBe(401);
    const body = await response.text();
    expect(body).toContain("Download Link Expired");
    expect(body).toContain("<!DOCTYPE html>");
  });

  it("returns 404 HTML error page when token is valid but file does not exist in R2", async () => {
    mockVerify.mockReturnValue({
      isValid: true,
      fileKey: "pdfs/ieee-485/standard/abc123.pdf",
    });
    mockGetPDF.mockResolvedValue(null);

    const { request, params } = makeRequest("valid-token", "10.0.0.4");
    const response = await GET(request, params);

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe("text/html");
    const body = await response.text();
    expect(body).toContain("<!DOCTYPE html>");
    expect(body).toContain("File Not Found");
  });

  it("returns 200 with PDF stream when token is valid and file exists", async () => {
    mockVerify.mockReturnValue({
      isValid: true,
      fileKey: "pdfs/ieee-485/standard/abc123.pdf",
    });

    const pdfContent = new TextEncoder().encode("%PDF-1.4 test content");
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(pdfContent);
        controller.close();
      },
    });

    mockGetPDF.mockResolvedValue({ stream, size: pdfContent.length });

    const { request, params } = makeRequest("valid-token", "10.0.0.5");
    const response = await GET(request, params);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(response.headers.get("Content-Disposition")).toContain("attachment");
  });

  it("returns 500 when getPDFStream throws", async () => {
    mockVerify.mockReturnValue({
      isValid: true,
      fileKey: "pdfs/ieee-485/standard/abc123.pdf",
    });
    mockGetPDF.mockRejectedValue(new Error("R2 connection failed"));

    const { request, params } = makeRequest("valid-token", "10.0.0.6");
    const response = await GET(request, params);

    expect(response.status).toBe(500);
    const body = await response.text();
    expect(body).toContain("Server Error");
    expect(body).toContain("<!DOCTYPE html>");
    // Verify no internal details leaked
    expect(body).not.toContain("R2 connection failed");
  });
});

// ── POST handler ─────────────────────────────────────────────────────

describe("POST handler", () => {
  it("returns 405 with Allow: GET header", async () => {
    const response = await POST();
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET");
  });
});
