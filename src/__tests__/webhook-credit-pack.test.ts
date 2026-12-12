/**
 * Tests for webhook credit_pack routing and processCreditPackPurchase()
 *
 * Mocks: D1 database (globalThis), addPurchasedCredits, getCreditBalance,
 *        sendCreditPurchaseReceipt
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type Stripe from "stripe";

// Mock all external dependencies
vi.mock("@/lib/credits/manager", () => ({
  addPurchasedCredits: vi.fn(),
  getCreditBalance: vi.fn(),
}));

vi.mock("@/lib/delivery/email-receipt", () => ({
  sendCreditPurchaseReceipt: vi.fn(),
}));

import { handleWebhookEvent } from "@/lib/stripe/webhook-handler";
import { addPurchasedCredits, getCreditBalance } from "@/lib/credits/manager";
import { sendCreditPurchaseReceipt } from "@/lib/delivery/email-receipt";

const mockAddPurchasedCredits = vi.mocked(addPurchasedCredits);
const mockGetCreditBalance = vi.mocked(getCreditBalance);
const mockSendCreditReceipt = vi.mocked(sendCreditPurchaseReceipt);

// Mock D1 database
const mockFirst = vi.fn();
const mockBind = vi.fn().mockReturnValue({ first: mockFirst });
const mockPrepare = vi.fn().mockReturnValue({ bind: mockBind });
const mockDB = { prepare: mockPrepare };

// Mock Stripe client
const mockStripeClient = {
  parseSessionMetadata: vi.fn(),
} as any;

function setupCloudflareContext(db: any = mockDB): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: db },
  };
}

function clearCloudflareContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

function makeCreditPackEvent(overrides?: Partial<Record<string, string>>): Stripe.Event {
  return {
    id: "evt_test_123",
    type: "checkout.session.completed",
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: "cs_test_session_123",
        metadata: {
          purchase_type: "credit_pack",
          pack_id: "professional",
          credits_to_grant: "10",
          customer_email: "buyer@company.com",
          customer_user_id: "usr_abc123",
          created_at: new Date().toISOString(),
          ...overrides,
        },
        customer_email: "buyer@company.com",
        amount_total: 24900,
        payment_intent: "pi_test_456",
      } as any,
    },
    object: "event",
    livemode: false,
    pending_webhooks: 0,
    request: null,
    api_version: "2024-12-18",
  } as any;
}

function makePDFPurchaseEvent(): Stripe.Event {
  return {
    id: "evt_test_pdf_001",
    type: "checkout.session.completed",
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: "cs_test_pdf_session",
        metadata: {
          calculator_type: "ieee-485",
          tier: "standard",
          calc_inputs_hash: "hash123",
          customer_email: "buyer@company.com",
          created_at: new Date().toISOString(),
        },
        customer_email: "buyer@company.com",
        amount_total: 2900,
        payment_intent: "pi_test_pdf",
      } as any,
    },
    object: "event",
    livemode: false,
    pending_webhooks: 0,
    request: null,
    api_version: "2024-12-18",
  } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  setupCloudflareContext();
  // Default: user exists by ID
  mockFirst.mockResolvedValue({ id: "usr_abc123" });
  mockAddPurchasedCredits.mockResolvedValue(true);
  mockGetCreditBalance.mockResolvedValue({ total_credits: 10 } as any);
  mockSendCreditReceipt.mockResolvedValue(true);
});

afterEach(() => {
  clearCloudflareContext();
  vi.restoreAllMocks();
});

describe("handleWebhookEvent — credit_pack routing", () => {
  it("should route checkout.session.completed with purchase_type=credit_pack to processCreditPackPurchase", async () => {
    const event = makeCreditPackEvent();
    const result = await handleWebhookEvent(event, mockStripeClient);

    expect(result.success).toBe(true);
    expect(result.creditsPurchased).toBe(true);
    expect(mockAddPurchasedCredits).toHaveBeenCalledOnce();
    // Should NOT call PDF flow
    expect(mockStripeClient.parseSessionMetadata).not.toHaveBeenCalled();
  });

  it("should call addPurchasedCredits with correct params", async () => {
    const event = makeCreditPackEvent();
    await handleWebhookEvent(event, mockStripeClient);

    expect(mockAddPurchasedCredits).toHaveBeenCalledWith(
      "usr_abc123",     // userId
      10,               // creditsToGrant
      "cs_test_session_123", // sessionId
      expect.any(String), // priceId
      24900,            // amountPaid
      expect.objectContaining({ DB: mockDB }), // env
    );
  });

  it("should send credit purchase receipt email on success", async () => {
    const event = makeCreditPackEvent();
    const result = await handleWebhookEvent(event, mockStripeClient);

    expect(result.emailSent).toBe(true);
    expect(mockSendCreditReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "buyer@company.com",
        creditsAdded: 10,
        amountPaid: 24900,
        newBalance: 10,
      }),
    );
  });

  it("should handle user not found by ID or email gracefully", async () => {
    // User not found by ID
    mockFirst
      .mockResolvedValueOnce(null)   // SELECT by ID → null
      .mockResolvedValueOnce(null);  // SELECT by email → null

    const event = makeCreditPackEvent();
    const result = await handleWebhookEvent(event, mockStripeClient);

    expect(result.success).toBe(false);
    expect(result.error).toContain("User not found");
    expect(mockAddPurchasedCredits).not.toHaveBeenCalled();
  });

  it("should handle D1 database unavailable gracefully", async () => {
    clearCloudflareContext();
    // Set globalThis without DB
    (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: {} };

    const event = makeCreditPackEvent();
    const result = await handleWebhookEvent(event, mockStripeClient);

    expect(result.success).toBe(false);
    expect(result.error).toContain("Database unavailable");
    expect(mockAddPurchasedCredits).not.toHaveBeenCalled();
  });
});

describe("handleWebhookEvent — non-credit checkout is acknowledged, never fulfilled (EBATT-581)", () => {
  it("acknowledges a per-report session with success and fulfils nothing", async () => {
    const result = await handleWebhookEvent(makePDFPurchaseEvent(), mockStripeClient);

    expect(result.success).toBe(true);
    expect(result.creditsPurchased).toBeUndefined();
    expect(result.actions.some((a) => a.includes("Not a credit pack checkout"))).toBe(true);
    expect(mockPrepare).not.toHaveBeenCalled();
    expect(mockAddPurchasedCredits).not.toHaveBeenCalled();
    expect(mockSendCreditReceipt).not.toHaveBeenCalled();
  });

  it("acknowledges a session with no metadata without throwing", async () => {
    const event = makePDFPurchaseEvent();
    (event.data.object as any).metadata = null;

    const result = await handleWebhookEvent(event, mockStripeClient);

    expect(result.success).toBe(true);
    expect(mockAddPurchasedCredits).not.toHaveBeenCalled();
  });
});
