import { describe, it, expect, vi, beforeEach } from "vitest";

const mockCaptureLeadAsync = vi.fn().mockResolvedValue({
  erpnext: { success: true, leadName: "LEAD-001", isNew: true },
  listmonk: { success: false, error: "not configured" },
  webhook: { success: false, error: "not configured" },
});

vi.mock("@/lib/lead-pipeline/capture", () => ({
  captureLeadAsync: (...args: unknown[]) => mockCaptureLeadAsync(...args),
}));

import { POST, GET } from "@/app/api/leads/capture/route";
import { NextRequest } from "next/server";

function makeRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/leads/capture", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

const VALID_LEAD = {
  email: "test@example.com",
  fullName: "Test User",
  company: "Acme Inc",
  calculatorType: "ieee-485",
  consent: true,
};

describe("/api/leads/capture", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should accept valid lead data and call captureLeadAsync", async () => {
    const response = await POST(makeRequest(VALID_LEAD));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.pipeline.erpnext.success).toBe(true);
    expect(mockCaptureLeadAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "test@example.com",
        fullName: "Test User",
        calculatorType: "ieee-485",
      }),
      { reportOnly: true },
    );
  });

  it("should capture every lead as report-only, never a marketing opt-in", async () => {
    await POST(makeRequest(VALID_LEAD));
    await POST(makeRequest({ ...VALID_LEAD, consent: false }));

    expect(mockCaptureLeadAsync).toHaveBeenCalledTimes(2);
    expect(mockCaptureLeadAsync).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ email: "test@example.com", consent: true }),
      { reportOnly: true },
    );
    expect(mockCaptureLeadAsync).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ email: "test@example.com", consent: false }),
      { reportOnly: true },
    );
  });

  it("should reject missing email", async () => {
    const response = await POST(makeRequest({ ...VALID_LEAD, email: "" }));
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.success).toBe(false);
    expect(mockCaptureLeadAsync).not.toHaveBeenCalled();
  });

  it("should reject invalid calculatorType", async () => {
    const response = await POST(
      makeRequest({ ...VALID_LEAD, calculatorType: "invalid" }),
    );
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.success).toBe(false);
  });

  it("should reject missing fullName", async () => {
    const response = await POST(makeRequest({ ...VALID_LEAD, fullName: "" }));

    expect(response.status).toBe(400);
  });

  it("should accept h2-venting as calculatorType", async () => {
    const response = await POST(
      makeRequest({ ...VALID_LEAD, calculatorType: "h2-venting" }),
    );
    const data = await response.json();

    expect(data.success).toBe(true);
  });

  it("should include Cache-Control header on success", async () => {
    const response = await POST(makeRequest(VALID_LEAD));

    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("should include Cache-Control header on error", async () => {
    const response = await POST(makeRequest({ email: "bad" }));

    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("should return pipeline status summary", async () => {
    mockCaptureLeadAsync.mockResolvedValueOnce({
      erpnext: { success: true },
      listmonk: { success: false },
      webhook: { success: true },
    });

    const response = await POST(makeRequest(VALID_LEAD));
    const data = await response.json();

    expect(data.pipeline).toStrictEqual({
      erpnext: { success: true },
      listmonk: { success: false },
      webhook: { success: true },
    });
  });

  it("returns booleans only, with no integration error string, when every integration fails", async () => {
    mockCaptureLeadAsync.mockResolvedValueOnce({
      erpnext: { success: false, error: "Validation error (HTTP 417)" },
      listmonk: { success: false, error: "LISTMONK_API_ERROR: list 19 not found" },
      webhook: { success: false, error: "The operation was aborted" },
    });

    const response = await POST(makeRequest(VALID_LEAD));
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(JSON.parse(text)).toStrictEqual({
      success: true,
      message: "Your report is ready for download",
      pipeline: {
        erpnext: { success: false },
        listmonk: { success: false },
        webhook: { success: false },
      },
    });
    expect(text).not.toContain("HTTP 417");
    expect(text).not.toContain("LISTMONK_API_ERROR");
    expect(text).not.toContain("aborted");
    expect(text).not.toContain('"error"');
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("does not echo a configuration message such as 'not configured'", async () => {
    const response = await POST(makeRequest(VALID_LEAD));
    const text = await response.text();

    expect(text).not.toContain("not configured");
    expect(JSON.parse(text).pipeline).toStrictEqual({
      erpnext: { success: true },
      listmonk: { success: false },
      webhook: { success: false },
    });
  });

  it("should return 405 for GET", async () => {
    const response = await GET();
    expect(response.status).toBe(405);
  });
});
