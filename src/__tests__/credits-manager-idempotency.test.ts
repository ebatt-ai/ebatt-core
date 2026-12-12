/**
 * Tests for addPurchasedCredits() idempotency guard
 *
 * Mocks: D1 database (prepare/bind/first/run)
 */

import { describe, it, expect, vi } from "vitest";
import { addPurchasedCredits } from "@/lib/credits/manager";

// D1 mock helpers
function createMockDB() {
  const mockRun = vi.fn().mockResolvedValue({ success: true, meta: {} });
  const mockFirst = vi.fn();
  const mockBind = vi.fn().mockReturnValue({
    first: mockFirst,
    run: mockRun,
  });
  const mockPrepare = vi.fn().mockReturnValue({
    bind: mockBind,
  });

  return {
    db: { prepare: mockPrepare } as any,
    mockPrepare,
    mockBind,
    mockFirst,
    mockRun,
  };
}

describe("addPurchasedCredits — idempotency guard", () => {
  it("should insert credits row when stripe_session_id is new", async () => {
    const { db, mockFirst, mockRun } = createMockDB();

    // First call: SELECT returns null (no existing row)
    mockFirst.mockResolvedValueOnce(null);
    // INSERT succeeds
    mockRun.mockResolvedValueOnce({ success: true, meta: {} });

    const result = await addPurchasedCredits(
      "usr_123",
      10,
      "cs_new_session",
      "price_professional",
      24900,
      { DB: db },
    );

    expect(result).toBe(true);
    // Should have called prepare twice: once for SELECT, once for INSERT
    expect(db.prepare).toHaveBeenCalledTimes(2);
    // First call is the idempotency check
    expect(db.prepare).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining("SELECT id FROM credits WHERE stripe_session_id"),
    );
    // Second call is the INSERT
    expect(db.prepare).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("INSERT INTO credits"),
    );
  });

  it("should return true without inserting when stripe_session_id already exists", async () => {
    const { db, mockFirst } = createMockDB();

    // SELECT returns existing row (already processed)
    mockFirst.mockResolvedValueOnce({ id: 42 });

    const result = await addPurchasedCredits(
      "usr_123",
      10,
      "cs_already_processed",
      "price_professional",
      24900,
      { DB: db },
    );

    expect(result).toBe(true);
    // Should have called prepare only once (the SELECT). No INSERT.
    expect(db.prepare).toHaveBeenCalledTimes(1);
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("SELECT id FROM credits WHERE stripe_session_id"),
    );
  });

  it("should insert new credits row for a different stripe_session_id", async () => {
    const { db, mockFirst, mockRun } = createMockDB();

    // First session: already processed
    mockFirst.mockResolvedValueOnce({ id: 42 });
    const result1 = await addPurchasedCredits(
      "usr_123", 10, "cs_session_1", "price_pro", 24900, { DB: db },
    );
    expect(result1).toBe(true);
    expect(db.prepare).toHaveBeenCalledTimes(1); // Only SELECT

    // Reset mocks for second call
    db.prepare.mockClear();
    mockFirst.mockResolvedValueOnce(null); // New session — no existing row
    mockRun.mockResolvedValueOnce({ success: true, meta: {} });

    const result2 = await addPurchasedCredits(
      "usr_123", 5, "cs_session_2", "price_starter", 14900, { DB: db },
    );
    expect(result2).toBe(true);
    // SELECT + INSERT
    expect(db.prepare).toHaveBeenCalledTimes(2);
  });
});
