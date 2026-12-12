import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createQuoteRequest,
  getQuoteRequests,
  getQuoteRequestById,
  updateQuoteRequest,
  getQuoteResponsesByQuoteId,
  mapQuoteRequestRow,
} from "@/lib/quotes/queries";
import type { CreateQuoteRequest, UpdateQuoteRequest } from "@/lib/quotes/schemas";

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

  // bind returns the statement for chaining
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

const TEST_USER_ID = "user-abc-123";
const TEST_QUOTE_ID = "quote-xyz-789";

const MINIMAL_CREATE_DATA: CreateQuoteRequest = {
  title: "48V VRLA Battery System",
  sourceType: "ieee485_calculator",
  quantity: 1,
  urgency: "standard",
};

const FULL_CREATE_DATA: CreateQuoteRequest = {
  title: "48V VRLA Battery System for Telecom",
  sourceType: "ieee485_calculator",
  sourceDataJson: '{"systemVoltage": 48}',
  chemistry: "VRLA",
  systemVoltage: 48,
  minCapacityAh: 200,
  quantity: 10,
  cellsPerString: 24,
  applicationType: "telecom",
  deliveryRegion: "north_america",
  deliveryCountry: "US",
  deliveryCity: "Dallas",
  requiredByDate: "2026-06-01",
  urgency: "urgent",
  requirementsText: "IEEE 485 compliant",
  designConstraintsJson: '{"spatial": {}}',
};

const MOCK_DB_ROW = {
  id: TEST_QUOTE_ID,
  user_id: TEST_USER_ID,
  buyer_name: null,
  buyer_company: null,
  title: "48V VRLA Battery System",
  source_type: "ieee485_calculator",
  source_data_json: null,
  chemistry: null,
  system_voltage: null,
  min_capacity_ah: null,
  quantity: 1,
  cells_per_string: null,
  application_type: null,
  delivery_region: null,
  delivery_country: null,
  delivery_city: null,
  required_by_date: null,
  urgency: "standard",
  requirements_text: null,
  design_constraints_json: null,
  status: "draft",
  sent_at: null,
  expires_at: null,
  response_count: 0,
  accepted_response_id: null,
  accepted_at: null,
  created_at: 1709568000,
  updated_at: 1709568000,
  project_id: null,
  org_id: null,
  site_id: null,
  standard_system_id: null,
  standard_system_version: null,
};

// --- mapQuoteRequestRow tests ---

describe("mapQuoteRequestRow", () => {
  it("should map snake_case DB row to camelCase API shape", () => {
    const result = mapQuoteRequestRow(MOCK_DB_ROW);

    expect(result.id).toBe(TEST_QUOTE_ID);
    expect(result.userId).toBe(TEST_USER_ID);
    expect(result.title).toBe("48V VRLA Battery System");
    expect(result.sourceType).toBe("ieee485_calculator");
    expect(result.sourceDataJson).toBeNull();
    expect(result.chemistry).toBeNull();
    expect(result.systemVoltage).toBeNull();
    expect(result.minCapacityAh).toBeNull();
    expect(result.quantity).toBe(1);
    expect(result.cellsPerString).toBeNull();
    expect(result.applicationType).toBeNull();
    expect(result.deliveryRegion).toBeNull();
    expect(result.urgency).toBe("standard");
    expect(result.status).toBe("draft");
    expect(result.responseCount).toBe(0);
    expect(result.createdAt).toBe(1709568000);
    expect(result.updatedAt).toBe(1709568000);
  });

  it("should map all populated fields correctly", () => {
    const populatedRow = {
      ...MOCK_DB_ROW,
      source_data_json: '{"systemVoltage": 48}',
      chemistry: "VRLA",
      system_voltage: 48,
      min_capacity_ah: 200,
      quantity: 10,
      cells_per_string: 24,
      application_type: "telecom",
      delivery_region: "north_america",
      delivery_country: "US",
      delivery_city: "Dallas",
      required_by_date: "2026-06-01",
      urgency: "urgent",
      requirements_text: "IEEE 485 compliant",
      design_constraints_json: '{"spatial": {}}',
      sent_at: 1709654400,
      expires_at: 1710259200,
      response_count: 3,
    };

    const result = mapQuoteRequestRow(populatedRow);

    expect(result.sourceDataJson).toBe('{"systemVoltage": 48}');
    expect(result.chemistry).toBe("VRLA");
    expect(result.systemVoltage).toBe(48);
    expect(result.minCapacityAh).toBe(200);
    expect(result.quantity).toBe(10);
    expect(result.cellsPerString).toBe(24);
    expect(result.applicationType).toBe("telecom");
    expect(result.deliveryRegion).toBe("north_america");
    expect(result.deliveryCountry).toBe("US");
    expect(result.deliveryCity).toBe("Dallas");
    expect(result.requiredByDate).toBe("2026-06-01");
    expect(result.urgency).toBe("urgent");
    expect(result.requirementsText).toBe("IEEE 485 compliant");
    expect(result.designConstraintsJson).toBe('{"spatial": {}}');
    expect(result.sentAt).toBe(1709654400);
    expect(result.expiresAt).toBe(1710259200);
    expect(result.responseCount).toBe(3);
  });
});

// --- createQuoteRequest tests ---

describe("createQuoteRequest", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("should INSERT and return the created row", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 0, changes: 1, duration: 0, size_after: 0, rows_read: 0, rows_written: 1 } });
    mockFirst.mockResolvedValue(MOCK_DB_ROW);

    const result = await createQuoteRequest(db as any, TEST_USER_ID, MINIMAL_CREATE_DATA);

    expect(result.title).toBe("48V VRLA Battery System");
    expect(result.sourceType).toBe("ieee485_calculator");
    expect(result.status).toBe("draft");
    expect(result.userId).toBe(TEST_USER_ID);
    // Verify prepare was called for INSERT and SELECT
    expect(db.prepare).toHaveBeenCalledTimes(2);
  });

  it("should pass all fields including optional nulls to INSERT", async () => {
    const { db, mockFirst, mockRun, mockBind } = createMockDb();
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 0, changes: 1, duration: 0, size_after: 0, rows_read: 0, rows_written: 1 } });
    mockFirst.mockResolvedValue({ ...MOCK_DB_ROW, ...{
      source_data_json: '{"systemVoltage": 48}',
      chemistry: "VRLA",
      system_voltage: 48,
    }});

    await createQuoteRequest(db as any, TEST_USER_ID, FULL_CREATE_DATA);

    // The first bind call is for the INSERT statement
    const insertBindArgs = mockBind.mock.calls[0];
    // Position 0: id (UUID), 1: userId, 2: title, 3: sourceType, 4: sourceDataJson
    expect(insertBindArgs[1]).toBe(TEST_USER_ID);
    expect(insertBindArgs[2]).toBe("48V VRLA Battery System for Telecom");
    expect(insertBindArgs[3]).toBe("ieee485_calculator");
    expect(insertBindArgs[4]).toBe('{"systemVoltage": 48}');
    expect(insertBindArgs[5]).toBe("VRLA");
    expect(insertBindArgs[6]).toBe(48);
  });

  it("should throw if SELECT after INSERT returns null", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 0, changes: 1, duration: 0, size_after: 0, rows_read: 0, rows_written: 1 } });
    mockFirst.mockResolvedValue(null);

    await expect(
      createQuoteRequest(db as any, TEST_USER_ID, MINIMAL_CREATE_DATA),
    ).rejects.toThrow("Failed to retrieve created quote request");
  });
});

// --- getQuoteRequests tests ---

describe("getQuoteRequests", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("should return paginated results with owner scoping", async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    mockFirst.mockResolvedValue({ count: 2 });
    mockAll.mockResolvedValue({
      results: [MOCK_DB_ROW, { ...MOCK_DB_ROW, id: "quote-2" }],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 2, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getQuoteRequests(db as any, TEST_USER_ID, {
      page: 1,
      limit: 20,
    });

    expect(result.quotes).toHaveLength(2);
    expect(result.pagination.total).toBe(2);
    expect(result.pagination.page).toBe(1);
    expect(result.pagination.limit).toBe(20);
    expect(result.pagination.totalPages).toBe(1);
  });

  it("should filter by status when provided", async () => {
    const { db, mockFirst, mockAll, mockBind } = createMockDb();
    mockFirst.mockResolvedValue({ count: 1 });
    mockAll.mockResolvedValue({
      results: [MOCK_DB_ROW],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    await getQuoteRequests(db as any, TEST_USER_ID, {
      status: "draft",
      page: 1,
      limit: 20,
    });

    // Count query bind: userId, status
    const countBindArgs = mockBind.mock.calls[0];
    expect(countBindArgs[0]).toBe(TEST_USER_ID);
    expect(countBindArgs[1]).toBe("draft");
  });

  it("should return empty results correctly", async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    mockFirst.mockResolvedValue({ count: 0 });
    mockAll.mockResolvedValue({
      results: [],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getQuoteRequests(db as any, TEST_USER_ID, {
      page: 1,
      limit: 20,
    });

    expect(result.quotes).toHaveLength(0);
    expect(result.pagination.total).toBe(0);
    expect(result.pagination.totalPages).toBe(0);
  });

  it("should calculate pagination correctly for multiple pages", async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    mockFirst.mockResolvedValue({ count: 45 });
    mockAll.mockResolvedValue({
      results: Array(20).fill(MOCK_DB_ROW),
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 20, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getQuoteRequests(db as any, TEST_USER_ID, {
      page: 2,
      limit: 20,
    });

    expect(result.pagination.total).toBe(45);
    expect(result.pagination.totalPages).toBe(3);
    expect(result.pagination.page).toBe(2);
  });
});

// --- getQuoteRequestById tests ---

describe("getQuoteRequestById", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("should return mapped quote when found", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue(MOCK_DB_ROW);

    const result = await getQuoteRequestById(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
    );

    expect(result).not.toBeNull();
    expect(result!.id).toBe(TEST_QUOTE_ID);
    expect(result!.userId).toBe(TEST_USER_ID);
  });

  it("should return null when not found", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue(null);

    const result = await getQuoteRequestById(
      db as any,
      "nonexistent",
      TEST_USER_ID,
    );

    expect(result).toBeNull();
  });

  it("should return null when owned by different user", async () => {
    const { db, mockFirst } = createMockDb();
    // The SQL WHERE clause includes user_id, so D1 returns null for wrong user
    mockFirst.mockResolvedValue(null);

    const result = await getQuoteRequestById(
      db as any,
      TEST_QUOTE_ID,
      "different-user",
    );

    expect(result).toBeNull();
  });

  it("should trigger lazy expiry when expires_at has passed", async () => {
    const pastExpiry = Math.floor(Date.now() / 1000) - 3600; // 1 hour ago
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValue({
      ...MOCK_DB_ROW,
      status: "submitted",
      expires_at: pastExpiry,
    });
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 0, changes: 1, duration: 0, size_after: 0, rows_read: 0, rows_written: 1 } });

    const result = await getQuoteRequestById(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
    );

    expect(result).not.toBeNull();
    expect(result!.status).toBe("expired");
    // Should have called prepare 2 times: SELECT + UPDATE
    expect(db.prepare).toHaveBeenCalledTimes(2);
  });

  it("should NOT trigger lazy expiry for already expired quotes", async () => {
    const pastExpiry = Math.floor(Date.now() / 1000) - 3600;
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({
      ...MOCK_DB_ROW,
      status: "expired",
      expires_at: pastExpiry,
    });

    const result = await getQuoteRequestById(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
    );

    expect(result!.status).toBe("expired");
    // Only SELECT, no UPDATE
    expect(db.prepare).toHaveBeenCalledTimes(1);
  });

  it("should NOT trigger lazy expiry for cancelled quotes", async () => {
    const pastExpiry = Math.floor(Date.now() / 1000) - 3600;
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({
      ...MOCK_DB_ROW,
      status: "cancelled",
      expires_at: pastExpiry,
    });

    const result = await getQuoteRequestById(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
    );

    expect(result!.status).toBe("cancelled");
    expect(db.prepare).toHaveBeenCalledTimes(1);
  });

  it("should NOT trigger lazy expiry for completed quotes", async () => {
    const pastExpiry = Math.floor(Date.now() / 1000) - 3600;
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({
      ...MOCK_DB_ROW,
      status: "completed",
      expires_at: pastExpiry,
    });

    const result = await getQuoteRequestById(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
    );

    expect(result!.status).toBe("completed");
    expect(db.prepare).toHaveBeenCalledTimes(1);
  });

  it("should NOT trigger lazy expiry when expires_at is null", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({
      ...MOCK_DB_ROW,
      status: "submitted",
      expires_at: null,
    });

    const result = await getQuoteRequestById(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
    );

    expect(result!.status).toBe("submitted");
    expect(db.prepare).toHaveBeenCalledTimes(1);
  });

  it("should NOT trigger lazy expiry when expires_at is in the future", async () => {
    const futureExpiry = Math.floor(Date.now() / 1000) + 86400; // 1 day from now
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({
      ...MOCK_DB_ROW,
      status: "submitted",
      expires_at: futureExpiry,
    });

    const result = await getQuoteRequestById(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
    );

    expect(result!.status).toBe("submitted");
    expect(db.prepare).toHaveBeenCalledTimes(1);
  });
});

// --- updateQuoteRequest tests ---

describe("updateQuoteRequest", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("should update draft quote and return updated row", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    // First call: check status
    mockFirst.mockResolvedValueOnce({ status: "draft" });
    // Second call: run UPDATE (via mockRun, not mockFirst)
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 0, changes: 1, duration: 0, size_after: 0, rows_read: 0, rows_written: 1 } });
    // Third call: SELECT updated row
    mockFirst.mockResolvedValueOnce({
      ...MOCK_DB_ROW,
      title: "Updated Title",
      quantity: 5,
    });

    const updateData: UpdateQuoteRequest = {
      title: "Updated Title",
      quantity: 5,
    };

    const result = await updateQuoteRequest(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
      updateData,
    );

    expect(result.error).toBeNull();
    expect(result.quote).not.toBeNull();
    expect(result.quote!.title).toBe("Updated Title");
    expect(result.quote!.quantity).toBe(5);
  });

  it("should return not_found when quote does not exist", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue(null);

    const result = await updateQuoteRequest(
      db as any,
      "nonexistent",
      TEST_USER_ID,
      { title: "Test" },
    );

    expect(result.error).toBe("not_found");
    expect(result.quote).toBeNull();
  });

  it("should return not_draft when status is submitted", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({ status: "submitted" });

    const result = await updateQuoteRequest(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
      { title: "Test" },
    );

    expect(result.error).toBe("not_draft");
    expect(result.quote).toBeNull();
  });

  it("should return not_draft when status is sent", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({ status: "sent" });

    const result = await updateQuoteRequest(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
      { title: "Test" },
    );

    expect(result.error).toBe("not_draft");
  });

  it("should return not_draft when status is expired", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({ status: "expired" });

    const result = await updateQuoteRequest(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
      { title: "Test" },
    );

    expect(result.error).toBe("not_draft");
  });

  it("should handle empty update (no fields provided)", async () => {
    const { db, mockFirst } = createMockDb();
    // First call: check status
    mockFirst.mockResolvedValueOnce({ status: "draft" });
    // Second call: SELECT current row (no UPDATE issued)
    mockFirst.mockResolvedValueOnce(MOCK_DB_ROW);

    const result = await updateQuoteRequest(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
      {},
    );

    expect(result.error).toBeNull();
    expect(result.quote).not.toBeNull();
    // No UPDATE should have been called — only 2 SELECTs
    expect(db.prepare).toHaveBeenCalledTimes(2);
  });

  it("should handle single-field update", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: "draft" });
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 0, changes: 1, duration: 0, size_after: 0, rows_read: 0, rows_written: 1 } });
    mockFirst.mockResolvedValueOnce({ ...MOCK_DB_ROW, chemistry: "VRLA" });

    const result = await updateQuoteRequest(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
      { chemistry: "VRLA" },
    );

    expect(result.error).toBeNull();
    expect(result.quote!.chemistry).toBe("VRLA");
  });
});

// --- getQuoteResponsesByQuoteId tests ---

describe("getQuoteResponsesByQuoteId", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("should return empty array when no responses exist", async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValue({
      results: [],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getQuoteResponsesByQuoteId(db as any, TEST_QUOTE_ID);

    expect(result).toEqual([]);
  });

  it("should map response rows correctly", async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValue({
      results: [
        {
          id: "resp-1",
          quote_request_id: TEST_QUOTE_ID,
          manufacturer_id: 1,
          manufacturer_name: "EverExceed",
          offered_model_name: "EX12-200",
          offered_chemistry: "VRLA",
          offered_capacity_ah: 200,
          offered_voltage: 12,
          unit_price_amount: 450,
          unit_price_currency: "USD",
          total_price_amount: 4500,
          quantity_offered: 10,
          lead_time_days: 30,
          shipping_cost_amount: 500,
          shipping_cost_currency: "USD",
          shipping_method: "FOB",
          warranty_years: 5,
          warranty_terms: "Full replacement",
          payment_terms: "Net 30",
          valid_until: 1712188800,
          conditions_text: "Subject to stock",
          meets_spec: 1,
          compliance_notes: "IEEE 485 compliant",
          battery_snapshot_json: '{"modelName":"EX12-200"}',
          status: "submitted",
          submitted_at: 1709654400,
          created_at: 1709654400,
        },
      ],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getQuoteResponsesByQuoteId(db as any, TEST_QUOTE_ID);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("resp-1");
    expect(result[0].manufacturerName).toBe("EverExceed");
    expect(result[0].offeredModelName).toBe("EX12-200");
    expect(result[0].unitPriceAmount).toBe(450);
    expect(result[0].meetsSpec).toBe(true);
    expect(result[0].batterySnapshotJson).toBe('{"modelName":"EX12-200"}');
  });

  it("should map meets_spec=0 to false and null to null", async () => {
    const { db, mockAll } = createMockDb();
    const baseResponse = {
      id: "resp-1",
      quote_request_id: TEST_QUOTE_ID,
      manufacturer_id: 1,
      manufacturer_name: "Test",
      offered_model_name: "T-100",
      offered_chemistry: "VRLA",
      offered_capacity_ah: 100,
      offered_voltage: 12,
      unit_price_amount: 100,
      unit_price_currency: "USD",
      total_price_amount: null,
      quantity_offered: 1,
      lead_time_days: 14,
      shipping_cost_amount: null,
      shipping_cost_currency: null,
      shipping_method: null,
      incoterm: null,
      origin_country: null,
      warranty_years: null,
      warranty_terms: null,
      payment_terms: null,
      valid_until: null,
      conditions_text: null,
      compliance_notes: null,
      battery_snapshot_json: "{}",
      status: "submitted",
      submitted_at: 1709654400,
      created_at: 1709654400,
    };

    mockAll.mockResolvedValue({
      results: [
        { ...baseResponse, meets_spec: 0 },
        { ...baseResponse, id: "resp-2", meets_spec: null },
      ],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 2, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getQuoteResponsesByQuoteId(db as any, TEST_QUOTE_ID);

    expect(result[0].meetsSpec).toBe(false);
    expect(result[1].meetsSpec).toBeNull();
  });

  it("should serve a stated incoterm and origin country", async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValue({
      results: [
        {
          id: "resp-1",
          quote_request_id: TEST_QUOTE_ID,
          manufacturer_id: 1,
          manufacturer_name: "Test",
          offered_model_name: "T-100",
          offered_chemistry: "VRLA",
          offered_capacity_ah: 100,
          offered_voltage: 12,
          unit_price_amount: 100,
          unit_price_currency: "USD",
          total_price_amount: null,
          quantity_offered: 1,
          lead_time_days: 14,
          shipping_cost_amount: null,
          shipping_cost_currency: null,
          shipping_method: null,
          incoterm: "CIF",
          origin_country: "CN",
          warranty_years: null,
          warranty_terms: null,
          payment_terms: null,
          valid_until: null,
          conditions_text: null,
          meets_spec: null,
          compliance_notes: null,
          battery_snapshot_json: "{}",
          status: "submitted",
          submitted_at: 1709654400,
          created_at: 1709654400,
        },
      ],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getQuoteResponsesByQuoteId(db as any, TEST_QUOTE_ID);

    expect(result[0].incoterm).toBe("CIF");
    expect(result[0].originCountry).toBe("CN");
  });

  it("should serve null for a reply stored before migration 0108", async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValue({
      results: [
        {
          id: "resp-legacy",
          quote_request_id: TEST_QUOTE_ID,
          manufacturer_id: 1,
          manufacturer_name: "Test",
          offered_model_name: "T-100",
          offered_chemistry: "VRLA",
          offered_capacity_ah: 100,
          offered_voltage: 12,
          unit_price_amount: 100,
          unit_price_currency: "USD",
          total_price_amount: null,
          quantity_offered: 1,
          lead_time_days: 14,
          shipping_cost_amount: null,
          shipping_cost_currency: null,
          shipping_method: null,
          incoterm: null,
          origin_country: null,
          warranty_years: null,
          warranty_terms: null,
          payment_terms: null,
          valid_until: null,
          conditions_text: null,
          meets_spec: null,
          compliance_notes: null,
          battery_snapshot_json: "{}",
          status: "submitted",
          submitted_at: 1709654400,
          created_at: 1709654400,
        },
      ],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getQuoteResponsesByQuoteId(db as any, TEST_QUOTE_ID);

    expect(result[0].incoterm).toBeNull();
    expect(result[0].originCountry).toBeNull();
  });
});
