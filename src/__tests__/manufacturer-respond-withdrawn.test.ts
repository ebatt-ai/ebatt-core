/**
 * POST /api/v1/manufacturer/rfqs/[id]/respond — withdrawn-battery refusal
 * (EBATT-992 Sprint 4, spec §4.7 and Sprint-3 test cases 2-3).
 *
 * A response naming a catalogue battery whose `deactivated_at` is set is refused
 * 409 `validation_error` before any snapshot is built or any row is written. An
 * active match keeps the existing 201 path, and a null match keeps the
 * submitted-fields path (batteryId null).
 *
 * Maps 1:1 to the Sprint 4 plan Phase 4.4 cases:
 *   1. withdrawn match → 409 validation_error; no snapshot, no write
 *   2. active match → 201; snapshot called with batteryId 10; one write
 *   3. null match (regression) → 201; snapshot called with batteryId null
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

// --- Mocks ---

const mockAuth = vi.fn();
vi.mock("@/lib/api/manufacturer-auth-middleware", () => ({
  authenticateManufacturerRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockGetRfq = vi.fn();
vi.mock("@/lib/quotes/manufacturer-queries", () => ({
  getManufacturerRfqById: (...args: unknown[]) => mockGetRfq(...args),
}));

const mockCheckExisting = vi.fn();
const mockGetManufacturerName = vi.fn();
const mockGetQuoteOwnerInfo = vi.fn();
const mockLookupBattery = vi.fn();
const mockGetSnapshot = vi.fn();
const mockCreateResponse = vi.fn();
vi.mock("@/lib/quotes/response-queries", () => ({
  checkExistingResponse: (...args: unknown[]) => mockCheckExisting(...args),
  getManufacturerName: (...args: unknown[]) => mockGetManufacturerName(...args),
  getQuoteOwnerInfo: (...args: unknown[]) => mockGetQuoteOwnerInfo(...args),
  lookupBatteryByModelName: (...args: unknown[]) => mockLookupBattery(...args),
  getBatterySnapshot: (...args: unknown[]) => mockGetSnapshot(...args),
  createQuoteResponse: (...args: unknown[]) => mockCreateResponse(...args),
}));

const mockSendEmail = vi.fn();
vi.mock("@/lib/quotes/email-templates", () => ({
  sendResponseReceivedEmail: (...args: unknown[]) => mockSendEmail(...args),
}));

// --- Fixtures ---

const RESPONSE_BODY = {
  offeredModelName: "EBL10",
  offeredChemistry: "NiCd",
  offeredCapacityAh: 10,
  offeredVoltage: 1.2,
  unitPriceAmount: 100,
  unitPriceCurrency: "USD",
  quantityOffered: 1,
  leadTimeDays: 30,
  incoterm: "CIF",
  originCountry: "CN",
};

function makeBatteryRow(deactivatedAt: number | null) {
  return {
    id: 10,
    model_name: "EBL10",
    chemistry: "NiCd",
    nominal_voltage: 1.2,
    nominal_capacity_ah: 10,
    weight_kg: 0.5,
    length_mm: 50,
    width_mm: 20,
    height_mm: 120,
    design_life_years: 20,
    deactivated_at: deactivatedAt,
    manufacturer_name: "EverExceed",
  };
}

function respondRequest(): NextRequest {
  return new NextRequest(
    "https://ebatt.ai/api/v1/manufacturer/rfqs/rfq-1/respond",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(RESPONSE_BODY),
    },
  );
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: {} } };

  mockAuth.mockResolvedValue({
    success: true,
    context: {
      manufacturerId: 5,
      manufacturerUserId: "mu-5",
      email: "vendor5@example.com",
      role: "sales_rep",
      sessionId: "sess-1",
    },
  });
  mockGetRfq.mockResolvedValue({ id: "rfq-1", title: "RFQ One" });
  mockCheckExisting.mockResolvedValue(null);
  mockGetManufacturerName.mockResolvedValue("EverExceed");
  mockGetQuoteOwnerInfo.mockResolvedValue(null);
  mockGetSnapshot.mockResolvedValue({
    modelName: "EBL10",
    chemistry: "NiCd",
    nominalVoltage: 1.2,
    nominalCapacityAh: 10,
    snapshotTimestamp: 1700000000,
  });
  mockCreateResponse.mockResolvedValue({ id: "resp-1" });
  mockSendEmail.mockResolvedValue({ success: true });
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("POST /api/v1/manufacturer/rfqs/[id]/respond — withdrawn battery", () => {
  it("case 1: withdrawn match → 409 validation_error; no snapshot and no write", async () => {
    mockLookupBattery.mockResolvedValue(makeBatteryRow(1700000000));

    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/respond/route"
    );
    const res = await POST(respondRequest(), {
      params: Promise.resolve({ id: "rfq-1" }),
    });

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe(
      "This battery is no longer offered in the catalogue. Choose an active model.",
    );
    expect(mockGetSnapshot).not.toHaveBeenCalled();
    expect(mockCreateResponse).not.toHaveBeenCalled();
  });

  it("case 2: active match → 201; snapshot built for batteryId 10 and one write", async () => {
    mockLookupBattery.mockResolvedValue(makeBatteryRow(null));

    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/respond/route"
    );
    const res = await POST(respondRequest(), {
      params: Promise.resolve({ id: "rfq-1" }),
    });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(mockGetSnapshot).toHaveBeenCalledWith(
      expect.anything(),
      10,
      expect.objectContaining({ offeredModelName: "EBL10" }),
    );
    expect(mockCreateResponse).toHaveBeenCalledTimes(1);
  });

  it("case 3 (regression): null match → 201; submitted-fields path with batteryId null", async () => {
    mockLookupBattery.mockResolvedValue(null);

    const { POST } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/respond/route"
    );
    const res = await POST(respondRequest(), {
      params: Promise.resolve({ id: "rfq-1" }),
    });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(mockGetSnapshot).toHaveBeenCalledWith(
      expect.anything(),
      null,
      expect.objectContaining({ offeredModelName: "EBL10" }),
    );
    expect(mockCreateResponse).toHaveBeenCalledTimes(1);
  });
});
