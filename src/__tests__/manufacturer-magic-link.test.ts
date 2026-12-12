/**
 * Tests for BUG-FIX-MFR-AUTH: manufacturer magic link email fixes.
 * Bug 1: RESEND_API_KEY threading via parameter (not process.env).
 * Bug 2: Magic link URL points to verify endpoint (not login page).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  sendManufacturerMagicLink,
  generateManufacturerMagicLinkHTML,
  generateManufacturerMagicLinkText,
} from "@/lib/manufacturer-auth/email-templates";
import {
  sendRegistrationVerificationEmail,
  sendRegistrationApprovalEmail,
  sendRegistrationRejectionEmail,
  sendAdminRegistrationNotification,
} from "@/lib/manufacturer-auth/registration-emails";

// Mock global fetch
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

beforeEach(() => {
  vi.clearAllMocks();
  mockFetch.mockResolvedValue({ ok: true, json: async () => ({ id: "test-email-id" }) });
});

describe("Bug 1: apiKey parameter threading", () => {
  it("sendManufacturerMagicLink accepts apiKey as 4th parameter", async () => {
    const result = await sendManufacturerMagicLink(
      "test@example.com",
      "test-token-abc",
      "John",
      "re_test_api_key_123",
    );

    expect(result.success).toBe(true);
    expect(mockFetch).toHaveBeenCalledOnce();

    const [, options] = mockFetch.mock.calls[0];
    expect(options.headers.Authorization).toBe("Bearer re_test_api_key_123");
  });

  it("sendManufacturerMagicLink returns error when apiKey is empty", async () => {
    const result = await sendManufacturerMagicLink(
      "test@example.com",
      "test-token",
      null,
      "",
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe("RESEND_API_KEY not configured");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("sendRegistrationVerificationEmail accepts apiKey parameter", async () => {
    const result = await sendRegistrationVerificationEmail(
      "test@example.com",
      "verify-token",
      "Test Corp",
      "re_test_key",
    );

    expect(result.success).toBe(true);
    const [, options] = mockFetch.mock.calls[0];
    expect(options.headers.Authorization).toBe("Bearer re_test_key");
  });

  it("sendRegistrationApprovalEmail accepts apiKey parameter", async () => {
    const result = await sendRegistrationApprovalEmail(
      "test@example.com",
      "approval-token",
      "Test Corp",
      "re_test_key",
    );

    expect(result.success).toBe(true);
    const [, options] = mockFetch.mock.calls[0];
    expect(options.headers.Authorization).toBe("Bearer re_test_key");
  });

  it("sendRegistrationRejectionEmail accepts apiKey parameter", async () => {
    const result = await sendRegistrationRejectionEmail(
      "test@example.com",
      "Test Corp",
      "re_test_key",
      "Not a good fit",
    );

    expect(result.success).toBe(true);
    const [, options] = mockFetch.mock.calls[0];
    expect(options.headers.Authorization).toBe("Bearer re_test_key");
  });

  it("sendRegistrationRejectionEmail works without reason", async () => {
    const result = await sendRegistrationRejectionEmail(
      "test@example.com",
      "Test Corp",
      "re_test_key",
    );

    expect(result.success).toBe(true);
  });

  it("sendAdminRegistrationNotification accepts apiKey parameter", async () => {
    const result = await sendAdminRegistrationNotification(
      "Test Corp",
      "test@example.com",
      ["VRLA", "LiFePO4"],
      "re_test_key",
    );

    expect(result.success).toBe(true);
    const [, options] = mockFetch.mock.calls[0];
    expect(options.headers.Authorization).toBe("Bearer re_test_key");
  });

  it("registration emails return error when apiKey is empty", async () => {
    const result = await sendRegistrationVerificationEmail(
      "test@example.com",
      "token",
      "Corp",
      "",
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe("RESEND_API_KEY not configured");
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("Bug 2: magic link URL format", () => {
  it("sendManufacturerMagicLink uses verify endpoint URL", async () => {
    await sendManufacturerMagicLink(
      "test@example.com",
      "abc123token",
      "Jane",
      "re_test_key",
    );

    const [, options] = mockFetch.mock.calls[0];
    const body = JSON.parse(options.body);

    expect(body.html).toContain("/api/v1/manufacturer/auth/verify?token=abc123token");
    expect(body.html).not.toContain("/manufacturer/login?token=");
    expect(body.text).toContain("/api/v1/manufacturer/auth/verify?token=abc123token");
  });

  it("generateManufacturerMagicLinkHTML contains verify endpoint URL", () => {
    const html = generateManufacturerMagicLinkHTML({
      firstName: "Test",
      loginUrl: "https://ebatt.ai/api/v1/manufacturer/auth/verify?token=xyz",
    });

    expect(html).toContain("/api/v1/manufacturer/auth/verify?token=xyz");
  });

  it("generateManufacturerMagicLinkText contains verify endpoint URL", () => {
    const text = generateManufacturerMagicLinkText({
      firstName: "Test",
      loginUrl: "https://ebatt.ai/api/v1/manufacturer/auth/verify?token=xyz",
    });

    expect(text).toContain("/api/v1/manufacturer/auth/verify?token=xyz");
  });
});

describe("email content correctness", () => {
  it("sendManufacturerMagicLink sends to correct email address", async () => {
    await sendManufacturerMagicLink(
      "sales@everexceed.com",
      "token123",
      "Sales",
      "re_test_key",
    );

    const [, options] = mockFetch.mock.calls[0];
    const body = JSON.parse(options.body);

    expect(body.to).toEqual(["sales@everexceed.com"]);
    expect(body.from).toBe("eBatt.ai <noreply@ebatt.ai>");
    expect(body.subject).toContain("Manufacturer Portal");
  });

  it("sendManufacturerMagicLink handles null firstName", async () => {
    await sendManufacturerMagicLink(
      "test@example.com",
      "token",
      null,
      "re_test_key",
    );

    const [, options] = mockFetch.mock.calls[0];
    const body = JSON.parse(options.body);

    expect(body.html).toContain("Hello!");
    expect(body.html).not.toContain("Hello, !");
  });

  it("sendManufacturerMagicLink handles Resend API errors", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
      text: async () => "Forbidden",
    });

    const result = await sendManufacturerMagicLink(
      "test@example.com",
      "token",
      null,
      "re_invalid_key",
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain("Resend 403");
  });
});
