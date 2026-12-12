/**
 * EBATT-213 Sprint 3 — regression guard for updateQuoteRequest fieldMap bug.
 *
 * Before the fix, updateQuoteRequest silently dropped `projectId` because the
 * internal fieldMap at src/lib/quotes/queries.ts lacked the projectId → project_id
 * mapping. These two cases fail against the pre-fix fieldMap and pass after a
 * single-line addition.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { updateQuoteRequest } from "@/lib/quotes/queries";
import type { UpdateQuoteRequest } from "@/lib/quotes/schemas";

// --- D1 mock helpers (pattern matches src/__tests__/quote-queries.test.ts) ---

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
const TEST_QUOTE_ID = "quote-xyz-789";
const TEST_PROJECT_ID = "11111111-1111-4111-8111-111111111111";

const MOCK_DB_ROW = {
  id: TEST_QUOTE_ID,
  user_id: TEST_USER_ID,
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
  created_at: 1709654400,
  updated_at: 1709654400,
  project_id: null,
};

describe("updateQuoteRequest — project_id PATCH fieldMap (EBATT-213 Sprint 3)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("persists projectId to project_id column when PATCH body carries projectId", async () => {
    const { db, mockFirst, mockRun, mockBind } = createMockDb();
    // First call: status check
    mockFirst.mockResolvedValueOnce({ status: "draft" });
    mockRun.mockResolvedValue({
      success: true,
      meta: {
        last_row_id: 0,
        changes: 1,
        duration: 0,
        size_after: 0,
        rows_read: 0,
        rows_written: 1,
      },
    });
    // Second call: SELECT updated row
    mockFirst.mockResolvedValueOnce({
      ...MOCK_DB_ROW,
      project_id: TEST_PROJECT_ID,
    });

    const data: UpdateQuoteRequest = { projectId: TEST_PROJECT_ID };
    const result = await updateQuoteRequest(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
      data,
    );

    expect(result.error).toBeNull();

    // UPDATE prepare should be the 2nd prepare call (status check is 1st)
    const prepareCalls = (db.prepare as any).mock.calls;
    const updateSql = prepareCalls[1][0] as string;
    expect(updateSql).toMatch(/UPDATE\s+quote_requests\s+SET/i);
    expect(updateSql).toMatch(/project_id\s*=\s*\?/);

    // The bind args for the UPDATE must include the project_id value.
    // mockBind.mock.calls[0] = status SELECT bind; [1] = UPDATE bind
    const updateBindArgs = mockBind.mock.calls[1];
    expect(updateBindArgs).toContain(TEST_PROJECT_ID);
  });

  it("clears project_id to NULL when PATCH body carries projectId: null", async () => {
    const { db, mockFirst, mockRun, mockBind } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: "draft" });
    mockRun.mockResolvedValue({
      success: true,
      meta: {
        last_row_id: 0,
        changes: 1,
        duration: 0,
        size_after: 0,
        rows_read: 0,
        rows_written: 1,
      },
    });
    mockFirst.mockResolvedValueOnce({
      ...MOCK_DB_ROW,
      project_id: null,
    });

    const data: UpdateQuoteRequest = { projectId: null };
    const result = await updateQuoteRequest(
      db as any,
      TEST_QUOTE_ID,
      TEST_USER_ID,
      data,
    );

    expect(result.error).toBeNull();

    // UPDATE SQL must assign project_id = ?
    const prepareCalls = (db.prepare as any).mock.calls;
    const updateSql = prepareCalls[1][0] as string;
    expect(updateSql).toMatch(/project_id\s*=\s*\?/);

    // Bound value must be null (not undefined, not the string "null")
    const updateBindArgs = mockBind.mock.calls[1];
    expect(updateBindArgs).toContain(null);
    expect(updateBindArgs).not.toContain(TEST_PROJECT_ID);
  });
});
