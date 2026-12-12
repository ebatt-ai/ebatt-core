/**
 * Tests for pre-approval login guard (EBATT-041 Sprint 3).
 * Verifies: registration sets 'pending', approval activates, rejection suspends,
 * existing magic link gates block pending/suspended accounts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  registerManufacturer,
  verifyRegistrationEmail,
  approveRegistration,
  rejectRegistration,
} from "@/lib/manufacturer-auth/registration-queries";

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

const VALID_REGISTRATION = {
  companyName: "Test Batteries GmbH",
  country: "Germany",
  websiteUrl: "https://test-batteries.com",
  email: "contact@test-batteries.com",
  firstName: "Anna",
  lastName: "Schmidt",
  chemistriesOffered: ["VRLA", "LiFePO4"] as ("VRLA" | "LiFePO4")[],
  regionsServed: ["europe", "north_america"] as (
    | "europe"
    | "north_america"
  )[],
};

describe("Pre-approval login guard (EBATT-041 Sprint 3)", () => {
  describe("Phase 1: Registration sets pending account_status", () => {
    it("should INSERT manufacturer_users with account_status = 'pending'", async () => {
      const { db, mockRun } = createMockDb();

      // Step 1 (manufacturers INSERT) returns a last_row_id
      mockRun.mockResolvedValueOnce({
        meta: { last_row_id: 42, changes: 1 },
      });
      // Step 2 (manufacturer_profiles INSERT)
      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });
      // Step 3 (manufacturer_users INSERT)
      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

      await registerManufacturer(
        db as unknown as D1Database,
        VALID_REGISTRATION,
      );

      // Third prepare call is the manufacturer_users INSERT
      const thirdCall = db.prepare.mock.calls[2][0] as string;
      expect(thirdCall).toContain("INSERT INTO manufacturer_users");
      expect(thirdCall).toContain("'pending'");
      expect(thirdCall).not.toContain("'active'");
    });

    it("should NOT set account_status to 'active' on registration", async () => {
      const { db, mockRun, mockBind } = createMockDb();

      mockRun.mockResolvedValueOnce({
        meta: { last_row_id: 1, changes: 1 },
      });
      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });
      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

      await registerManufacturer(
        db as unknown as D1Database,
        VALID_REGISTRATION,
      );

      // Verify the SQL for the manufacturer_users INSERT does not contain 'active'
      const allSql = db.prepare.mock.calls.map(
        (c: unknown[]) => c[0] as string,
      );
      const userInsertSql = allSql.find(
        (s: string) =>
          s.includes("INSERT INTO manufacturer_users") &&
          s.includes("account_status"),
      );
      expect(userInsertSql).toBeDefined();
      expect(userInsertSql).toContain("'pending'");
    });
  });

  describe("Phase 2: Approval activates account_status", () => {
    it("should UPDATE manufacturer_users account_status to 'active' on approval", async () => {
      const { db } = createMockDb();

      // The single batch's first statement (profile UPDATE) matched a pending row.
      db.batch.mockResolvedValueOnce([{ meta: { changes: 1 } }]);

      const result = await approveRegistration(
        db as unknown as D1Database,
        42,
      );

      expect(result.changes).toBe(1);
      // Four statements prepared (profile, users, org insert, org link) in one batch.
      expect(db.batch).toHaveBeenCalledTimes(1);
      expect(db.prepare).toHaveBeenCalledTimes(4);

      const secondSql = db.prepare.mock.calls[1][0] as string;
      expect(secondSql).toContain("UPDATE manufacturer_users");
      expect(secondSql).toContain("account_status = 'active'");
      expect(secondSql).toContain("updated_at = ?1");
    });

    it("should prepare the same four guarded statements and report 0 changes when the profile was not pending", async () => {
      const { db } = createMockDb();

      // Profile UPDATE returns 0 changes (not pending).
      db.batch.mockResolvedValueOnce([{ meta: { changes: 0 } }]);

      const result = await approveRegistration(
        db as unknown as D1Database,
        42,
      );

      expect(result.changes).toBe(0);
      // The guard moved into SQL, so the batch always carries four statements.
      expect(db.batch).toHaveBeenCalledTimes(1);
      expect(db.prepare).toHaveBeenCalledTimes(4);
    });

    it("should pass manufacturerId to manufacturer_users UPDATE", async () => {
      const { db, mockBind } = createMockDb();

      db.batch.mockResolvedValueOnce([{ meta: { changes: 1 } }]);

      await approveRegistration(db as unknown as D1Database, 99);

      // Second bind call is for the manufacturer_users UPDATE
      const secondBindArgs = mockBind.mock.calls[1];
      expect(secondBindArgs).toContain(99);
    });
  });

  describe("Phase 3: Rejection suspends account_status", () => {
    it("should UPDATE manufacturer_users account_status to 'suspended' on rejection", async () => {
      const { db, mockRun } = createMockDb();

      // Profile UPDATE succeeds
      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });
      // User account UPDATE succeeds
      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

      const result = await rejectRegistration(
        db as unknown as D1Database,
        42,
        "Not a real manufacturer",
      );

      expect(result.changes).toBe(1);
      expect(db.prepare).toHaveBeenCalledTimes(2);

      const secondSql = db.prepare.mock.calls[1][0] as string;
      expect(secondSql).toContain("UPDATE manufacturer_users");
      expect(secondSql).toContain("account_status = 'suspended'");
    });

    it("should NOT update manufacturer_users if profile was not pending", async () => {
      const { db, mockRun } = createMockDb();

      // Profile UPDATE returns 0 changes (not pending)
      mockRun.mockResolvedValueOnce({ meta: { changes: 0 } });

      const result = await rejectRegistration(
        db as unknown as D1Database,
        42,
      );

      expect(result.changes).toBe(0);
      expect(db.prepare).toHaveBeenCalledTimes(1);
    });

    it("should pass manufacturerId to manufacturer_users UPDATE on rejection", async () => {
      const { db, mockRun, mockBind } = createMockDb();

      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });
      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

      await rejectRegistration(db as unknown as D1Database, 77);

      const secondBindArgs = mockBind.mock.calls[1];
      expect(secondBindArgs).toContain(77);
    });

    it("should reject without reason (optional parameter)", async () => {
      const { db, mockRun } = createMockDb();

      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });
      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

      const result = await rejectRegistration(
        db as unknown as D1Database,
        42,
      );

      expect(result.changes).toBe(1);
      expect(db.prepare).toHaveBeenCalledTimes(2);
    });
  });

  describe("Email verification independence from account_status", () => {
    it("should verify registration email regardless of account_status", async () => {
      const { db, mockFirst, mockRun } = createMockDb();

      // Token lookup succeeds (does not check account_status)
      mockFirst.mockResolvedValueOnce({
        id: "user-1",
        email: "test@example.com",
        first_name: "Test",
      });
      // Token clear UPDATE
      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

      const result = await verifyRegistrationEmail(
        db as unknown as D1Database,
        "valid-token-hex",
      );

      expect(result).not.toBeNull();
      expect(result?.email).toBe("test@example.com");

      // Verify SQL does NOT contain account_status check
      const verifySql = db.prepare.mock.calls[0][0] as string;
      expect(verifySql).not.toContain("account_status");
    });

    it("should return null for expired token", async () => {
      const { db, mockFirst } = createMockDb();

      mockFirst.mockResolvedValueOnce(null);

      const result = await verifyRegistrationEmail(
        db as unknown as D1Database,
        "expired-token",
      );

      expect(result).toBeNull();
    });
  });

  describe("SQL correctness", () => {
    it("registration SQL should have 'pending' in the VALUES clause", async () => {
      const { db, mockRun } = createMockDb();

      mockRun.mockResolvedValueOnce({
        meta: { last_row_id: 1, changes: 1 },
      });
      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });
      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

      await registerManufacturer(
        db as unknown as D1Database,
        VALID_REGISTRATION,
      );

      // manufacturer_users INSERT is the 3rd prepare call
      const sql = db.prepare.mock.calls[2][0] as string;
      // The VALUES clause should have 'pending' as the account_status literal
      const valuesMatch = sql.match(/VALUES[\s\S]*?\([^)]+\)/);
      expect(valuesMatch).not.toBeNull();
      expect(valuesMatch![0]).toContain("'pending'");
    });

    it("approval should prepare the four statements in the documented order", async () => {
      const { db } = createMockDb();

      db.batch.mockResolvedValueOnce([{ meta: { changes: 1 } }]);

      await approveRegistration(db as unknown as D1Database, 10);

      const sql = db.prepare.mock.calls.map((call) => call[0] as string);

      expect(sql[0]).toContain("UPDATE manufacturer_profiles");
      expect(sql[0]).toContain("profile_status = 'active'");
      expect(sql[0]).toContain("profile_status = 'pending'");
      expect(sql[1]).toContain("UPDATE manufacturer_users");
      expect(sql[1]).toContain("account_status = 'active'");
      expect(sql[1]).toContain("updated_at = ?1");
      expect(sql[2]).toContain("INSERT OR IGNORE INTO organisations");
      expect(sql[3]).toContain("UPDATE manufacturers");
      expect(sql[3]).toContain("org_id IS NULL");
    });

    it("rejection should update both tables in correct order", async () => {
      const { db, mockRun } = createMockDb();

      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });
      mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

      await rejectRegistration(db as unknown as D1Database, 10, "Spam");

      const firstSql = db.prepare.mock.calls[0][0] as string;
      const secondSql = db.prepare.mock.calls[1][0] as string;

      expect(firstSql).toContain("UPDATE manufacturer_profiles");
      expect(firstSql).toContain("profile_status = 'suspended'");
      expect(secondSql).toContain("UPDATE manufacturer_users");
      expect(secondSql).toContain("account_status = 'suspended'");
    });
  });
});
