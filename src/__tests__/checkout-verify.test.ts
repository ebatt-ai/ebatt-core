/**
 * Tests for GET/POST /api/checkout/verify (EBATT-581)
 *
 * Credit packs are the only checkout: a credit-pack session returns the
 * credit body, any other session returns 404 without its data.
 *
 * Mocks: createStripeClient (getCheckoutSession only), BUILD_VERSION.
 * Stripe is LIVE — no real client is ever constructed.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/stripe", async () => {
  const { StripeError } = await import("@/lib/stripe/client");
  const { StripeErrorCode } = await import("@/lib/stripe/types");
  return { createStripeClient: vi.fn(), StripeError, StripeErrorCode };
});
vi.mock("@/lib/build-version", () => ({ BUILD_VERSION: "test-version" }));

import { GET, POST } from "@/app/api/checkout/verify/route";
import { createStripeClient } from "@/lib/stripe";

const getCheckoutSession = vi.fn();
const CREDIT_SESSION = {
  id: "cs_test_credit",
  payment_status: "paid",
  amount_total: 4900,
  currency: "usd",
  customer_email: "buyer@example.com",
  created: 1759400000,
  metadata: { purchase_type: "credit_pack", pack_id: "starter", credits_to_grant: "10", customer_email: "buyer@example.com" },
};
const PER_REPORT_SESSION = {
  ...CREDIT_SESSION,
  id: "cs_test_report",
  metadata: { calculator_type: "ieee-485", tier: "standard", calc_inputs_hash: "hash1234", customer_email: "buyer@example.com", created_at: "2026-10-03T00:00:00.000Z" },
};
const NOT_CREDIT_BODY = { success: false, error: "Not a credit pack checkout session" };
const CREDIT_BODY = {
  success: true,
  sessionId: "cs_test_credit",
  paymentStatus: "paid",
  purchaseType: "credit_pack",
  packId: "starter",
  creditsGranted: 10,
  amountTotal: 4900,
  currency: "usd",
  customerEmail: "buyer@example.com",
  metadata: CREDIT_SESSION.metadata,
  createdAt: 1759400000,
};

function makeGet(qs: string): NextRequest {
  return new NextRequest(`https://ebatt.ai/api/checkout/verify${qs}`);
}

function makePost(body: Record<string, unknown>): NextRequest {
  return new NextRequest("https://ebatt.ai/api/checkout/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createStripeClient).mockReturnValue({ getCheckoutSession } as any);
});

describe("/api/checkout/verify — credit-pack session", () => {
  it("should return 200 with the credit-pack body on GET", async () => {
    getCheckoutSession.mockResolvedValue(CREDIT_SESSION);

    const res = await GET(makeGet("?session_id=cs_test_credit"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(CREDIT_BODY);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(getCheckoutSession).toHaveBeenCalledWith("cs_test_credit");
  });

  it("should return the same 200 body on POST", async () => {
    getCheckoutSession.mockResolvedValue(CREDIT_SESSION);

    const res = await POST(makePost({ sessionId: "cs_test_credit" }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(CREDIT_BODY);
  });
});

describe("/api/checkout/verify — non-credit session returns 404 (EBATT-581)", () => {
  it("should return 404 without session data for a per-report session on GET", async () => {
    getCheckoutSession.mockResolvedValue(PER_REPORT_SESSION);

    const res = await GET(makeGet("?session_id=cs_test_report"));
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body).toEqual(NOT_CREDIT_BODY);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    for (const key of ["metadata", "customerEmail", "calculationResults", "url"]) {
      expect(body).not.toHaveProperty(key);
    }
  });

  it("should return the same 404 for a per-report session on POST", async () => {
    getCheckoutSession.mockResolvedValue(PER_REPORT_SESSION);

    const res = await POST(makePost({ sessionId: "cs_test_report" }));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual(NOT_CREDIT_BODY);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });

  it("should return 404 when the session metadata is null", async () => {
    getCheckoutSession.mockResolvedValue({ ...PER_REPORT_SESSION, metadata: null });

    const res = await GET(makeGet("?session_id=cs_test_report"));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual(NOT_CREDIT_BODY);
  });
});

describe("/api/checkout/verify — unchanged error paths", () => {
  it("should return 400 when session_id is missing, without calling Stripe", async () => {
    const res = await GET(makeGet(""));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Missing session_id query parameter");
    expect(getCheckoutSession).not.toHaveBeenCalled();
  });

  it("should return 400 for a malformed session_id, without calling Stripe", async () => {
    const res = await GET(makeGet("?session_id=bad"));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Validation failed");
    expect(getCheckoutSession).not.toHaveBeenCalled();
  });

  it("should return 503 when the Stripe client cannot be created", async () => {
    vi.mocked(createStripeClient).mockImplementation(() => {
      throw new Error("STRIPE_SECRET_KEY not configured");
    });

    const res = await GET(makeGet("?session_id=cs_test_credit"));

    expect(res.status).toBe(503);
    expect(getCheckoutSession).not.toHaveBeenCalled();
  });
});
