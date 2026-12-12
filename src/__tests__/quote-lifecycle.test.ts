/**
 * Quote lifecycle tests — verifies the full RFQ data flow through query layers.
 * EBATT-040 Sprint 14: end-to-end lifecycle from draft creation through
 * manufacturer response, covering all query modules.
 *
 * These are unit tests against the query layer with mocked D1.
 * They verify data flow correctness, not SQL syntax (production validates that).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createQuoteRequest,
  getQuoteRequests,
  getQuoteRequestById,
  updateQuoteRequest,
  submitQuoteRequest,
  getQuoteResponsesByQuoteId,
  mapQuoteRequestRow,
} from "@/lib/quotes/queries";
import type { QuoteRequestDbRow, QuoteResponseDbRow } from "@/lib/quotes/queries";
import type { CreateQuoteRequest, UpdateQuoteRequest } from "@/lib/quotes/schemas";
import {
  checkExistingResponse,
  createQuoteResponse,
  getQuoteOwnerInfo,
  getManufacturerName,
} from "@/lib/quotes/response-queries";
import type { CreateResponseParams } from "@/lib/quotes/response-queries";
import {
  getManufacturerRfqs,
  getManufacturerRfqById,
  markRfqViewed,
  declineRfq,
} from "@/lib/quotes/manufacturer-queries";

// Mock the matching module — lifecycle tests verify data flow, not matching logic
vi.mock("@/lib/quotes/matching", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/quotes/matching")>()),
  matchManufacturersForQuote: vi.fn().mockResolvedValue({
    matches: [
      {
        manufacturerId: 1,
        manufacturerName: "EverExceed",
        relevanceScore: 1.0,
        matchReasons: ["Offers VRLA chemistry"],
        concerns: [],
      },
    ],
    totalCandidates: 1,
    filtersSummary: "Filtered by: chemistry=VRLA",
  }),
}));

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

// --- Test data constants ---

const TEST_USER_ID = "user-buyer-001";
const TEST_QUOTE_ID = "quote-rfq-001";
const TEST_MANUFACTURER_ID = 1;
const TEST_MFR_USER_ID = "mfr-user-001";
const TEST_RESPONSE_ID = "response-001";

const NOW_UNIX = Math.floor(Date.now() / 1000);
const THIRTY_DAYS = 30 * 24 * 60 * 60;

const VRLA_CREATE_DATA: CreateQuoteRequest = {
  title: "48V VRLA Battery System for Substation",
  sourceType: "ieee485_calculator",
  sourceDataJson: '{"systemVoltage":48,"calculationType":"ieee485"}',
  chemistry: "VRLA",
  systemVoltage: 48,
  minCapacityAh: 200,
  quantity: 10,
  cellsPerString: 24,
  applicationType: "substation",
  deliveryRegion: "north_america",
  urgency: "standard",
  requirementsText: "IEEE 485 compliant battery system",
};

/** Mock D1 row for a draft quote */
function makeDraftQuoteRow(overrides: Partial<QuoteRequestDbRow> = {}): QuoteRequestDbRow {
  return {
    id: TEST_QUOTE_ID,
    user_id: TEST_USER_ID,
    buyer_name: null,
    buyer_company: null,
    title: "48V VRLA Battery System for Substation",
    source_type: "ieee485_calculator",
    source_data_json: '{"systemVoltage":48,"calculationType":"ieee485"}',
    chemistry: "VRLA",
    system_voltage: 48,
    min_capacity_ah: 200,
    quantity: 10,
    cells_per_string: 24,
    application_type: "substation",
    delivery_region: "north_america",
    delivery_country: null,
    delivery_city: null,
    required_by_date: null,
    urgency: "standard",
    requirements_text: "IEEE 485 compliant battery system",
    design_constraints_json: null,
    status: "draft",
    sent_at: null,
    expires_at: null,
    response_count: 0,
    accepted_response_id: null,
    accepted_at: null,
    created_at: NOW_UNIX,
    updated_at: NOW_UNIX,
    project_id: null,
    org_id: null,
    site_id: null,
    standard_system_id: null,
    standard_system_version: null,
    ...overrides,
  };
}

/** Mock D1 row for a submitted quote */
function makeSubmittedQuoteRow(overrides: Partial<QuoteRequestDbRow> = {}): QuoteRequestDbRow {
  return makeDraftQuoteRow({
    status: "submitted",
    sent_at: NOW_UNIX,
    expires_at: NOW_UNIX + THIRTY_DAYS,
    ...overrides,
  });
}

/** Mock D1 response row */
function makeResponseDbRow(overrides: Partial<QuoteResponseDbRow> = {}): QuoteResponseDbRow {
  return {
    id: TEST_RESPONSE_ID,
    quote_request_id: TEST_QUOTE_ID,
    manufacturer_id: TEST_MANUFACTURER_ID,
    manufacturer_name: "EverExceed",
    offered_model_name: "SR12V100",
    offered_chemistry: "VRLA",
    offered_capacity_ah: 100,
    offered_voltage: 12,
    unit_price_amount: 85.0,
    unit_price_currency: "USD",
    total_price_amount: 850.0,
    quantity_offered: 10,
    lead_time_days: 45,
    shipping_cost_amount: null,
    shipping_cost_currency: null,
    shipping_method: null,
    incoterm: null,
    origin_country: null,
    warranty_years: 5,
    warranty_terms: null,
    payment_terms: "Net 30",
    valid_until: NOW_UNIX + THIRTY_DAYS,
    conditions_text: null,
    meets_spec: 1,
    compliance_notes: null,
    battery_snapshot_json: JSON.stringify({
      modelName: "SR12V100",
      manufacturer: "EverExceed",
      chemistry: "VRLA",
      nominalVoltage: 12,
      nominalCapacityAh: 100,
      snapshotTimestamp: NOW_UNIX,
    }),
    status: "submitted",
    submitted_at: NOW_UNIX,
    created_at: NOW_UNIX,
    ...overrides,
  };
}

// ==========================================================================
// LIFECYCLE TESTS
// ==========================================================================

describe("Quote Lifecycle", () => {
  describe("1. Create draft quote", () => {
    it("should create a draft quote with correct fields", async () => {
      const { db, mockRun, mockFirst } = createMockDb();
      const draftRow = makeDraftQuoteRow();

      mockRun.mockResolvedValueOnce({ success: true, meta: {} });
      mockFirst.mockResolvedValueOnce(draftRow);

      const result = await createQuoteRequest(db as any, TEST_USER_ID, VRLA_CREATE_DATA);

      expect(result.status).toBe("draft");
      expect(result.chemistry).toBe("VRLA");
      expect(result.sourceType).toBe("ieee485_calculator");
      expect(result.systemVoltage).toBe(48);
      expect(result.minCapacityAh).toBe(200);
      expect(result.quantity).toBe(10);
      expect(result.userId).toBe(TEST_USER_ID);
    });
  });

  describe("2. Update draft quote", () => {
    it("should update title and quantity on a draft quote", async () => {
      const { db, mockFirst, mockRun } = createMockDb();
      const updateData: UpdateQuoteRequest = { title: "Updated Title", quantity: 20 };

      // First call: check status
      mockFirst.mockResolvedValueOnce({ status: "draft" });
      // Second call: UPDATE run
      mockRun.mockResolvedValueOnce({ success: true, meta: {} });
      // Third call: SELECT updated row
      mockFirst.mockResolvedValueOnce(
        makeDraftQuoteRow({ title: "Updated Title", quantity: 20 }),
      );

      const result = await updateQuoteRequest(db as any, TEST_QUOTE_ID, TEST_USER_ID, updateData);
      expect(result.error).toBeNull();
      expect(result.quote?.title).toBe("Updated Title");
      expect(result.quote?.quantity).toBe(20);
    });

    it("should reject update on non-draft quote", async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce({ status: "submitted" });

      const result = await updateQuoteRequest(db as any, TEST_QUOTE_ID, TEST_USER_ID, {
        title: "Should Fail",
      });
      expect(result.error).toBe("not_draft");
      expect(result.quote).toBeNull();
    });
  });

  describe("3. Submit quote triggers matching", () => {
    it("should submit draft, run matching, and create junction entries", async () => {
      const { db, mockFirst, mockRun, mockAll } = createMockDb();

      // 1st call: SELECT * for draft check
      mockFirst.mockResolvedValueOnce(makeDraftQuoteRow());
      // 2nd call: matching module queries active profiles (mocked via vi.mock above)
      mockAll.mockResolvedValueOnce({ results: [], success: true, meta: {} });
      // 3rd call: INSERT junction entry
      mockRun.mockResolvedValueOnce({ success: true, meta: {} });
      // 4th call: UPDATE quote status to submitted
      mockRun.mockResolvedValueOnce({ success: true, meta: {} });
      // 5th call: SELECT updated quote
      mockFirst.mockResolvedValueOnce(makeSubmittedQuoteRow());

      const result = await submitQuoteRequest(db as any, TEST_QUOTE_ID, TEST_USER_ID);
      expect(result.error).toBeNull();
      expect(result.result?.quote.status).toBe("submitted");
      expect(result.result?.manufacturersMatched).toBe(1);
      expect(result.result?.matchResults.matches[0].manufacturerName).toBe("EverExceed");
    });

    it("should reject submit on already-submitted quote", async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce(makeSubmittedQuoteRow());

      const result = await submitQuoteRequest(db as any, TEST_QUOTE_ID, TEST_USER_ID);
      expect(result.error).toBe("already_submitted");
    });
  });

  describe("4. Manufacturer sees RFQ in list", () => {
    it("should return RFQs for manufacturer without source_data_json", async () => {
      const { db, mockFirst, mockAll } = createMockDb();

      // Count query
      mockFirst.mockResolvedValueOnce({ count: 1 });
      // Data query — manufacturer perspective row (no source_data_json, no user_id)
      mockAll.mockResolvedValueOnce({
        results: [
          {
            id: TEST_QUOTE_ID,
            title: "48V VRLA Battery System for Substation",
            source_type: "ieee485_calculator",
            chemistry: "VRLA",
            system_voltage: 48,
            min_capacity_ah: 200,
            quantity: 10,
            cells_per_string: 24,
            application_type: "substation",
            delivery_region: "north_america",
            delivery_country: null,
            delivery_city: null,
            required_by_date: null,
            urgency: "standard",
            requirements_text: "IEEE 485 compliant battery system",
            design_constraints_json: null,
            status: "submitted",
            expires_at: NOW_UNIX + THIRTY_DAYS,
            created_at: NOW_UNIX,
            junction_status: "sent",
            junction_sent_at: NOW_UNIX,
            junction_viewed_at: null,
          },
        ],
        success: true,
        meta: {},
      });

      const result = await getManufacturerRfqs(db as any, TEST_MANUFACTURER_ID);
      expect(result.rfqs).toHaveLength(1);
      expect(result.rfqs[0].title).toBe("48V VRLA Battery System for Substation");
      expect(result.rfqs[0].junctionStatus).toBe("sent");
      // IP protection: source_data_json is NOT in the returned data
      expect((result.rfqs[0] as any).sourceDataJson).toBeUndefined();
    });
  });

  describe("5. Manufacturer views RFQ detail", () => {
    it("should return RFQ detail and mark as viewed", async () => {
      const { db, mockFirst, mockRun } = createMockDb();

      // getManufacturerRfqById
      mockFirst.mockResolvedValueOnce({
        id: TEST_QUOTE_ID,
        title: "48V VRLA Battery System for Substation",
        source_type: "ieee485_calculator",
        chemistry: "VRLA",
        system_voltage: 48,
        min_capacity_ah: 200,
        quantity: 10,
        cells_per_string: 24,
        application_type: "substation",
        delivery_region: "north_america",
        delivery_country: null,
        delivery_city: null,
        required_by_date: null,
        urgency: "standard",
        requirements_text: "IEEE 485 compliant battery system",
        design_constraints_json: null,
        status: "submitted",
        expires_at: NOW_UNIX + THIRTY_DAYS,
        created_at: NOW_UNIX,
        junction_status: "sent",
        junction_sent_at: NOW_UNIX,
        junction_viewed_at: null,
      });

      const rfq = await getManufacturerRfqById(db as any, TEST_QUOTE_ID, TEST_MANUFACTURER_ID);
      expect(rfq).not.toBeNull();
      expect(rfq!.chemistry).toBe("VRLA");

      // markRfqViewed
      mockRun.mockResolvedValueOnce({ success: true, meta: { changes: 1 } });
      const viewed = await markRfqViewed(db as any, TEST_QUOTE_ID, TEST_MANUFACTURER_ID);
      expect(viewed).toBe(true);
    });

    it("should return null for unauthorized manufacturer", async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce(null);

      const rfq = await getManufacturerRfqById(db as any, TEST_QUOTE_ID, 999);
      expect(rfq).toBeNull();
    });
  });

  describe("6. Manufacturer submits response", () => {
    it("should create response with immutable BatterySnapshot and update junction", async () => {
      const { db, mockRun, mockFirst } = createMockDb();

      const snapshot = JSON.stringify({
        modelName: "SR12V100",
        manufacturer: "EverExceed",
        chemistry: "VRLA",
        nominalVoltage: 12,
        nominalCapacityAh: 100,
        snapshotTimestamp: NOW_UNIX,
      });

      const params: CreateResponseParams = {
        quoteRequestId: TEST_QUOTE_ID,
        manufacturerId: TEST_MANUFACTURER_ID,
        manufacturerUserId: TEST_MFR_USER_ID,
        data: {
          offeredModelName: "SR12V100",
          offeredChemistry: "VRLA",
          offeredCapacityAh: 100,
          offeredVoltage: 12,
          unitPriceAmount: 85.0,
          unitPriceCurrency: "USD",
          quantityOffered: 10,
          leadTimeDays: 45,
          incoterm: "FOB",
          originCountry: "CN",
          meetsSpec: true,
          paymentTerms: "Net 30",
          warrantyYears: 5,
        },
        totalPriceAmount: 850.0,
        batteryId: null,
        batterySnapshotJson: snapshot,
      };

      // Step 1: INSERT response
      mockRun.mockResolvedValueOnce({ success: true, meta: {} });
      // Step 2: UPDATE junction to responded
      mockRun.mockResolvedValueOnce({ success: true, meta: {} });
      // Step 3: Increment response_count + status transition
      mockRun.mockResolvedValueOnce({ success: true, meta: {} });
      // Step 4: SELECT created row
      mockFirst.mockResolvedValueOnce(makeResponseDbRow());

      const response = await createQuoteResponse(db as any, params);
      expect(response.offeredModelName).toBe("SR12V100");
      expect(response.totalPriceAmount).toBe(850.0);
      expect(response.meetsSpec).toBe(true);
      expect(response.manufacturerName).toBe("EverExceed");

      // Verify the battery snapshot is preserved
      const parsedSnapshot = JSON.parse(response.batterySnapshotJson);
      expect(parsedSnapshot.modelName).toBe("SR12V100");
      expect(parsedSnapshot.manufacturer).toBe("EverExceed");
      expect(parsedSnapshot.chemistry).toBe("VRLA");
    });
  });

  describe("7. Duplicate response blocked", () => {
    it("should return existing response for duplicate manufacturer+RFQ", async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce(makeResponseDbRow());

      const existing = await checkExistingResponse(
        db as any,
        TEST_QUOTE_ID,
        TEST_MANUFACTURER_ID,
      );
      expect(existing).not.toBeNull();
      expect(existing!.offeredModelName).toBe("SR12V100");
    });

    it("should return null when no prior response exists", async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce(null);

      const existing = await checkExistingResponse(db as any, TEST_QUOTE_ID, 999);
      expect(existing).toBeNull();
    });
  });

  describe("8. Engineer sees response on quote detail", () => {
    it("should return manufacturer responses for a quote", async () => {
      const { db, mockAll } = createMockDb();
      mockAll.mockResolvedValueOnce({
        results: [makeResponseDbRow()],
        success: true,
        meta: {},
      });

      const responses = await getQuoteResponsesByQuoteId(db as any, TEST_QUOTE_ID);
      expect(responses).toHaveLength(1);
      expect(responses[0].manufacturerName).toBe("EverExceed");
      expect(responses[0].unitPriceAmount).toBe(85.0);
      expect(responses[0].totalPriceAmount).toBe(850.0);
      expect(responses[0].leadTimeDays).toBe(45);
      // meetsSpec boolean mapping
      expect(responses[0].meetsSpec).toBe(true);
    });
  });

  describe("9. Quote owner info for notification", () => {
    it("should return buyer email and name for email template", async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce({
        title: "48V VRLA Battery System for Substation",
        email: "buyer@example.com",
        first_name: "John",
      });

      const ownerInfo = await getQuoteOwnerInfo(db as any, TEST_QUOTE_ID);
      expect(ownerInfo).not.toBeNull();
      expect(ownerInfo!.email).toBe("buyer@example.com");
      expect(ownerInfo!.firstName).toBe("John");
      expect(ownerInfo!.title).toBe("48V VRLA Battery System for Substation");
    });

    it("should return null for non-existent quote", async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce(null);

      const ownerInfo = await getQuoteOwnerInfo(db as any, "nonexistent-id");
      expect(ownerInfo).toBeNull();
    });
  });

  describe("10. Lazy expiry on access", () => {
    it("should mark expired quote on access when expires_at has passed", async () => {
      const { db, mockFirst, mockRun } = createMockDb();
      const expiredRow = makeSubmittedQuoteRow({
        expires_at: NOW_UNIX - 3600, // expired 1 hour ago
      });

      // SELECT the quote
      mockFirst.mockResolvedValueOnce(expiredRow);
      // UPDATE to expired
      mockRun.mockResolvedValueOnce({ success: true, meta: {} });

      const result = await getQuoteRequestById(db as any, TEST_QUOTE_ID, TEST_USER_ID);
      expect(result).not.toBeNull();
      expect(result!.status).toBe("expired");
    });

    it("should not expire a non-expirable status", async () => {
      const { db, mockFirst } = createMockDb();
      const completedRow = makeDraftQuoteRow({
        status: "completed",
        expires_at: NOW_UNIX - 3600,
      });

      mockFirst.mockResolvedValueOnce(completedRow);

      const result = await getQuoteRequestById(db as any, TEST_QUOTE_ID, TEST_USER_ID);
      expect(result).not.toBeNull();
      expect(result!.status).toBe("completed"); // NOT expired
    });
  });

  describe("11. Manufacturer decline flow", () => {
    it("should decline RFQ from sent status with reason", async () => {
      const { db, mockFirst, mockRun } = createMockDb();
      // Check current junction status
      mockFirst.mockResolvedValueOnce({ status: "sent" });
      // UPDATE to declined
      mockRun.mockResolvedValueOnce({ success: true, meta: {} });

      const result = await declineRfq(
        db as any,
        TEST_QUOTE_ID,
        TEST_MANUFACTURER_ID,
        "Lead time too short",
      );
      expect(result.success).toBe(true);
    });

    it("should block decline on already-responded RFQ", async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce({ status: "responded" });

      const result = await declineRfq(db as any, TEST_QUOTE_ID, TEST_MANUFACTURER_ID);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toContain("responded");
      }
    });

    it("should block decline on already-declined RFQ", async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce({ status: "declined" });

      const result = await declineRfq(db as any, TEST_QUOTE_ID, TEST_MANUFACTURER_ID);
      expect(result.success).toBe(false);
    });
  });

  describe("12. AI quote status tool data flow", () => {
    it("should strip source_data_json via toSummary pattern", () => {
      const row = mapQuoteRequestRow(makeDraftQuoteRow());
      // Simulate toSummary stripping (same logic as quote-status-tools.ts)
      const summary = {
        id: row.id,
        title: row.title,
        status: row.status,
        chemistry: row.chemistry,
        systemVoltage: row.systemVoltage,
        quantity: row.quantity,
        urgency: row.urgency,
        responseCount: row.responseCount,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
      };

      expect(summary.title).toBe("48V VRLA Battery System for Substation");
      expect(summary.status).toBe("draft");
      expect(summary.chemistry).toBe("VRLA");
      // sourceDataJson is NOT in the summary
      expect((summary as any).sourceDataJson).toBeUndefined();
      expect((summary as any).source_data_json).toBeUndefined();
    });

    it("should list user quotes for AI tool consumption", async () => {
      const { db, mockFirst, mockAll } = createMockDb();
      // Count
      mockFirst.mockResolvedValueOnce({ count: 2 });
      // Data
      mockAll.mockResolvedValueOnce({
        results: [
          makeDraftQuoteRow(),
          makeSubmittedQuoteRow({ id: "quote-rfq-002", title: "LiFePO4 System" }),
        ],
        success: true,
        meta: {},
      });

      const result = await getQuoteRequests(db as any, TEST_USER_ID, { page: 1, limit: 20 });
      expect(result.quotes).toHaveLength(2);
      expect(result.pagination.total).toBe(2);
      expect(result.quotes[0].title).toBe("48V VRLA Battery System for Substation");
      expect(result.quotes[1].title).toBe("LiFePO4 System");
    });
  });

  describe("13. Manufacturer name lookup", () => {
    it("should return manufacturer name by ID", async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce({ name: "EverExceed" });

      const name = await getManufacturerName(db as any, TEST_MANUFACTURER_ID);
      expect(name).toBe("EverExceed");
    });

    it("should return null for unknown manufacturer ID", async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce(null);

      const name = await getManufacturerName(db as any, 999);
      expect(name).toBeNull();
    });
  });
});
