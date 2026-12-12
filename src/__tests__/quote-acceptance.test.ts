/**
 * Tests for quote acceptance/rejection query layer (EBATT-047 Phase 1).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  acceptQuoteResponse,
  rejectQuoteResponse,
  getAcceptedResponse,
  generatePoNumber,
  type AcceptanceError,
} from "../lib/quotes/acceptance-queries";

// --- Mock factory ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn();
  const mockBind = vi.fn();
  const mockBatch = vi.fn();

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
    batch: mockBatch,
    exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockRun, mockBind, mockBatch };
}

/** The shape D1 returns per batch statement; the implementation reads `results[i].meta.changes`. */
function batchResult(accept: number, reject: number, complete: number) {
  return [
    { success: true, meta: { changes: accept } },
    { success: true, meta: { changes: reject } },
    { success: true, meta: { changes: complete } },
  ];
}

// --- Test data ---

const TEST_USER_ID = "user-123";
const TEST_QUOTE_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const TEST_RESPONSE_ID = "resp-001";
const OTHER_USER_ID = "user-999";

const NOW_SECONDS = 1709827200; // 2024-03-07T12:00:00Z

function makeQuoteRow(overrides: Record<string, unknown> = {}) {
  return {
    id: TEST_QUOTE_ID,
    user_id: TEST_USER_ID,
    status: "responses_received",
    accepted_response_id: null,
    ...overrides,
  };
}

function makeResponseRow(overrides: Record<string, unknown> = {}) {
  return {
    id: TEST_RESPONSE_ID,
    quote_request_id: TEST_QUOTE_ID,
    status: "submitted",
    valid_until: null,
    ...overrides,
  };
}

function makeFullResponseDbRow(overrides: Record<string, unknown> = {}) {
  return {
    id: TEST_RESPONSE_ID,
    quote_request_id: TEST_QUOTE_ID,
    manufacturer_id: 1,
    manufacturer_name: "EverExceed",
    offered_model_name: "EX-VRLA-200",
    offered_chemistry: "VRLA",
    offered_capacity_ah: 200,
    offered_voltage: 12,
    unit_price_amount: 150,
    unit_price_currency: "USD",
    total_price_amount: 1500,
    quantity_offered: 10,
    lead_time_days: 14,
    shipping_cost_amount: null,
    shipping_cost_currency: null,
    shipping_method: null,
    warranty_years: 5,
    warranty_terms: "Standard warranty",
    payment_terms: "Net 30",
    valid_until: null,
    conditions_text: null,
    meets_spec: 1,
    compliance_notes: null,
    battery_snapshot_json: '{"modelName":"EX-VRLA-200"}',
    status: "accepted",
    submitted_at: NOW_SECONDS - 86400,
    created_at: NOW_SECONDS - 86400,
    ...overrides,
  };
}

// --- Tests ---

describe("generatePoNumber", () => {
  it("should produce deterministic PO number from quote ID", () => {
    const po = generatePoNumber(TEST_QUOTE_ID);
    expect(po).toBe("EB-PO-A1B2C3D4");
  });

  it("should produce different PO numbers for different quote IDs", () => {
    const po1 = generatePoNumber("aaaa1111-bbbb-cccc-dddd-eeeeeeeeeeee");
    const po2 = generatePoNumber("zzzz9999-bbbb-cccc-dddd-eeeeeeeeeeee");
    expect(po1).not.toBe(po2);
  });

  it("should uppercase the quote ID prefix", () => {
    const po = generatePoNumber("abcdef12-3456-7890-abcd-ef1234567890");
    expect(po).toBe("EB-PO-ABCDEF12");
  });

  it("should handle short quote IDs gracefully", () => {
    const po = generatePoNumber("abc");
    expect(po).toBe("EB-PO-ABC");
  });
});

describe("acceptQuoteResponse", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW_SECONDS * 1000));
  });

  it("should accept response, reject others, and complete quote", async () => {
    const { db, mockFirst, mockBatch, mockRun } = createMockDb();

    // Call sequence: getQuote, getResponse, fetchAccepted.
    mockFirst
      .mockResolvedValueOnce(makeQuoteRow()) // quote lookup
      .mockResolvedValueOnce(makeResponseRow()) // response lookup
      .mockResolvedValueOnce(makeFullResponseDbRow()); // fetch accepted row

    mockBatch.mockResolvedValueOnce(batchResult(1, 2, 1));

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBeNull();
    expect(result.result).not.toBeNull();
    expect(result.result!.poNumber).toBe("EB-PO-A1B2C3D4");
    expect(result.result!.quoteStatus).toBe("completed");
    expect(result.result!.rejectedCount).toBe(2);
    expect(result.result!.acceptedResponse.id).toBe(TEST_RESPONSE_ID);
    expect(result.result!.acceptedResponse.status).toBe("accepted");
    expect(Object.keys(result.result!).sort()).toEqual([
      "acceptedAt",
      "acceptedResponse",
      "poNumber",
      "projectId",
      "quoteStatus",
      "rejectedCount",
    ]);
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(mockBatch.mock.calls[0][0]).toHaveLength(3);
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("should accept response when quote status is 'sent'", async () => {
    const { db, mockFirst, mockBatch } = createMockDb();

    mockFirst
      .mockResolvedValueOnce(makeQuoteRow({ status: "sent" }))
      .mockResolvedValueOnce(makeResponseRow())
      .mockResolvedValueOnce(makeFullResponseDbRow());

    mockBatch.mockResolvedValueOnce(batchResult(1, 0, 1));

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBeNull();
    expect(result.result!.rejectedCount).toBe(0);
  });

  it("should return quote_not_found for missing quote", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const result = await acceptQuoteResponse(
      db as any,
      "nonexistent",
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("quote_not_found");
    expect(result.result).toBeNull();
  });

  it("should return not_owner when user doesn't own quote", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(makeQuoteRow());

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      OTHER_USER_ID,
    );

    expect(result.error).toBe("not_owner");
  });

  it("should return invalid_quote_status for draft quote", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(makeQuoteRow({ status: "draft" }));

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("invalid_quote_status");
  });

  it("should return invalid_quote_status for expired quote", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(makeQuoteRow({ status: "expired" }));

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("invalid_quote_status");
  });

  it("should return invalid_quote_status for cancelled quote", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(makeQuoteRow({ status: "cancelled" }));

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("invalid_quote_status");
  });

  it("should return already_accepted for completed quote with accepted response", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(
      makeQuoteRow({ status: "completed", accepted_response_id: "resp-old" }),
    );

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("already_accepted");
  });

  it("should return response_not_found for missing response", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst
      .mockResolvedValueOnce(makeQuoteRow())
      .mockResolvedValueOnce(null); // response not found

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      "nonexistent-response",
      TEST_USER_ID,
    );

    expect(result.error).toBe("response_not_found");
  });

  it("should return response_quote_mismatch for cross-quote response", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst
      .mockResolvedValueOnce(makeQuoteRow())
      .mockResolvedValueOnce(
        makeResponseRow({ quote_request_id: "different-quote-id" }),
      );

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("response_quote_mismatch");
  });

  it("should return response_not_submitted for already rejected response", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst
      .mockResolvedValueOnce(makeQuoteRow())
      .mockResolvedValueOnce(makeResponseRow({ status: "rejected" }));

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("response_not_submitted");
  });

  it("should return already_accepted for response already accepted", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst
      .mockResolvedValueOnce(makeQuoteRow())
      .mockResolvedValueOnce(makeResponseRow({ status: "accepted" }));

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("already_accepted");
  });

  it("should return response_not_submitted for withdrawn response", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst
      .mockResolvedValueOnce(makeQuoteRow())
      .mockResolvedValueOnce(makeResponseRow({ status: "withdrawn" }));

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("response_not_submitted");
  });

  it("should return response_expired for expired response", async () => {
    const { db, mockFirst } = createMockDb();
    const expiredTimestamp = NOW_SECONDS - 3600; // 1 hour ago
    mockFirst
      .mockResolvedValueOnce(makeQuoteRow())
      .mockResolvedValueOnce(makeResponseRow({ valid_until: expiredTimestamp }));

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("response_expired");
  });

  it("should accept response with null valid_until (no expiry)", async () => {
    const { db, mockFirst, mockBatch } = createMockDb();
    mockFirst
      .mockResolvedValueOnce(makeQuoteRow())
      .mockResolvedValueOnce(makeResponseRow({ valid_until: null }))
      .mockResolvedValueOnce(makeFullResponseDbRow());

    mockBatch.mockResolvedValueOnce(batchResult(1, 0, 1));

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBeNull();
    expect(result.result!.poNumber).toMatch(/^EB-PO-/);
  });

  it("should accept response with future valid_until", async () => {
    const { db, mockFirst, mockBatch } = createMockDb();
    const futureTimestamp = NOW_SECONDS + 86400 * 7; // 7 days from now
    mockFirst
      .mockResolvedValueOnce(makeQuoteRow())
      .mockResolvedValueOnce(makeResponseRow({ valid_until: futureTimestamp }))
      .mockResolvedValueOnce(makeFullResponseDbRow());

    mockBatch.mockResolvedValueOnce(batchResult(1, 0, 1));

    const result = await acceptQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBeNull();
  });

  it("should run one batch of three statements and no separate run()", async () => {
    const { db, mockFirst, mockBatch, mockRun } = createMockDb();
    mockFirst
      .mockResolvedValueOnce(makeQuoteRow())
      .mockResolvedValueOnce(makeResponseRow())
      .mockResolvedValueOnce(makeFullResponseDbRow());

    mockBatch.mockResolvedValueOnce(batchResult(1, 0, 1));

    await acceptQuoteResponse(db as any, TEST_QUOTE_ID, TEST_RESPONSE_ID, TEST_USER_ID);

    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(mockBatch.mock.calls[0][0]).toHaveLength(3);
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("should throw if accepted response cannot be fetched after update", async () => {
    const { db, mockFirst, mockBatch } = createMockDb();
    mockFirst
      .mockResolvedValueOnce(makeQuoteRow())
      .mockResolvedValueOnce(makeResponseRow())
      .mockResolvedValueOnce(null); // fetch after update returns null

    mockBatch.mockResolvedValueOnce(batchResult(1, 0, 1));

    await expect(
      acceptQuoteResponse(db as any, TEST_QUOTE_ID, TEST_RESPONSE_ID, TEST_USER_ID),
    ).rejects.toThrow("Failed to retrieve accepted quote response");
  });

  it("should throw when the batch accepted the response but did not complete the quote", async () => {
    const { db, mockFirst, mockBatch } = createMockDb();
    mockFirst.mockResolvedValueOnce(makeQuoteRow()).mockResolvedValueOnce(makeResponseRow());
    mockBatch.mockResolvedValueOnce(batchResult(1, 0, 0));

    await expect(
      acceptQuoteResponse(db as any, TEST_QUOTE_ID, TEST_RESPONSE_ID, TEST_USER_ID),
    ).rejects.toThrow("acceptance batch applied the accept without completing the quote");
  });
});

describe("acceptQuoteResponse — zero-change classification (EBATT-867)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW_SECONDS * 1000));
  });

  /** Pre-reads pass, the batch changes nothing, then the classifier re-reads quote + response. */
  async function zeroChange(
    quoteReread: unknown,
    responseReread?: unknown,
  ): Promise<Awaited<ReturnType<typeof acceptQuoteResponse>>> {
    const { db, mockFirst, mockBatch } = createMockDb();
    const first = mockFirst
      .mockResolvedValueOnce(makeQuoteRow())
      .mockResolvedValueOnce(makeResponseRow())
      .mockResolvedValueOnce(quoteReread);
    if (responseReread !== undefined) first.mockResolvedValueOnce(responseReread);
    mockBatch.mockResolvedValueOnce(batchResult(0, 0, 0));
    return acceptQuoteResponse(db as any, TEST_QUOTE_ID, TEST_RESPONSE_ID, TEST_USER_ID);
  }

  it("should return already_accepted when the quote completed with an accepted response", async () => {
    const result = await zeroChange(
      makeQuoteRow({ status: "completed", accepted_response_id: "resp-old" }),
    );
    expect(result.error).toBe("already_accepted");
    expect(result.result).toBeNull();
  });

  it("should return response_not_submitted when the target was rejected after the pre-read", async () => {
    const result = await zeroChange(makeQuoteRow(), makeResponseRow({ status: "rejected" }));
    expect(result.error).toBe("response_not_submitted");
  });

  it("should return already_accepted when the target was accepted after the pre-read", async () => {
    const result = await zeroChange(makeQuoteRow(), makeResponseRow({ status: "accepted" }));
    expect(result.error).toBe("already_accepted");
  });

  it("should return quote_not_found when the quote is missing on the re-read", async () => {
    const result = await zeroChange(null);
    expect(result.error).toBe("quote_not_found");
  });

  it("should return not_owner when the re-read quote is owned by another user", async () => {
    const result = await zeroChange(makeQuoteRow({ user_id: OTHER_USER_ID }));
    expect(result.error).toBe("not_owner");
  });

  it("should return invalid_quote_status when the quote is draft on the re-read", async () => {
    const result = await zeroChange(makeQuoteRow({ status: "draft" }));
    expect(result.error).toBe("invalid_quote_status");
  });

  it("should return response_not_found when the target is missing on the re-read", async () => {
    const result = await zeroChange(makeQuoteRow(), null);
    expect(result.error).toBe("response_not_found");
  });

  it("should return response_quote_mismatch when the target moved to another quote", async () => {
    const result = await zeroChange(
      makeQuoteRow(),
      makeResponseRow({ quote_request_id: "another-quote" }),
    );
    expect(result.error).toBe("response_quote_mismatch");
  });

  it("should return response_expired when the target expired after the pre-read", async () => {
    const result = await zeroChange(
      makeQuoteRow(),
      makeResponseRow({ valid_until: NOW_SECONDS - 3600 }),
    );
    expect(result.error).toBe("response_expired");
  });

  it("should return already_accepted when nothing explains the zero change", async () => {
    const result = await zeroChange(makeQuoteRow(), makeResponseRow());
    expect(result.error).toBe("already_accepted");
  });
});

describe("rejectQuoteResponse", () => {
  it("should reject a submitted response", async () => {
    const { db, mockFirst, mockRun } = createMockDb();

    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW_SECONDS * 1000));

    mockFirst
      .mockResolvedValueOnce({ id: TEST_QUOTE_ID, user_id: TEST_USER_ID })
      .mockResolvedValueOnce(makeResponseRow())
      .mockResolvedValueOnce(makeFullResponseDbRow({ status: "rejected" }));

    mockRun.mockResolvedValueOnce({ success: true, meta: { changes: 1 } });

    const result = await rejectQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBeNull();
    expect(result.result!.response.status).toBe("rejected");
  });

  it("should return quote_not_found for missing quote", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const result = await rejectQuoteResponse(
      db as any,
      "nonexistent",
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("quote_not_found");
  });

  it("should return not_owner when user doesn't own quote", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ id: TEST_QUOTE_ID, user_id: TEST_USER_ID });

    const result = await rejectQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      OTHER_USER_ID,
    );

    expect(result.error).toBe("not_owner");
  });

  it("should return response_not_found for missing response", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst
      .mockResolvedValueOnce({ id: TEST_QUOTE_ID, user_id: TEST_USER_ID })
      .mockResolvedValueOnce(null);

    const result = await rejectQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      "nonexistent",
      TEST_USER_ID,
    );

    expect(result.error).toBe("response_not_found");
  });

  it("should return response_quote_mismatch for cross-quote response", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst
      .mockResolvedValueOnce({ id: TEST_QUOTE_ID, user_id: TEST_USER_ID })
      .mockResolvedValueOnce(
        makeResponseRow({ quote_request_id: "different-quote" }),
      );

    const result = await rejectQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("response_quote_mismatch");
  });

  it("should return response_not_submitted for already rejected response", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst
      .mockResolvedValueOnce({ id: TEST_QUOTE_ID, user_id: TEST_USER_ID })
      .mockResolvedValueOnce(makeResponseRow({ status: "rejected" }));

    const result = await rejectQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("response_not_submitted");
  });

  it("should return response_not_submitted for accepted response", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst
      .mockResolvedValueOnce({ id: TEST_QUOTE_ID, user_id: TEST_USER_ID })
      .mockResolvedValueOnce(makeResponseRow({ status: "accepted" }));

    const result = await rejectQuoteResponse(
      db as any,
      TEST_QUOTE_ID,
      TEST_RESPONSE_ID,
      TEST_USER_ID,
    );

    expect(result.error).toBe("response_not_submitted");
  });

  it("should throw if rejected response cannot be fetched after update", async () => {
    const { db, mockFirst, mockRun } = createMockDb();

    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW_SECONDS * 1000));

    mockFirst
      .mockResolvedValueOnce({ id: TEST_QUOTE_ID, user_id: TEST_USER_ID })
      .mockResolvedValueOnce(makeResponseRow())
      .mockResolvedValueOnce(null);

    mockRun.mockResolvedValueOnce({ success: true, meta: { changes: 1 } });

    await expect(
      rejectQuoteResponse(db as any, TEST_QUOTE_ID, TEST_RESPONSE_ID, TEST_USER_ID),
    ).rejects.toThrow("Failed to retrieve rejected quote response");
  });
});

describe("getAcceptedResponse", () => {
  it("should return accepted response with manufacturer info", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({
      ...makeFullResponseDbRow(),
      manufacturer_email: "sales@everexceed.com",
    });

    const result = await getAcceptedResponse(db as any, TEST_QUOTE_ID);

    expect(result).not.toBeNull();
    expect(result!.manufacturerCompanyName).toBe("EverExceed");
    expect(result!.manufacturerEmail).toBe("sales@everexceed.com");
    expect(result!.status).toBe("accepted");
    expect(result!.offeredModelName).toBe("EX-VRLA-200");
  });

  it("should return null when no response has been accepted", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const result = await getAcceptedResponse(db as any, TEST_QUOTE_ID);

    expect(result).toBeNull();
  });

  it("should handle null manufacturer email", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({
      ...makeFullResponseDbRow(),
      manufacturer_email: null,
    });

    const result = await getAcceptedResponse(db as any, TEST_QUOTE_ID);

    expect(result).not.toBeNull();
    expect(result!.manufacturerEmail).toBeNull();
    expect(result!.manufacturerCompanyName).toBe("EverExceed");
  });

  it("should map meets_spec correctly from integer to boolean", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({
      ...makeFullResponseDbRow({ meets_spec: 1 }),
      manufacturer_email: null,
    });

    const result = await getAcceptedResponse(db as any, TEST_QUOTE_ID);

    expect(result!.meetsSpec).toBe(true);
  });

  it("should handle meets_spec = 0 (false)", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({
      ...makeFullResponseDbRow({ meets_spec: 0 }),
      manufacturer_email: null,
    });

    const result = await getAcceptedResponse(db as any, TEST_QUOTE_ID);

    expect(result!.meetsSpec).toBe(false);
  });

  it("should handle meets_spec = null", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({
      ...makeFullResponseDbRow({ meets_spec: null }),
      manufacturer_email: null,
    });

    const result = await getAcceptedResponse(db as any, TEST_QUOTE_ID);

    expect(result!.meetsSpec).toBeNull();
  });
});

describe("AcceptanceError type coverage", () => {
  it("should cover all 8 error types", () => {
    const errors: AcceptanceError[] = [
      "quote_not_found",
      "not_owner",
      "invalid_quote_status",
      "response_not_found",
      "response_not_submitted",
      "response_expired",
      "response_quote_mismatch",
      "already_accepted",
    ];
    expect(errors).toHaveLength(8);
  });
});
