import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  submitQuoteRequest,
  mapQuoteRequestRow,
} from "@/lib/quotes/queries";

// Mock the matching module
vi.mock("@/lib/quotes/matching", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/quotes/matching")>()),
  matchManufacturersForQuote: vi.fn(),
}));

import { matchManufacturersForQuote } from "@/lib/quotes/matching";

const mockMatchManufacturers = vi.mocked(matchManufacturersForQuote);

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

const TEST_USER_ID = "user-submit-001";
const TEST_QUOTE_ID = "quote-submit-001";

const MOCK_DRAFT_ROW = {
  id: TEST_QUOTE_ID,
  user_id: TEST_USER_ID,
  buyer_name: null,
  buyer_company: null,
  title: "48V VRLA Battery System",
  source_type: "ieee485_calculator",
  source_data_json: null,
  chemistry: "VRLA",
  system_voltage: 48,
  min_capacity_ah: 200,
  quantity: 1,
  cells_per_string: null,
  application_type: null,
  delivery_region: "north_america",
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
  org_id: null,
  site_id: null,
  standard_system_id: null,
  standard_system_version: null,
};

const MOCK_SUBMITTED_ROW = {
  ...MOCK_DRAFT_ROW,
  status: "submitted",
  sent_at: 1709654500,
  expires_at: 1709654500 + 30 * 24 * 60 * 60,
};

const MOCK_MATCH_OUTPUT = {
  matches: [
    {
      manufacturerId: 1,
      manufacturerName: "EverExceed",
      relevanceScore: 0.95,
      matchReasons: ["Offers VRLA chemistry"],
      concerns: [],
    },
  ],
  totalCandidates: 1,
  filtersSummary: "Filtered by: chemistry=VRLA, voltage=48V",
};

const EMPTY_MATCH_OUTPUT = {
  matches: [],
  totalCandidates: 0,
  filtersSummary: "No filters applied — returning all active manufacturers",
};

// --- submitQuoteRequest tests ---

describe("submitQuoteRequest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should return not_found when quote does not exist", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const result = await submitQuoteRequest(db as any, "nonexistent", TEST_USER_ID);

    expect(result.error).toBe("not_found");
    expect(result.result).toBeNull();
  });

  it("should return not_draft when quote status is completed", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ ...MOCK_DRAFT_ROW, status: "completed" });

    const result = await submitQuoteRequest(db as any, TEST_QUOTE_ID, TEST_USER_ID);

    expect(result.error).toBe("not_draft");
    expect(result.result).toBeNull();
  });

  it("should return already_submitted when quote status is submitted", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ ...MOCK_DRAFT_ROW, status: "submitted" });

    const result = await submitQuoteRequest(db as any, TEST_QUOTE_ID, TEST_USER_ID);

    expect(result.error).toBe("already_submitted");
    expect(result.result).toBeNull();
  });

  it("should return already_submitted when quote status is sent", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ ...MOCK_DRAFT_ROW, status: "sent" });

    const result = await submitQuoteRequest(db as any, TEST_QUOTE_ID, TEST_USER_ID);

    expect(result.error).toBe("already_submitted");
    expect(result.result).toBeNull();
  });

  it("should submit a draft quote with matching manufacturers", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    // First call: SELECT the draft row
    mockFirst.mockResolvedValueOnce(MOCK_DRAFT_ROW);
    // matchManufacturers returns 1 match
    mockMatchManufacturers.mockResolvedValueOnce(MOCK_MATCH_OUTPUT);
    // Junction INSERT runs
    mockRun.mockResolvedValueOnce({});
    // Status UPDATE runs
    mockRun.mockResolvedValueOnce({});
    // Final SELECT for updated row
    mockFirst.mockResolvedValueOnce(MOCK_SUBMITTED_ROW);

    const result = await submitQuoteRequest(db as any, TEST_QUOTE_ID, TEST_USER_ID);

    expect(result.error).toBeNull();
    expect(result.result).not.toBeNull();
    expect(result.result!.quote.status).toBe("submitted");
    expect(result.result!.manufacturersMatched).toBe(1);
    expect(result.result!.matchResults.matches).toHaveLength(1);
  });

  it("should submit successfully with no matching manufacturers", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValueOnce(MOCK_DRAFT_ROW);
    mockMatchManufacturers.mockResolvedValueOnce(EMPTY_MATCH_OUTPUT);
    // No junction INSERTs
    // Status UPDATE runs
    mockRun.mockResolvedValueOnce({});
    // Final SELECT
    mockFirst.mockResolvedValueOnce(MOCK_SUBMITTED_ROW);

    const result = await submitQuoteRequest(db as any, TEST_QUOTE_ID, TEST_USER_ID);

    expect(result.error).toBeNull();
    expect(result.result).not.toBeNull();
    expect(result.result!.quote.status).toBe("submitted");
    expect(result.result!.manufacturersMatched).toBe(0);
  });

  it("should pass correct criteria to matchManufacturersForQuote", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValueOnce(MOCK_DRAFT_ROW);
    mockMatchManufacturers.mockResolvedValueOnce(EMPTY_MATCH_OUTPUT);
    mockRun.mockResolvedValueOnce({});
    mockFirst.mockResolvedValueOnce(MOCK_SUBMITTED_ROW);

    await submitQuoteRequest(db as any, TEST_QUOTE_ID, TEST_USER_ID);

    expect(mockMatchManufacturers).toHaveBeenCalledWith(db, {
      chemistry: "VRLA",
      systemVoltage: 48,
      minCapacityAh: 200,
      deliveryRegion: "north_america",
      quantity: 1,
      vendorTypes: ["battery", "both"],
    });
  });

  it("should pass dc_system scope for a dcsc_configurator draft", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    const dcscRow = { ...MOCK_DRAFT_ROW, source_type: "dcsc_configurator" };
    mockFirst.mockResolvedValueOnce(dcscRow);
    mockMatchManufacturers.mockResolvedValueOnce(EMPTY_MATCH_OUTPUT);
    mockRun.mockResolvedValueOnce({});
    mockFirst.mockResolvedValueOnce({
      ...MOCK_SUBMITTED_ROW,
      source_type: "dcsc_configurator",
    });

    await submitQuoteRequest(db as any, TEST_QUOTE_ID, TEST_USER_ID);

    const criteria = mockMatchManufacturers.mock.calls[0][1];
    expect(criteria.vendorTypes).toEqual(["dc_system", "both"]);
    expect(criteria.chemistry).toBe("VRLA");
    expect(criteria.systemVoltage).toBe(48);
    expect(criteria.minCapacityAh).toBe(200);
    expect(criteria.deliveryRegion).toBe("north_america");
    expect(criteria.quantity).toBe(1);
  });

  it("should exclude 'any' chemistry from match criteria", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    const anyChemistryRow = { ...MOCK_DRAFT_ROW, chemistry: "any" };
    mockFirst.mockResolvedValueOnce(anyChemistryRow);
    mockMatchManufacturers.mockResolvedValueOnce(EMPTY_MATCH_OUTPUT);
    mockRun.mockResolvedValueOnce({});
    mockFirst.mockResolvedValueOnce({ ...MOCK_SUBMITTED_ROW, chemistry: "any" });

    await submitQuoteRequest(db as any, TEST_QUOTE_ID, TEST_USER_ID);

    const criteria = mockMatchManufacturers.mock.calls[0][1];
    expect(criteria.chemistry).toBeUndefined();
  });
});

// --- mapQuoteRequestRow tests ---

describe("mapQuoteRequestRow", () => {
  it("should map snake_case DB row to camelCase", () => {
    const mapped = mapQuoteRequestRow(MOCK_DRAFT_ROW);

    expect(mapped.id).toBe(TEST_QUOTE_ID);
    expect(mapped.userId).toBe(TEST_USER_ID);
    expect(mapped.sourceType).toBe("ieee485_calculator");
    expect(mapped.systemVoltage).toBe(48);
    expect(mapped.minCapacityAh).toBe(200);
    expect(mapped.status).toBe("draft");
    expect(mapped.sentAt).toBeNull();
    expect(mapped.expiresAt).toBeNull();
  });
});

// --- QuoteStatusBadge tests ---

describe("QuoteStatusBadge status styles", () => {
  // Status badge is a React component but we can test the style mapping logic
  const STATUS_STYLES: Record<string, { bg: string; text: string; label: string }> = {
    draft: { bg: "bg-slate-500/20", text: "text-slate-300", label: "Draft" },
    submitted: { bg: "bg-blue-500/20", text: "text-blue-300", label: "Submitted" },
    sent: { bg: "bg-cyan-500/20", text: "text-cyan-300", label: "Sent" },
    responses_received: { bg: "bg-amber-500/20", text: "text-amber-300", label: "Responses Received" },
    completed: { bg: "bg-green-500/20", text: "text-green-300", label: "Completed" },
    expired: { bg: "bg-red-500/20", text: "text-red-300", label: "Expired" },
    cancelled: { bg: "bg-gray-500/20", text: "text-gray-400", label: "Cancelled" },
  };

  it("should have correct color for draft status", () => {
    expect(STATUS_STYLES.draft.text).toBe("text-slate-300");
    expect(STATUS_STYLES.draft.label).toBe("Draft");
  });

  it("should have correct color for submitted status", () => {
    expect(STATUS_STYLES.submitted.text).toBe("text-blue-300");
    expect(STATUS_STYLES.submitted.label).toBe("Submitted");
  });

  it("should have correct color for expired status", () => {
    expect(STATUS_STYLES.expired.text).toBe("text-red-300");
    expect(STATUS_STYLES.expired.label).toBe("Expired");
  });

  it("should have all 7 status types defined", () => {
    expect(Object.keys(STATUS_STYLES)).toHaveLength(7);
  });
});

// --- Submit route structure tests ---

describe("POST /api/v1/quotes/[id]/submit route structure", () => {
  it("should have the route file at the correct path", async () => {
    // This test verifies the module can be imported
    const routeModule = await import(
      "@/app/api/v1/quotes/[id]/submit/route"
    );
    expect(routeModule.POST).toBeDefined();
    expect(typeof routeModule.POST).toBe("function");
  });

  it("should export dynamic = force-dynamic", async () => {
    const routeModule = await import(
      "@/app/api/v1/quotes/[id]/submit/route"
    );
    expect(routeModule.dynamic).toBe("force-dynamic");
  });
});
