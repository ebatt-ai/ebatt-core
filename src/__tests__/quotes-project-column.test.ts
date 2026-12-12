/**
 * EBATT-334 Sprint 4 — unit coverage for the Quotes list Project join + filter.
 *
 * Exercises the reworked `getQuoteRequests` (LEFT JOIN project_contexts + optional
 * projectId filter, R1 column-qualification) against a mocked D1, with effect-based
 * assertions on the prepared SQL + bound params + returned `projectName`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getQuoteRequests } from "@/lib/quotes/queries";

// --- D1 mock harness (mirrors quote-queries.test.ts) ---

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

const TEST_USER_ID = "user-abc-123";
const TEST_PROJECT_ID = "11111111-2222-4333-8444-555555555555";

// A raw D1 data row as returned by `SELECT qr.*, pc.project_code AS project_name`.
const MOCK_DATA_ROW = {
  id: "quote-xyz-789",
  user_id: TEST_USER_ID,
  title: "48V VRLA Battery System",
  source_type: "ieee485_calculator",
  source_data_json: null,
  chemistry: "VRLA",
  system_voltage: 48,
  min_capacity_ah: 200,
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
  status: "submitted",
  sent_at: null,
  expires_at: null,
  response_count: 0,
  accepted_response_id: null,
  accepted_at: null,
  created_at: 1709568000,
  updated_at: 1709568000,
  project_id: TEST_PROJECT_ID,
  project_name: "PRJ-ABC123",
};

describe("getQuoteRequests — project join + filter (EBATT-334 Sprint 4)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns projectName populated from project_code for a project-linked row", async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    mockFirst.mockResolvedValue({ count: 1 });
    mockAll.mockResolvedValue({
      results: [MOCK_DATA_ROW],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getQuoteRequests(db as any, TEST_USER_ID, {
      page: 1,
      limit: 20,
    });

    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0].projectName).toBe("PRJ-ABC123");
    expect(result.quotes[0].projectId).toBe(TEST_PROJECT_ID);
    // The data query must LEFT JOIN project_contexts for the display name.
    const dataSql = db.prepare.mock.calls[1][0] as string;
    expect(dataSql).toContain("LEFT JOIN project_contexts");
    expect(dataSql).toContain("pc.project_code AS project_name");
  });

  it("returns projectName null for an orphan row (project_name null)", async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    mockFirst.mockResolvedValue({ count: 1 });
    mockAll.mockResolvedValue({
      results: [{ ...MOCK_DATA_ROW, project_id: null, project_name: null }],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getQuoteRequests(db as any, TEST_USER_ID, {
      page: 1,
      limit: 20,
    });

    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0].projectName).toBeNull();
    expect(result.quotes[0].projectId).toBeNull();
  });

  it("adds qr.project_id = ? to the bound params when a projectId filter is supplied", async () => {
    const { db, mockFirst, mockAll, mockBind } = createMockDb();
    mockFirst.mockResolvedValue({ count: 1 });
    mockAll.mockResolvedValue({
      results: [MOCK_DATA_ROW],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    await getQuoteRequests(db as any, TEST_USER_ID, {
      projectId: TEST_PROJECT_ID,
      page: 1,
      limit: 20,
    });

    // Count query bind (call 0): [userId, projectId] — the projectId narrows it.
    const countBindArgs = mockBind.mock.calls[0];
    expect(countBindArgs[0]).toBe(TEST_USER_ID);
    expect(countBindArgs[1]).toBe(TEST_PROJECT_ID);
    // Both prepared statements must qualify the filter column as qr.project_id (R1).
    const countSql = db.prepare.mock.calls[0][0] as string;
    const dataSql = db.prepare.mock.calls[1][0] as string;
    expect(countSql).toContain("qr.project_id = ?");
    expect(dataSql).toContain("qr.project_id = ?");
  });

  it("keeps the count query single-table (no join) and unaffected by projectName", async () => {
    const { db, mockFirst, mockAll, mockBind } = createMockDb();
    mockFirst.mockResolvedValue({ count: 3 });
    mockAll.mockResolvedValue({
      results: [MOCK_DATA_ROW],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    await getQuoteRequests(db as any, TEST_USER_ID, {
      status: "submitted",
      page: 1,
      limit: 20,
    });

    // Count query bind (call 0): base filter params only — [userId, status].
    const countBindArgs = mockBind.mock.calls[0];
    expect(countBindArgs).toEqual([TEST_USER_ID, "submitted"]);
    // Count SQL aliases quote_requests qr (for the qualified whereClause) but
    // performs NO join and selects NO project_name.
    const countSql = db.prepare.mock.calls[0][0] as string;
    expect(countSql).toContain("FROM quote_requests qr");
    expect(countSql).not.toContain("LEFT JOIN");
    expect(countSql).not.toContain("project_name");
    // The qualified whereClause must reference qr.user_id (R1: avoids ambiguity).
    expect(countSql).toContain("qr.user_id = ?");
  });

  it("maps every row through mapQuoteRequestRow alongside projectName", async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    mockFirst.mockResolvedValue({ count: 2 });
    mockAll.mockResolvedValue({
      results: [
        MOCK_DATA_ROW,
        { ...MOCK_DATA_ROW, id: "quote-2", project_name: null, project_id: null },
      ],
      success: true,
      meta: { duration: 0, size_after: 0, rows_read: 2, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getQuoteRequests(db as any, TEST_USER_ID, {
      page: 1,
      limit: 20,
    });

    expect(result.quotes).toHaveLength(2);
    // camelCase mapping round-trips (mapQuoteRequestRow) with projectName attached.
    expect(result.quotes[0].id).toBe("quote-xyz-789");
    expect(result.quotes[0].status).toBe("submitted");
    expect(result.quotes[0].systemVoltage).toBe(48);
    expect(result.quotes[0].projectName).toBe("PRJ-ABC123");
    expect(result.quotes[1].id).toBe("quote-2");
    expect(result.quotes[1].projectName).toBeNull();
  });
});
