/**
 * Route handler tests for POST /api/v1/manufacturer/auth/register (BUG-FIX-120).
 *
 * Verifies the catch block's branching:
 *   - D1 CHECK constraint failed -> 422 with details.errors.<col> (account_status default).
 *   - D1 UNIQUE constraint failed: manufacturer_users.email -> 409 with details.errors.email.
 *   - D1 UNIQUE constraint failed: manufacturers.name -> 409 with details.errors.companyName.
 *
 * registerManufacturer is mocked to throw the constraint errors; checkExistingRegistration
 * is mocked to return no conflict so the code reaches the registerManufacturer call.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/manufacturer-auth/registration-queries", () => ({
  checkExistingRegistration: vi.fn(),
  registerManufacturer: vi.fn(),
}));

vi.mock("@/lib/manufacturer-auth/registration-emails", () => ({
  sendRegistrationVerificationEmail: vi.fn().mockResolvedValue(undefined),
  sendAdminRegistrationNotification: vi.fn().mockResolvedValue(undefined),
}));

import { POST } from "@/app/api/v1/manufacturer/auth/register/route";
import {
  checkExistingRegistration,
  registerManufacturer,
} from "@/lib/manufacturer-auth/registration-queries";

const VALID_BODY = {
  companyName: "Test Batteries Inc",
  country: "United States",
  websiteUrl: "https://test-batteries.com",
  email: "sales@test-batteries.com",
  firstName: "John",
  lastName: "Doe",
  chemistriesOffered: ["VRLA"],
  regionsServed: ["north_america"],
};

function makeRequest(ip: string = "1.2.3.4"): NextRequest {
  return new NextRequest("http://localhost/api/v1/manufacturer/auth/register", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": ip,
    },
    body: JSON.stringify(VALID_BODY),
  });
}

describe("POST /api/v1/manufacturer/auth/register — D1 error branching (BUG-FIX-120)", () => {
  const cfSym = Symbol.for("__cloudflare-context__");
  const originalCfCtx = (globalThis as Record<symbol, unknown>)[cfSym];

  beforeEach(() => {
    (globalThis as Record<symbol, unknown>)[cfSym] = {
      env: { DB: { prepare: vi.fn() }, RESEND_API_KEY: "test-key" },
    };
    vi.mocked(checkExistingRegistration).mockResolvedValue({
      emailExists: false,
      companyExists: false,
    });
    // Suppress structured-error logging for clean test output.
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    (globalThis as Record<symbol, unknown>)[cfSym] = originalCfCtx;
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("CHECK constraint violation -> 422 with details.errors.account_status", async () => {
    vi.mocked(registerManufacturer).mockRejectedValueOnce(
      new Error("CHECK constraint failed: manufacturer_users.account_status"),
    );
    // Use a unique IP per test to avoid in-memory rate limit collision.
    const res = await POST(makeRequest("10.0.0.1"));
    expect(res.status).toBe(422);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("validation_error");
    expect(Array.isArray(data.error.details?.errors?.account_status)).toBe(true);
    expect(data.error.details.errors.account_status.length).toBeGreaterThan(0);
  });

  it("CHECK constraint without column-name still returns 422 with default account_status key", async () => {
    vi.mocked(registerManufacturer).mockRejectedValueOnce(
      new Error("CHECK constraint failed"),
    );
    const res = await POST(makeRequest("10.0.0.2"));
    expect(res.status).toBe(422);
    const data = await res.json();
    expect(data.error.details?.errors?.account_status).toBeDefined();
  });

  it("UNIQUE constraint failed: manufacturer_users.email -> 409 with details.errors.email", async () => {
    vi.mocked(registerManufacturer).mockRejectedValueOnce(
      new Error("UNIQUE constraint failed: manufacturer_users.email"),
    );
    const res = await POST(makeRequest("10.0.0.3"));
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("validation_error");
    expect(Array.isArray(data.error.details?.errors?.email)).toBe(true);
  });

  it("UNIQUE constraint failed: manufacturers.name -> 409 with details.errors.companyName", async () => {
    vi.mocked(registerManufacturer).mockRejectedValueOnce(
      new Error("UNIQUE constraint failed: manufacturers.name"),
    );
    const res = await POST(makeRequest("10.0.0.4"));
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.error.details?.errors?.companyName).toBeDefined();
  });

  it("Other UNIQUE failure (unknown column) falls back to generic 409 without details.errors", async () => {
    vi.mocked(registerManufacturer).mockRejectedValueOnce(
      new Error("UNIQUE constraint failed: manufacturer_users.something_else"),
    );
    const res = await POST(makeRequest("10.0.0.5"));
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.error.details?.errors).toBeUndefined();
  });

  it("Non-constraint error falls through to 500 internal_error", async () => {
    vi.mocked(registerManufacturer).mockRejectedValueOnce(
      new Error("connection lost mid-write"),
    );
    const res = await POST(makeRequest("10.0.0.6"));
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.error.type).toBe("internal_error");
  });

  it("Always logs the raw D1 error message at ERROR level (visible in wrangler tail)", async () => {
    const consoleSpy = vi.spyOn(console, "error");
    vi.mocked(registerManufacturer).mockRejectedValueOnce(
      new Error("CHECK constraint failed: manufacturer_users.account_status"),
    );
    await POST(makeRequest("10.0.0.7"));
    const calls = consoleSpy.mock.calls.map((c) => String(c[0]));
    const logged = calls.find((c) => c.includes("manufacturer_registration_d1_error"));
    expect(logged).toBeDefined();
    expect(logged).toContain("CHECK constraint failed");
  });
});
