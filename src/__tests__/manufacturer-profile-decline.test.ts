import { describe, it, expect, vi, beforeEach } from "vitest";
import { declineRfq } from "@/lib/quotes/manufacturer-queries";
import {
  getManufacturerProfile,
  updateManufacturerProfile,
} from "@/lib/quotes/profile-queries";
import { declineRfqSchema, updateManufacturerProfileSchema } from "@/lib/quotes/schemas";

// --- D1 mock helpers ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn();
  const mockBind = vi.fn();

  const statement = { bind: mockBind, first: mockFirst, all: mockAll, run: mockRun };
  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(), batch: vi.fn(), exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockRun, mockBind };
}

const MFR_ID = 42;
const QUOTE_ID = "rfq-abc-123";

// ==========================================================================
// Decline flow tests
// ==========================================================================

describe("declineRfq", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
  });

  it("should decline an RFQ with status 'sent'", async () => {
    db.mockFirst.mockResolvedValueOnce({ status: "sent" });
    db.mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    const result = await declineRfq(db.db as any, QUOTE_ID, MFR_ID, "Not our specialty");
    expect(result).toEqual({ success: true });
    expect(db.db.prepare).toHaveBeenCalledTimes(2);
  });

  it("should decline an RFQ with status 'viewed'", async () => {
    db.mockFirst.mockResolvedValueOnce({ status: "viewed" });
    db.mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    const result = await declineRfq(db.db as any, QUOTE_ID, MFR_ID);
    expect(result).toEqual({ success: true });
  });

  it("should reject decline if status is 'responded'", async () => {
    db.mockFirst.mockResolvedValueOnce({ status: "responded" });

    const result = await declineRfq(db.db as any, QUOTE_ID, MFR_ID);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toContain("responded");
    }
  });

  it("should reject decline if already declined", async () => {
    db.mockFirst.mockResolvedValueOnce({ status: "declined" });

    const result = await declineRfq(db.db as any, QUOTE_ID, MFR_ID);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toContain("declined");
    }
  });

  it("should return error if junction row does not exist", async () => {
    db.mockFirst.mockResolvedValueOnce(null);

    const result = await declineRfq(db.db as any, QUOTE_ID, MFR_ID);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toContain("not found");
    }
  });

  it("should work without a reason (optional)", async () => {
    db.mockFirst.mockResolvedValueOnce({ status: "sent" });
    db.mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    const result = await declineRfq(db.db as any, QUOTE_ID, MFR_ID);
    expect(result).toEqual({ success: true });
    // Verify null was passed for reason
    expect(db.mockBind).toHaveBeenCalledWith(null, QUOTE_ID, MFR_ID);
  });
});

// ==========================================================================
// Profile query tests
// ==========================================================================

const PROFILE_DB_ROW = {
  id: 1,
  manufacturer_id: MFR_ID,
  regions_served: '["north_america","europe"]',
  chemistries_offered: '["VRLA","LiFePO4"]',
  min_order_value_usd: 5000,
  typical_lead_time_days: 30,
  accepts_rfq: 1,
  max_capacity_ah: 500,
  min_capacity_ah: 50,
  voltage_ranges: "[48,110,125]",
  certifications: '["ISO 9001","UL"]',
  profile_status: "active",
  notes: "Specializes in telecom batteries",
  created_at: 1709600000,
  updated_at: 1709600000,
  manufacturer_name: "EverExceed",
  country: "CN",
  vendor_type: "battery",
};

describe("getManufacturerProfile", () => {
  it("should return full profile with parsed JSON arrays", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(PROFILE_DB_ROW);

    const profile = await getManufacturerProfile(db as any, MFR_ID);
    expect(profile).not.toBeNull();
    expect(profile!.manufacturerName).toBe("EverExceed");
    expect(profile!.regionsServed).toEqual(["north_america", "europe"]);
    expect(profile!.chemistriesOffered).toEqual(["VRLA", "LiFePO4"]);
    expect(profile!.voltageRanges).toEqual([48, 110, 125]);
    expect(profile!.certifications).toEqual(["ISO 9001", "UL"]);
    expect(profile!.acceptsRfq).toBe(true);
    expect(profile!.profileStatus).toBe("active");
  });

  it("should return null for non-existent profile", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const profile = await getManufacturerProfile(db as any, 999);
    expect(profile).toBeNull();
  });

  it("should handle empty JSON arrays gracefully", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ ...PROFILE_DB_ROW, regions_served: "[]", chemistries_offered: "[]" });

    const profile = await getManufacturerProfile(db as any, MFR_ID);
    expect(profile!.regionsServed).toEqual([]);
    expect(profile!.chemistriesOffered).toEqual([]);
  });

  it("should map vendorType from the joined manufacturers.vendor_type column (EBATT-325)", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ ...PROFILE_DB_ROW, vendor_type: "both" });

    const profile = await getManufacturerProfile(db as any, MFR_ID);
    expect(profile!.vendorType).toBe("both");
    // SELECT must join in m.vendor_type
    const sql = db.prepare.mock.calls[0][0] as string;
    expect(sql).toContain("m.vendor_type");
  });

  it("should default vendorType to 'battery' when the column is null (EBATT-325)", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ ...PROFILE_DB_ROW, vendor_type: null });

    const profile = await getManufacturerProfile(db as any, MFR_ID);
    expect(profile!.vendorType).toBe("battery");
  });
});

describe("updateManufacturerProfile", () => {
  it("should update partial fields (regions only)", async () => {
    const { db, mockRun } = createMockDb();
    mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    const result = await updateManufacturerProfile(db as any, MFR_ID, {
      regionsServed: ["asia_pacific"],
    });
    expect(result.changes).toBe(1);
    // Should have 2 SET clauses: regions_served + updated_at
    const sql = db.prepare.mock.calls[0][0] as string;
    expect(sql).toContain("regions_served = ?");
    expect(sql).toContain("updated_at = unixepoch()");
    expect(sql).not.toContain("chemistries_offered");
  });

  it("should serialize JSON array fields correctly", async () => {
    const { db, mockRun, mockBind } = createMockDb();
    mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    await updateManufacturerProfile(db as any, MFR_ID, {
      certifications: ["ISO 9001", "UL"],
      voltageRanges: [48, 125],
    });
    // Verify JSON.stringify was used for array fields
    expect(mockBind).toHaveBeenCalledWith(
      "[48,125]",
      '["ISO 9001","UL"]',
      MFR_ID,
    );
  });

  it("should return changes=0 for non-existent profile", async () => {
    const { db, mockRun } = createMockDb();
    mockRun.mockResolvedValueOnce({ meta: { changes: 0 } });

    const result = await updateManufacturerProfile(db as any, 999, {
      regionsServed: ["europe"],
    });
    expect(result.changes).toBe(0);
  });

  it("should return changes=0 when no fields provided", async () => {
    const { db } = createMockDb();

    const result = await updateManufacturerProfile(db as any, MFR_ID, {});
    expect(result.changes).toBe(0);
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it("should convert boolean acceptsRfq to integer", async () => {
    const { db, mockRun, mockBind } = createMockDb();
    mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    await updateManufacturerProfile(db as any, MFR_ID, { acceptsRfq: false });
    expect(mockBind).toHaveBeenCalledWith(0, MFR_ID);
  });

  it("should write manufacturers.vendor_type cross-table for a vendorType-only update (EBATT-325)", async () => {
    const { db, mockRun, mockBind } = createMockDb();
    mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    const result = await updateManufacturerProfile(db as any, MFR_ID, {
      vendorType: "both",
    });
    // A vendorType-only update must still report changes > 0 (else the route 404s)
    expect(result.changes).toBe(1);
    // Exactly one statement: the cross-table manufacturers UPDATE (no profile fields)
    expect(db.prepare).toHaveBeenCalledTimes(1);
    const sql = db.prepare.mock.calls[0][0] as string;
    expect(sql).toContain("UPDATE manufacturers SET vendor_type = ?");
    expect(sql).not.toContain("manufacturer_profiles");
    expect(mockBind).toHaveBeenCalledWith("both", MFR_ID);
  });

  it("should update both profile fields and vendor_type, summing changes (EBATT-325)", async () => {
    const { db, mockRun } = createMockDb();
    mockRun
      .mockResolvedValueOnce({ meta: { changes: 1 } }) // manufacturer_profiles UPDATE
      .mockResolvedValueOnce({ meta: { changes: 1 } }); // manufacturers UPDATE

    const result = await updateManufacturerProfile(db as any, MFR_ID, {
      regionsServed: ["europe"],
      vendorType: "dc_system",
    });
    expect(result.changes).toBe(2);
    expect(db.prepare).toHaveBeenCalledTimes(2);
    const profileSql = db.prepare.mock.calls[0][0] as string;
    const vendorSql = db.prepare.mock.calls[1][0] as string;
    expect(profileSql).toContain("UPDATE manufacturer_profiles");
    expect(vendorSql).toContain("UPDATE manufacturers SET vendor_type = ?");
  });
});

// ==========================================================================
// Zod schema tests
// ==========================================================================

describe("declineRfqSchema", () => {
  it("should accept empty object (reason is optional)", () => {
    const result = declineRfqSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("should accept a reason string", () => {
    const result = declineRfqSchema.safeParse({ reason: "Outside our product range" });
    expect(result.success).toBe(true);
  });

  it("should reject reason over 1000 chars", () => {
    const result = declineRfqSchema.safeParse({ reason: "x".repeat(1001) });
    expect(result.success).toBe(false);
  });
});

describe("updateManufacturerProfileSchema", () => {
  it("should accept partial update with regions only", () => {
    const result = updateManufacturerProfileSchema.safeParse({
      regionsServed: ["north_america", "europe"],
    });
    expect(result.success).toBe(true);
  });

  it("should reject invalid region", () => {
    const result = updateManufacturerProfileSchema.safeParse({
      regionsServed: ["antarctica"],
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid chemistry", () => {
    const result = updateManufacturerProfileSchema.safeParse({
      chemistriesOffered: ["Plutonium"],
    });
    expect(result.success).toBe(false);
  });

  it("should accept all valid fields together", () => {
    const result = updateManufacturerProfileSchema.safeParse({
      regionsServed: ["asia_pacific"],
      chemistriesOffered: ["VRLA"],
      minOrderValueUsd: 1000,
      typicalLeadTimeDays: 14,
      acceptsRfq: true,
      maxCapacityAh: 500,
      minCapacityAh: 10,
      voltageRanges: [48, 125],
      certifications: ["ISO 9001"],
      notes: "Test notes",
    });
    expect(result.success).toBe(true);
  });
});
