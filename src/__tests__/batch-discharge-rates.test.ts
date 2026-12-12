/**
 * Tests for getBatchDischargeRates (EBATT-032: Performance).
 * Verifies batch query returns grouped discharge rates for multiple batteries.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi } from "vitest";
import { getBatchDischargeRates } from "@/lib/batteries/queries";

function createMockDb(rows: Record<string, unknown>[]) {
  return {
    prepare: vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue({
        all: vi.fn().mockResolvedValue({ results: rows }),
      }),
    }),
  } as unknown as import("@/lib/cloudflare-types").D1Database;
}

describe("getBatchDischargeRates", () => {
  it("should return empty map for empty battery IDs", async () => {
    const db = createMockDb([]);
    const result = await getBatchDischargeRates(db, EBATT_VISIBILITY, []);
    expect(result.size).toBe(0);
    // Should not call DB at all
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it("should return grouped rates for multiple batteries", async () => {
    const db = createMockDb([
      { battery_id: 1, end_voltage_vpc: 1.85, duration_minutes: 60, amps: 52.3 },
      { battery_id: 1, end_voltage_vpc: 1.85, duration_minutes: 120, amps: 30.1 },
      { battery_id: 1, end_voltage_vpc: 1.75, duration_minutes: 60, amps: 58.0 },
      { battery_id: 2, end_voltage_vpc: 1.85, duration_minutes: 60, amps: 100.5 },
    ]);

    const result = await getBatchDischargeRates(db, EBATT_VISIBILITY, [1, 2]);
    expect(result.size).toBe(2);

    const rates1 = result.get(1);
    expect(rates1).toBeDefined();
    expect(rates1!["1.85"]["60"]).toBe(52.3);
    expect(rates1!["1.85"]["120"]).toBe(30.1);
    expect(rates1!["1.75"]["60"]).toBe(58.0);

    const rates2 = result.get(2);
    expect(rates2).toBeDefined();
    expect(rates2!["1.85"]["60"]).toBe(100.5);
  });

  it("should return empty map entries for batteries with no rates", async () => {
    const db = createMockDb([
      { battery_id: 1, end_voltage_vpc: 1.85, duration_minutes: 60, amps: 52.3 },
    ]);

    const result = await getBatchDischargeRates(db, EBATT_VISIBILITY, [1, 2]);
    // Battery 2 has no rates — not in map
    expect(result.has(1)).toBe(true);
    expect(result.has(2)).toBe(false);
  });

  it("should use IN clause with correct number of placeholders", async () => {
    const mockPrepare = vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue({
        all: vi.fn().mockResolvedValue({ results: [] }),
      }),
    });

    const db = { prepare: mockPrepare } as unknown as import("@/lib/cloudflare-types").D1Database;
    await getBatchDischargeRates(db, EBATT_VISIBILITY, [10, 20, 30]);

    const sql = mockPrepare.mock.calls[0][0] as string;
    expect(sql).toContain("IN (?,?,?)");
    expect(sql).toMatch(/ORDER BY.*battery_id/);
  });

  it("should handle single battery ID", async () => {
    const db = createMockDb([
      { battery_id: 5, end_voltage_vpc: 1.80, duration_minutes: 30, amps: 200.0 },
    ]);

    const result = await getBatchDischargeRates(db, EBATT_VISIBILITY, [5]);
    expect(result.size).toBe(1);
    expect(result.get(5)!["1.8"]["30"]).toBe(200.0);
  });

  it("should handle D1 returning null results gracefully", async () => {
    const db = {
      prepare: vi.fn().mockReturnValue({
        bind: vi.fn().mockReturnValue({
          all: vi.fn().mockResolvedValue({ results: null }),
        }),
      }),
    } as unknown as import("@/lib/cloudflare-types").D1Database;

    const result = await getBatchDischargeRates(db, EBATT_VISIBILITY, [1]);
    expect(result.size).toBe(0);
  });
});
