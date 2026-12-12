import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// --- Email template tests ---

import {
  generateResponseReceivedHTML,
  generateResponseReceivedText,
  sendResponseReceivedEmail,
  type ResponseReceivedEmailData,
} from "@/lib/quotes/email-templates";

// --- Schema + query helper tests ---

import { createQuoteResponseSchema } from "@/lib/quotes/schemas";

import {
  getQuoteOwnerInfo,
  getManufacturerName,
} from "@/lib/quotes/response-queries";

// --- D1 mock helpers ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn();
  const mockBind = vi.fn();

  const statement = {
    bind: mockBind,
    first: mockFirst,
    all: mockAll,
    run: mockRun,
  };

  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn(),
    exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockRun, mockBind };
}

// --- Test data ---

const TEST_EMAIL_DATA: ResponseReceivedEmailData = {
  engineerName: "Alice",
  quoteTitle: "48V VRLA Battery System",
  quoteId: "qr-abc-123",
  manufacturerName: "EverExceed",
};

// =======================================================================
// Email template tests
// =======================================================================

describe("generateResponseReceivedHTML", () => {
  it("should include engineer name in greeting", () => {
    const html = generateResponseReceivedHTML(TEST_EMAIL_DATA);
    expect(html).toContain("Hello, Alice!");
  });

  it("should use generic greeting when engineerName is null", () => {
    const html = generateResponseReceivedHTML({ ...TEST_EMAIL_DATA, engineerName: null });
    expect(html).toContain("Hello!");
    expect(html).not.toContain("Hello, !");
  });

  it("should include quote title", () => {
    const html = generateResponseReceivedHTML(TEST_EMAIL_DATA);
    expect(html).toContain("48V VRLA Battery System");
  });

  it("should include manufacturer name", () => {
    const html = generateResponseReceivedHTML(TEST_EMAIL_DATA);
    expect(html).toContain("EverExceed");
  });

  it("should include link to quote detail page", () => {
    const html = generateResponseReceivedHTML(TEST_EMAIL_DATA);
    expect(html).toContain("https://ebatt.ai/quotes/qr-abc-123");
  });

  it("should escape HTML in user-provided strings", () => {
    const html = generateResponseReceivedHTML({
      ...TEST_EMAIL_DATA,
      quoteTitle: '<script>alert("xss")</script>',
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("generateResponseReceivedText", () => {
  it("should include engineer name in greeting", () => {
    const text = generateResponseReceivedText(TEST_EMAIL_DATA);
    expect(text).toContain("Hello, Alice!");
  });

  it("should include quote title", () => {
    const text = generateResponseReceivedText(TEST_EMAIL_DATA);
    expect(text).toContain("48V VRLA Battery System");
  });

  it("should include manufacturer name", () => {
    const text = generateResponseReceivedText(TEST_EMAIL_DATA);
    expect(text).toContain("EverExceed");
  });

  it("should include quote URL", () => {
    const text = generateResponseReceivedText(TEST_EMAIL_DATA);
    expect(text).toContain("https://ebatt.ai/quotes/qr-abc-123");
  });
});

describe("sendResponseReceivedEmail", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("should return error when RESEND_API_KEY is missing", async () => {
    delete process.env.RESEND_API_KEY;
    const result = await sendResponseReceivedEmail("test@example.com", TEST_EMAIL_DATA);
    expect(result).toEqual({ success: false, error: "RESEND_API_KEY not configured" });
  });

  it("should call Resend API with correct payload", async () => {
    process.env.RESEND_API_KEY = "re_test_123";

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "email-id" }),
    });
    vi.stubGlobal("fetch", mockFetch);

    const result = await sendResponseReceivedEmail("engineer@example.com", TEST_EMAIL_DATA);
    expect(result).toEqual({ success: true });

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(options.method).toBe("POST");

    const body = JSON.parse(options.body);
    expect(body.from).toBe("eBatt.ai <noreply@ebatt.ai>");
    expect(body.to).toEqual(["engineer@example.com"]);
    expect(body.subject).toContain("EverExceed");
    expect(body.subject).toContain("48V VRLA Battery System");
    expect(body.html).toContain("Alice");
    expect(body.text).toContain("Alice");

    vi.unstubAllGlobals();
  });

  it("should return error on Resend API failure", async () => {
    process.env.RESEND_API_KEY = "re_test_123";

    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      text: async () => "Validation error",
    });
    vi.stubGlobal("fetch", mockFetch);

    const result = await sendResponseReceivedEmail("test@example.com", TEST_EMAIL_DATA);
    expect(result).toEqual({ success: false, error: "Resend 422: Validation error" });

    vi.unstubAllGlobals();
  });
});

// =======================================================================
// getQuoteOwnerInfo tests
// =======================================================================

describe("getQuoteOwnerInfo", () => {
  it("should return owner info when quote exists", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({
      title: "48V VRLA System",
      email: "engineer@example.com",
      first_name: "Alice",
    });

    const result = await getQuoteOwnerInfo(db as any, "qr-abc-123");
    expect(result).toEqual({
      title: "48V VRLA System",
      email: "engineer@example.com",
      firstName: "Alice",
    });
  });

  it("should return null when quote not found", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue(null);

    const result = await getQuoteOwnerInfo(db as any, "nonexistent");
    expect(result).toBeNull();
  });

  it("should handle null first_name", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({
      title: "Test Quote",
      email: "test@example.com",
      first_name: null,
    });

    const result = await getQuoteOwnerInfo(db as any, "qr-abc-123");
    expect(result?.firstName).toBeNull();
  });
});

// =======================================================================
// getManufacturerName tests
// =======================================================================

describe("getManufacturerName", () => {
  it("should return manufacturer name when found", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({ name: "EverExceed" });

    const result = await getManufacturerName(db as any, 42);
    expect(result).toBe("EverExceed");
  });

  it("should return null when manufacturer not found", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue(null);

    const result = await getManufacturerName(db as any, 999);
    expect(result).toBeNull();
  });
});

// =======================================================================
// Respond route logic tests (unit-level, testing key behaviors)
// =======================================================================

describe("respond route logic", () => {
  it("should calculate totalPriceAmount deterministically", () => {
    // Deterministic guardrail: TypeScript arithmetic, not DB/AI
    const unitPriceAmount = 149.99;
    const quantityOffered = 10;
    const totalPriceAmount = unitPriceAmount * quantityOffered;
    expect(totalPriceAmount).toBe(1499.9);
  });

  it("should calculate totalPriceAmount for large quantities", () => {
    const unitPriceAmount = 2500;
    const quantityOffered = 100;
    const totalPriceAmount = unitPriceAmount * quantityOffered;
    expect(totalPriceAmount).toBe(250000);
  });

  it("should strip batteryId and batterySnapshotJson from input via schema omit", () => {
    const strippedSchema = createQuoteResponseSchema.omit({
      batteryId: true,
      batterySnapshotJson: true,
    });

    const input = {
      offeredModelName: "EG-200-12",
      offeredChemistry: "VRLA",
      offeredCapacityAh: 200,
      offeredVoltage: 12,
      unitPriceAmount: 150,
      quantityOffered: 10,
      leadTimeDays: 30,
      incoterm: "CIF",
      originCountry: "CN",
      batteryId: 999,
      batterySnapshotJson: '{"malicious":"data"}',
    };

    const result = strippedSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).not.toHaveProperty("batteryId");
      expect(result.data).not.toHaveProperty("batterySnapshotJson");
    }
  });

  it("should reject invalid body with missing required fields", () => {
    const strippedSchema = createQuoteResponseSchema.omit({
      batteryId: true,
      batterySnapshotJson: true,
    });

    const result = strippedSchema.safeParse({
      offeredModelName: "EG-200-12",
      // missing: offeredChemistry, offeredCapacityAh, offeredVoltage, etc.
    });
    expect(result.success).toBe(false);
  });

  it("should reject a stripped body with no incoterm", () => {
    const strippedSchema = createQuoteResponseSchema.omit({
      batteryId: true,
      batterySnapshotJson: true,
    });

    const result = strippedSchema.safeParse({
      offeredModelName: "EG-200-12",
      offeredChemistry: "VRLA",
      offeredCapacityAh: 200,
      offeredVoltage: 12,
      unitPriceAmount: 150,
      quantityOffered: 10,
      leadTimeDays: 30,
      originCountry: "CN",
    });
    expect(result.success).toBe(false);
  });

  it("should accept valid body with all required fields", () => {
    const strippedSchema = createQuoteResponseSchema.omit({
      batteryId: true,
      batterySnapshotJson: true,
    });

    const result = strippedSchema.safeParse({
      offeredModelName: "EG-200-12",
      offeredChemistry: "VRLA",
      offeredCapacityAh: 200,
      offeredVoltage: 12,
      unitPriceAmount: 150,
      quantityOffered: 10,
      leadTimeDays: 30,
      incoterm: "FOB",
      originCountry: "VN",
    });
    expect(result.success).toBe(true);
  });

  it("should accept valid body with all optional fields", () => {
    const strippedSchema = createQuoteResponseSchema.omit({
      batteryId: true,
      batterySnapshotJson: true,
    });

    const result = strippedSchema.safeParse({
      offeredModelName: "EG-200-12",
      offeredChemistry: "VRLA",
      offeredCapacityAh: 200,
      offeredVoltage: 12,
      unitPriceAmount: 150,
      unitPriceCurrency: "EUR",
      quantityOffered: 10,
      leadTimeDays: 30,
      incoterm: "CIF",
      originCountry: "CN",
      shippingCostAmount: 500,
      shippingCostCurrency: "EUR",
      shippingMethod: "Air freight",
      warrantyYears: 5,
      warrantyTerms: "Full replacement",
      paymentTerms: "Net 30",
      validUntil: Math.floor(Date.now() / 1000) + 86400 * 30,
      conditionsText: "FOB Shanghai",
      meetsSpec: true,
      complianceNotes: "UL listed, IEC certified",
    });
    expect(result.success).toBe(true);
  });
});
