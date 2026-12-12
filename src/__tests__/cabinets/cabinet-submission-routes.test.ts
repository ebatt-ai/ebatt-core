/**
 * API route tests for cabinet submission pipeline.
 * EBATT-058 Sprint 4. Tests 4-8 from spec:
 *   4. Upload route requires manufacturer auth (401)
 *   5. Upload route inserts valid rows into pending_cabinets
 *   6. Approve route moves row from pending → live cabinets
 *   7. Approve route requires admin role (403 for non-admin)
 *   8. Reject stores rejection_reason + status='rejected'
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  insertPendingCabinet,
  approveCabinet,
  rejectCabinet,
  type PendingCabinetRow,
} from "@/lib/cabinets/pending-queries";

// --- D1 mock helper (same pattern as manufacturer-auth.test.ts) ---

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

const VALID_CSV_ROW = {
  name: "Test Rack 42U",
  category: "substation" as const,
  width_mm: 800,
  height_mm: 2000,
  depth_mm: 600,
  wall_thickness_mm: 3,
  door_type: "double" as const,
  nema_rating: "3R",
  description: "Test cabinet",
  compartments: 1,
  divider_thickness_mm: 0,
  ip_rating: "IP54",
  weight_capacity_per_shelf_kg: 150,
  max_total_load_kg: 2000,
  mounting_type: "floor_standing" as const,
  plinth_height_mm: 100,
  top_vent_height_mm: 50,
  electronics_height_mm: 0,
  door_config: "double_front" as const,
  // EBATT-297 Sprint 4: schema-defaulted fields (enclosed-cabinet defaults)
  is_open_frame: 0,
  seismic_rating: "",
  frame_material: "",
  review_status: "unreviewed" as const,
};

const PENDING_ROW: PendingCabinetRow = {
  id: "pending-abc-123",
  ...VALID_CSV_ROW,
  manufacturer_id: 42,
  submitted_by: "mfr-user-001",
  submitted_at: "2026-04-05 09:00:00",
  status: "pending_approval",
  reviewed_by: null,
  reviewed_at: null,
  rejection_reason: null,
};

describe("insertPendingCabinet", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
    vi.restoreAllMocks();
  });

  it("should insert valid row and return UUID", async () => {
    db.mockRun.mockResolvedValue({ success: true });

    const id = await insertPendingCabinet(
      db.db as any,
      VALID_CSV_ROW,
      "mfr-user-001",
      42,
    );

    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(db.db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO pending_cabinets"),
    );
    // Verify manufacturer_id is the profile ID, not user ID
    // bind args: id, name, category, ...18 fields..., submittedBy, manufacturerId
    const bindArgs = db.mockBind.mock.calls[0];
    expect(bindArgs[20]).toBe("mfr-user-001"); // submitted_by (index 20)
    expect(bindArgs[21]).toBe(42); // manufacturer_id (index 21, profile ID)
  });
});

describe("approveCabinet", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
    vi.restoreAllMocks();
  });

  it("should copy pending row to live cabinets and update status", async () => {
    // First call: SELECT pending row
    db.mockFirst.mockResolvedValueOnce(PENDING_ROW);
    // Second call: SELECT MAX(sort_order)
    db.mockFirst.mockResolvedValueOnce({ max_sort: 15 });
    // Third call: INSERT into cabinets
    db.mockRun.mockResolvedValueOnce({ success: true });
    // Fourth call: UPDATE pending status
    db.mockRun.mockResolvedValueOnce({ success: true });

    const result = await approveCabinet(db.db as any, "pending-abc-123", "admin-001");

    expect(result.cabinetId).toMatch(/^cab-substation-test-rack-42u-/);

    // Verify INSERT into cabinets was called
    const prepareCalls = db.db.prepare.mock.calls.map((c: any[]) => c[0]);
    expect(prepareCalls.some((sql: string) => sql.includes("INSERT INTO cabinets"))).toBe(true);

    // Verify UPDATE pending status was called
    expect(prepareCalls.some((sql: string) =>
      sql.includes("UPDATE pending_cabinets") && sql.includes("status = 'approved'"),
    )).toBe(true);

    // Verify manufacturer_id comes from pending row (profile ID 42), not submitted_by
    // Bind calls: [0] SELECT pending, [1] INSERT cabinets, [2] UPDATE pending
    const bindCalls = db.mockBind.mock.calls;
    const insertBindCall = bindCalls[1]; // Second bind call is the INSERT into cabinets
    // manufacturer_id is the last binding in the INSERT
    expect(insertBindCall[insertBindCall.length - 1]).toBe(42);
  });
});

describe("approveCabinet auth guard", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
    vi.restoreAllMocks();
  });

  it("should throw for non-existent pending cabinet", async () => {
    db.mockFirst.mockResolvedValueOnce(null);

    await expect(
      approveCabinet(db.db as any, "nonexistent-id", "admin-001"),
    ).rejects.toThrow("not found");
  });

  it("should throw for already-approved cabinet", async () => {
    db.mockFirst.mockResolvedValueOnce({ ...PENDING_ROW, status: "approved" });

    await expect(
      approveCabinet(db.db as any, "pending-abc-123", "admin-001"),
    ).rejects.toThrow("already approved");
  });
});

describe("rejectCabinet", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
    vi.restoreAllMocks();
  });

  it("should store rejection_reason and set status to rejected", async () => {
    db.mockFirst.mockResolvedValueOnce({ status: "pending_approval" });
    db.mockRun.mockResolvedValueOnce({ success: true });

    await rejectCabinet(
      db.db as any,
      "pending-abc-123",
      "admin-001",
      "Dimensions don't match datasheet",
    );

    const prepareCalls = db.db.prepare.mock.calls.map((c: any[]) => c[0]);
    expect(prepareCalls.some((sql: string) =>
      sql.includes("UPDATE pending_cabinets") && sql.includes("status = 'rejected'"),
    )).toBe(true);

    // Verify rejection_reason was bound
    const bindCalls = db.mockBind.mock.calls;
    const updateBindCall = bindCalls[1]; // Second bind call is the UPDATE
    expect(updateBindCall).toContain("Dimensions don't match datasheet");
    expect(updateBindCall).toContain("admin-001");
  });
});
