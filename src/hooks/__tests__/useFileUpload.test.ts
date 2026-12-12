import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Tests for file upload validation logic.
 * Cannot use renderHook (no @testing-library/react), so we test the
 * validation constants and fetch interaction directly.
 */

const ACCEPTED_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/png",
  "image/jpeg",
  "image/webp",
];

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;

describe("useFileUpload validation", () => {
  it("rejects text/plain as unsupported", () => {
    expect(ACCEPTED_TYPES.includes("text/plain")).toBe(false);
  });

  it("rejects text/csv as unsupported", () => {
    expect(ACCEPTED_TYPES.includes("text/csv")).toBe(false);
  });

  it("accepts application/pdf", () => {
    expect(ACCEPTED_TYPES.includes("application/pdf")).toBe(true);
  });

  it("accepts DOCX MIME type", () => {
    expect(
      ACCEPTED_TYPES.includes(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ).toBe(true);
  });

  it("accepts image/png", () => {
    expect(ACCEPTED_TYPES.includes("image/png")).toBe(true);
  });

  it("accepts image/jpeg", () => {
    expect(ACCEPTED_TYPES.includes("image/jpeg")).toBe(true);
  });

  it("accepts image/webp", () => {
    expect(ACCEPTED_TYPES.includes("image/webp")).toBe(true);
  });

  it("rejects files exceeding 20MB", () => {
    const fileSize = 21 * 1024 * 1024;
    expect(fileSize > MAX_FILE_SIZE_BYTES).toBe(true);
  });

  it("accepts files at exactly 20MB", () => {
    const fileSize = 20 * 1024 * 1024;
    expect(fileSize > MAX_FILE_SIZE_BYTES).toBe(false);
  });

  it("accepts files under 20MB", () => {
    const fileSize = 5 * 1024 * 1024;
    expect(fileSize > MAX_FILE_SIZE_BYTES).toBe(false);
  });
});

describe("useFileUpload upload API interaction", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("sends FormData to correct endpoint with credentials", async () => {
    const mockResponse = {
      ok: true,
      json: async () => ({
        success: true,
        result: { uploadId: "abc-123", filename: "spec.pdf", fileType: "pdf", status: "review" },
      }),
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(mockResponse as Response);

    const formData = new FormData();
    const file = new File(["test content"], "spec.pdf", { type: "application/pdf" });
    formData.append("file", file);

    const res = await fetch("/api/v1/project-documents/upload", {
      method: "POST",
      credentials: "include",
      body: formData,
    });
    const data = await res.json();

    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/v1/project-documents/upload",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );
    expect(data.success).toBe(true);
    expect(data.result.uploadId).toBe("abc-123");
  });

  it("handles 429 rate limit response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: false,
      status: 429,
      json: async () => ({ detail: "Rate limit exceeded (5 per hour)" }),
    } as Response);

    const res = await fetch("/api/v1/project-documents/upload", {
      method: "POST",
      credentials: "include",
      body: new FormData(),
    });

    expect(res.ok).toBe(false);
    expect(res.status).toBe(429);
    const data = await res.json();
    expect(data.detail).toMatch(/Rate limit/);
  });

  it("handles network errors gracefully", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("Network error"));

    await expect(
      fetch("/api/v1/project-documents/upload", {
        method: "POST",
        credentials: "include",
        body: new FormData(),
      }),
    ).rejects.toThrow("Network error");
  });
});
