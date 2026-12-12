import { describe, it, expect, vi, afterEach } from "vitest";
import {
  sendCreditPurchaseReceipt,
  type CreditPurchaseReceiptData,
} from "../email-receipt";

// ── Test Data ────────────────────────────────────────────────────────

const mockCreditReceiptData: CreditPurchaseReceiptData = {
  email: "test@example.com",
  packName: "Starter Pack",
  creditsAdded: 10,
  amountPaid: 4900,
  newBalance: 12,
  paymentId: "pi_test_12345678901234567890",
};

// ── sendCreditPurchaseReceipt ────────────────────────────────────────
// fetch is stubbed in every case, so no request leaves the test process.

describe("sendCreditPurchaseReceipt", () => {
  const originalEnv = process.env.RESEND_API_KEY;

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalEnv !== undefined) {
      process.env.RESEND_API_KEY = originalEnv;
    } else {
      delete process.env.RESEND_API_KEY;
    }
  });

  it("returns false without calling fetch when RESEND_API_KEY is not set", async () => {
    delete process.env.RESEND_API_KEY;
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    const result = await sendCreditPurchaseReceipt(mockCreditReceiptData);
    expect(result).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("posts to the Resend API and returns true on success", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const result = await sendCreditPurchaseReceipt(mockCreditReceiptData);
    expect(result).toBe(true);

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(options.method).toBe("POST");
    expect(options.headers.Authorization).toBe("Bearer re_test_key");

    const body = JSON.parse(options.body);
    expect(body.from).toBe("eBatt.ai Reports <reports@ebatt.ai>");
    expect(body.to).toEqual(["test@example.com"]);
    expect(body.subject).toBe("eBatt.ai — Credit Pack Purchase Confirmation");
    expect(body.text).toContain("Amount: $49.00 USD");
  });

  it("escapes HTML in user data", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    await sendCreditPurchaseReceipt({
      ...mockCreditReceiptData,
      email: "test<script>@example.com",
    });

    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.html).not.toContain("<script>");
    expect(body.html).toContain("&lt;script&gt;");
  });
});
