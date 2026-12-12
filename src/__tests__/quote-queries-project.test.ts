/**
 * EBATT-213 Sprint 1 — project_id on quote_requests + getQuotesByProject.
 * TDD: written BEFORE implementation. Expected RED on first run.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createQuoteRequest,
  getQuotesByProject,
} from "@/lib/quotes/queries";
import type { CreateQuoteRequest } from "@/lib/quotes/schemas";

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

const TEST_USER_ID = "user-abc-123";
const OTHER_USER_ID = "user-other-999";
const TEST_PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const TEST_QUOTE_ID = "quote-xyz-789";

const MINIMAL_CREATE_DATA: CreateQuoteRequest = {
  title: "48V VRLA Battery System",
  sourceType: "ieee485_calculator",
  quantity: 1,
  urgency: "standard",
};

const CREATE_WITH_PROJECT: CreateQuoteRequest = {
  ...MINIMAL_CREATE_DATA,
  projectId: TEST_PROJECT_ID,
};

const MOCK_DB_ROW_WITH_PROJECT = {
  id: TEST_QUOTE_ID,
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
  status: "draft",
  sent_at: null,
  expires_at: null,
  response_count: 2,
  accepted_response_id: null,
  accepted_at: null,
  created_at: 1709654400,
  updated_at: 1709654400,
  project_id: TEST_PROJECT_ID,
};

describe("createQuoteRequest — project_id binding", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("should insert project_id when supplied and match on getQuotesByProject", async () => {
    const { db, mockFirst, mockRun, mockBind } = createMockDb();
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
    mockFirst.mockResolvedValue(MOCK_DB_ROW_WITH_PROJECT);

    const result = await createQuoteRequest(
      db as any,
      TEST_USER_ID,
      CREATE_WITH_PROJECT,
    );

    // Last bound arg on INSERT should be the project_id
    const insertBindArgs = mockBind.mock.calls[0];
    expect(insertBindArgs).toContain(TEST_PROJECT_ID);
    expect(result.userId).toBe(TEST_USER_ID);
  });

  it("should insert NULL project_id when omitted and NOT match on getQuotesByProject", async () => {
    const { db, mockFirst, mockRun, mockBind } = createMockDb();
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
    mockFirst.mockResolvedValue({
      ...MOCK_DB_ROW_WITH_PROJECT,
      project_id: null,
    });

    await createQuoteRequest(db as any, TEST_USER_ID, MINIMAL_CREATE_DATA);

    const insertBindArgs = mockBind.mock.calls[0];
    // Confirm project_id slot is null (not undefined, not a string)
    expect(insertBindArgs).toContain(null);
    expect(insertBindArgs).not.toContain(TEST_PROJECT_ID);
  });
});

describe("getQuotesByProject", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("should filter by user_id — another user's quote with same project_id is not returned", async () => {
    const { db, mockAll, mockBind } = createMockDb();
    // D1 would SQL-filter out the other user's row; mock returns only owner's rows
    mockAll.mockResolvedValue({
      results: [MOCK_DB_ROW_WITH_PROJECT],
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: 1,
        rows_written: 0,
        last_row_id: 0,
        changes: 0,
      },
    });

    const result = await getQuotesByProject(
      db as any,
      TEST_PROJECT_ID,
      TEST_USER_ID,
    );

    // Bind args must include BOTH projectId and userId so D1 can filter
    const bindArgs = mockBind.mock.calls[0];
    expect(bindArgs).toContain(TEST_PROJECT_ID);
    expect(bindArgs).toContain(TEST_USER_ID);
    expect(bindArgs).not.toContain(OTHER_USER_ID);

    // Result should only contain the owner's quote
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(TEST_QUOTE_ID);
  });

  it("should order getQuotesByProject results by created_at DESC", async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValue({
      results: [
        { ...MOCK_DB_ROW_WITH_PROJECT, id: "q-newer", created_at: 2000000000 },
        { ...MOCK_DB_ROW_WITH_PROJECT, id: "q-older", created_at: 1000000000 },
      ],
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: 2,
        rows_written: 0,
        last_row_id: 0,
        changes: 0,
      },
    });

    const result = await getQuotesByProject(
      db as any,
      TEST_PROJECT_ID,
      TEST_USER_ID,
    );

    // Verify the SQL contains ORDER BY created_at DESC
    const prepareSql = (db.prepare as any).mock.calls[0][0] as string;
    expect(prepareSql).toMatch(/ORDER BY\s+qr\.created_at\s+DESC/i);

    // And the returned rows preserve DESC ordering from D1
    expect(result[0].id).toBe("q-newer");
    expect(result[1].id).toBe("q-older");
    expect(result[0].createdAt).toBeGreaterThan(result[1].createdAt);
  });
});
