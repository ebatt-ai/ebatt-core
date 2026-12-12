import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getManufacturerRfqs,
  getManufacturerRfqById,
  markRfqViewed,
  getManufacturerRfqCounts,
} from "@/lib/quotes/manufacturer-queries";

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

const TEST_MANUFACTURER_ID = 42;
const OTHER_MANUFACTURER_ID = 99;
const NOW_EPOCH = Math.floor(Date.now() / 1000);

function makeRfqDbRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "rfq-abc-123",
    title: "VRLA Battery Pack for Substation",
    source_type: "ieee485_calculator",
    chemistry: "VRLA",
    system_voltage: 125,
    min_capacity_ah: 200,
    quantity: 2,
    cells_per_string: 60,
    application_type: "substation",
    delivery_region: "north_america",
    delivery_country: "US",
    delivery_city: "Houston",
    required_by_date: "2026-06-01",
    urgency: "standard",
    requirements_text: "IEEE 485 compliant battery pack",
    design_constraints_json: null,
    status: "sent",
    expires_at: NOW_EPOCH + 86400 * 30,
    created_at: NOW_EPOCH - 3600,
    buyer_name: "Ada Lovelace",
    buyer_company: "Analytical Engines Ltd",
    junction_status: "sent",
    junction_sent_at: NOW_EPOCH - 3600,
    junction_viewed_at: null,
    ...overrides,
  };
}

// --- Query tests ---

describe("manufacturer-queries", () => {
  describe("getManufacturerRfqs", () => {
    it("should return paginated RFQs for specified manufacturer", async () => {
      const { db, mockFirst, mockAll } = createMockDb();
      const rfqRow = makeRfqDbRow();

      mockFirst.mockResolvedValueOnce({ count: 1 });
      mockAll.mockResolvedValueOnce({
        results: [rfqRow],
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
      });

      const result = await getManufacturerRfqs(db as any, TEST_MANUFACTURER_ID);

      expect(result.rfqs).toHaveLength(1);
      expect(result.rfqs[0].id).toBe("rfq-abc-123");
      expect(result.rfqs[0].chemistry).toBe("VRLA");
      expect(result.rfqs[0].systemVoltage).toBe(125);
      expect(result.rfqs[0].buyerName).toBe("Ada Lovelace");
      expect(result.rfqs[0].buyerCompany).toBe("Analytical Engines Ltd");
      expect(result.rfqs[0].junctionStatus).toBe("sent");
      expect(result.pagination.page).toBe(1);
      expect(result.pagination.total).toBe(1);
    });

    it("should filter by junction status when provided", async () => {
      const { db, mockFirst, mockAll, mockBind } = createMockDb();

      mockFirst.mockResolvedValueOnce({ count: 0 });
      mockAll.mockResolvedValueOnce({
        results: [],
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
      });

      await getManufacturerRfqs(db as any, TEST_MANUFACTURER_ID, {
        status: "viewed",
      });

      // The bind call for count query should include manufacturer_id and status
      expect(mockBind).toHaveBeenCalledWith(TEST_MANUFACTURER_ID, "viewed");
    });

    it("should cap limit at 50", async () => {
      const { db, mockFirst, mockAll, mockBind } = createMockDb();

      mockFirst.mockResolvedValueOnce({ count: 0 });
      mockAll.mockResolvedValueOnce({
        results: [],
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
      });

      await getManufacturerRfqs(db as any, TEST_MANUFACTURER_ID, {
        limit: 100,
      });

      // Data query bind: manufacturer_id, limit (capped at 50), offset
      const lastBindCall = mockBind.mock.calls[mockBind.mock.calls.length - 1];
      expect(lastBindCall).toContain(50);
    });

    it("should never include source_data_json in SELECT columns", async () => {
      const { db, mockFirst, mockAll } = createMockDb();

      mockFirst.mockResolvedValueOnce({ count: 0 });
      mockAll.mockResolvedValueOnce({
        results: [],
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
      });

      await getManufacturerRfqs(db as any, TEST_MANUFACTURER_ID);

      // Check the data query (second prepare call) does not contain source_data_json
      const dataQueryCall = db.prepare.mock.calls[1][0] as string;
      expect(dataQueryCall).not.toContain("source_data_json");
      expect(dataQueryCall).not.toContain("SELECT *");
    });

    it("should select and map the buyer snapshot, null on a legacy row (EBATT-866)", async () => {
      const { db, mockFirst, mockAll } = createMockDb();
      const legacyRow = makeRfqDbRow({
        id: "rfq-legacy",
        buyer_name: null,
        buyer_company: null,
      });

      mockFirst.mockResolvedValueOnce({ count: 2 });
      mockAll.mockResolvedValueOnce({
        results: [makeRfqDbRow(), legacyRow],
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 2, rows_written: 0, last_row_id: 0, changes: 0 },
      });

      const result = await getManufacturerRfqs(db as any, TEST_MANUFACTURER_ID);

      expect(result.rfqs[0].buyerName).toBe("Ada Lovelace");
      expect(result.rfqs[0].buyerCompany).toBe("Analytical Engines Ltd");
      expect(result.rfqs[1].buyerName).toBeNull();
      expect(result.rfqs[1].buyerCompany).toBeNull();

      const dataQueryCall = db.prepare.mock.calls[1][0] as string;
      expect(dataQueryCall).toContain("qr.buyer_name");
      expect(dataQueryCall).toContain("qr.buyer_company");
    });
  });

  describe("getManufacturerRfqById", () => {
    it("should return RFQ when manufacturer was sent it", async () => {
      const { db, mockFirst } = createMockDb();
      const rfqRow = makeRfqDbRow();

      mockFirst.mockResolvedValueOnce(rfqRow);

      const result = await getManufacturerRfqById(
        db as any,
        "rfq-abc-123",
        TEST_MANUFACTURER_ID,
      );

      expect(result).not.toBeNull();
      expect(result!.id).toBe("rfq-abc-123");
      expect(result!.title).toBe("VRLA Battery Pack for Substation");
      expect(result!.buyerName).toBe("Ada Lovelace");
      expect(result!.buyerCompany).toBe("Analytical Engines Ltd");
    });

    it("should map a legacy row with no buyer snapshot to null/null (EBATT-866)", async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce(
        makeRfqDbRow({ buyer_name: null, buyer_company: null }),
      );

      const result = await getManufacturerRfqById(
        db as any,
        "rfq-abc-123",
        TEST_MANUFACTURER_ID,
      );

      expect(result!.buyerName).toBeNull();
      expect(result!.buyerCompany).toBeNull();
    });

    it("should return null when manufacturer was not sent the RFQ", async () => {
      const { db, mockFirst } = createMockDb();

      mockFirst.mockResolvedValueOnce(null);

      const result = await getManufacturerRfqById(
        db as any,
        "rfq-abc-123",
        OTHER_MANUFACTURER_ID,
      );

      expect(result).toBeNull();
    });

    it("should never include source_data_json in SELECT columns", async () => {
      const { db, mockFirst } = createMockDb();

      mockFirst.mockResolvedValueOnce(null);

      await getManufacturerRfqById(db as any, "rfq-abc-123", TEST_MANUFACTURER_ID);

      const queryCall = db.prepare.mock.calls[0][0] as string;
      expect(queryCall).not.toContain("source_data_json");
      expect(queryCall).not.toContain("SELECT *");
    });
  });

  describe("markRfqViewed", () => {
    it("should transition sent → viewed", async () => {
      const { db, mockRun } = createMockDb();

      mockRun.mockResolvedValueOnce({
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 1, rows_written: 1, last_row_id: 0, changes: 1 },
      });

      const changed = await markRfqViewed(
        db as any,
        "rfq-abc-123",
        TEST_MANUFACTURER_ID,
      );

      expect(changed).toBe(true);
    });

    it("should be idempotent for non-sent statuses", async () => {
      const { db, mockRun } = createMockDb();

      // No rows updated because status is already 'viewed'
      mockRun.mockResolvedValueOnce({
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
      });

      const changed = await markRfqViewed(
        db as any,
        "rfq-abc-123",
        TEST_MANUFACTURER_ID,
      );

      expect(changed).toBe(false);
    });

    it("should only update when status is sent", async () => {
      const { db, mockRun } = createMockDb();

      mockRun.mockResolvedValueOnce({
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
      });

      await markRfqViewed(db as any, "rfq-abc-123", TEST_MANUFACTURER_ID);

      const queryCall = db.prepare.mock.calls[0][0] as string;
      expect(queryCall).toContain("AND status = 'sent'");
    });
  });

  describe("getManufacturerRfqCounts", () => {
    it("should return counts grouped by status", async () => {
      const { db, mockAll } = createMockDb();

      mockAll.mockResolvedValueOnce({
        results: [
          { status: "sent", count: 3 },
          { status: "viewed", count: 2 },
          { status: "responded", count: 1 },
        ],
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 3, rows_written: 0, last_row_id: 0, changes: 0 },
      });

      const counts = await getManufacturerRfqCounts(
        db as any,
        TEST_MANUFACTURER_ID,
      );

      expect(counts.sent).toBe(3);
      expect(counts.viewed).toBe(2);
      expect(counts.responded).toBe(1);
      expect(counts.declined).toBe(0);
      expect(counts.expired).toBe(0);
      expect(counts.total).toBe(6);
    });

    it("should return all zeros when no RFQs exist", async () => {
      const { db, mockAll } = createMockDb();

      mockAll.mockResolvedValueOnce({
        results: [],
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
      });

      const counts = await getManufacturerRfqCounts(
        db as any,
        TEST_MANUFACTURER_ID,
      );

      expect(counts.sent).toBe(0);
      expect(counts.viewed).toBe(0);
      expect(counts.total).toBe(0);
    });
  });
});

// --- Data protection test ---

describe("manufacturer API data protection", () => {
  it("should never expose source_data_json or sourceDataJson in mapped rows", async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    const rfqRow = makeRfqDbRow();

    // Test getManufacturerRfqById
    mockFirst.mockResolvedValueOnce(rfqRow);
    const detail = await getManufacturerRfqById(
      db as any,
      "rfq-abc-123",
      TEST_MANUFACTURER_ID,
    );

    const detailJson = JSON.stringify(detail);
    expect(detailJson).not.toContain("source_data_json");
    expect(detailJson).not.toContain("sourceDataJson");

    // Test getManufacturerRfqs
    mockFirst.mockResolvedValueOnce({ count: 1 });
    mockAll.mockResolvedValueOnce({
      results: [rfqRow],
      success: true,
      meta: { duration: 1, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const list = await getManufacturerRfqs(db as any, TEST_MANUFACTURER_ID);
    const listJson = JSON.stringify(list);
    expect(listJson).not.toContain("source_data_json");
    expect(listJson).not.toContain("sourceDataJson");
  });
});
