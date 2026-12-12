/**
 * Unit tests for admin D1 query functions (EBATT-015 Sprint 2).
 * Covers: listUsers, getUserDetail, getUserCount, updateUserRole,
 * countSuperAdmins — all with tenant scoping.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  listUsers,
  getUserDetail,
  getUserCount,
  updateUserRole,
  countSuperAdmins,
} from "@/lib/admin/queries";

// --- Mock D1 helpers ---

function mockFirst<T>(value: T | null) {
  return { bind: vi.fn().mockReturnValue({ first: vi.fn().mockResolvedValue(value) }) };
}

function mockAll<T>(results: T[]) {
  return { bind: vi.fn().mockReturnValue({ all: vi.fn().mockResolvedValue({ results }) }) };
}

function mockRun(changes: number) {
  return { bind: vi.fn().mockReturnValue({ run: vi.fn().mockResolvedValue({ meta: { changes } }) }) };
}

function createMockDb() {
  const prepareImpl = vi.fn();
  return { prepare: prepareImpl } as unknown as import("@/lib/cloudflare-types").D1Database;
}

const TENANT_ID = "ebatt";

describe("getUserCount", () => {
  it("should return count of users in tenant", async () => {
    const db = createMockDb();
    (db.prepare as ReturnType<typeof vi.fn>).mockReturnValue(
      mockFirst({ count: 5 }).bind().first ? mockFirst({ count: 5 }) : undefined,
    );
    // Simpler: mock prepare to return the chain
    const mockBind = vi.fn().mockReturnValue({
      first: vi.fn().mockResolvedValue({ count: 5 }),
    });
    (db.prepare as ReturnType<typeof vi.fn>).mockReturnValue({ bind: mockBind });

    const count = await getUserCount(db, TENANT_ID);
    expect(count).toBe(5);
    expect(db.prepare).toHaveBeenCalledWith(expect.stringContaining("COUNT(*)"));
    expect(mockBind).toHaveBeenCalledWith(TENANT_ID);
  });

  it("should return 0 when no users exist", async () => {
    const db = createMockDb();
    const mockBind = vi.fn().mockReturnValue({
      first: vi.fn().mockResolvedValue(null),
    });
    (db.prepare as ReturnType<typeof vi.fn>).mockReturnValue({ bind: mockBind });

    const count = await getUserCount(db, TENANT_ID);
    expect(count).toBe(0);
  });
});

describe("listUsers", () => {
  it("should return paginated user list with correct fields", async () => {
    const db = createMockDb();
    const mockUsers = [
      {
        id: "usr-1",
        email: "alice@example.com",
        first_name: "Alice",
        last_name: "Smith",
        role: "admin",
        domain_type: "business",
        signup_date: "2026-01-15T10:00:00Z",
        last_login: "2026-02-20T08:00:00Z",
        account_status: "active",
      },
      {
        id: "usr-2",
        email: "bob@example.com",
        first_name: "Bob",
        last_name: null,
        role: "user",
        domain_type: "personal",
        signup_date: "2026-02-01T12:00:00Z",
        last_login: null,
        account_status: "active",
      },
    ];

    let callIndex = 0;
    (db.prepare as ReturnType<typeof vi.fn>).mockImplementation(() => {
      callIndex++;
      if (callIndex === 1) {
        // getUserCount call
        return { bind: vi.fn().mockReturnValue({ first: vi.fn().mockResolvedValue({ count: 2 }) }) };
      }
      // listUsers SELECT call
      return { bind: vi.fn().mockReturnValue({ all: vi.fn().mockResolvedValue({ results: mockUsers }) }) };
    });

    const result = await listUsers(db, TENANT_ID, 1, 20);

    expect(result.users).toHaveLength(2);
    expect(result.users[0].email).toBe("alice@example.com");
    expect(result.users[0].role).toBe("admin");
    expect(result.users[1].last_login).toBeNull();
    expect(result.pagination).toEqual({
      page: 1,
      pageSize: 20,
      total: 2,
      totalPages: 1,
    });
  });

  it("should calculate correct pagination for multiple pages", async () => {
    const db = createMockDb();
    let callIndex = 0;
    (db.prepare as ReturnType<typeof vi.fn>).mockImplementation(() => {
      callIndex++;
      if (callIndex === 1) {
        return { bind: vi.fn().mockReturnValue({ first: vi.fn().mockResolvedValue({ count: 45 }) }) };
      }
      return { bind: vi.fn().mockReturnValue({ all: vi.fn().mockResolvedValue({ results: [] }) }) };
    });

    const result = await listUsers(db, TENANT_ID, 2, 20);

    expect(result.pagination.total).toBe(45);
    expect(result.pagination.totalPages).toBe(3);
    expect(result.pagination.page).toBe(2);
  });

  it("should pass correct OFFSET for page 2", async () => {
    const db = createMockDb();
    const selectBind = vi.fn().mockReturnValue({ all: vi.fn().mockResolvedValue({ results: [] }) });
    let callIndex = 0;
    (db.prepare as ReturnType<typeof vi.fn>).mockImplementation(() => {
      callIndex++;
      if (callIndex === 1) {
        return { bind: vi.fn().mockReturnValue({ first: vi.fn().mockResolvedValue({ count: 50 }) }) };
      }
      return { bind: selectBind };
    });

    await listUsers(db, TENANT_ID, 3, 10);

    // page 3, pageSize 10 → offset = (3-1)*10 = 20
    expect(selectBind).toHaveBeenCalledWith(TENANT_ID, 10, 20);
  });

  it("should return empty users array when no results", async () => {
    const db = createMockDb();
    let callIndex = 0;
    (db.prepare as ReturnType<typeof vi.fn>).mockImplementation(() => {
      callIndex++;
      if (callIndex === 1) {
        return { bind: vi.fn().mockReturnValue({ first: vi.fn().mockResolvedValue({ count: 0 }) }) };
      }
      return { bind: vi.fn().mockReturnValue({ all: vi.fn().mockResolvedValue({ results: [] }) }) };
    });

    const result = await listUsers(db, TENANT_ID, 1, 20);
    expect(result.users).toEqual([]);
    expect(result.pagination.total).toBe(0);
  });
});

describe("getUserDetail", () => {
  it("should return full user detail with credit summary", async () => {
    const db = createMockDb();
    const userRow = {
      id: "usr-1",
      email: "alice@example.com",
      first_name: "Alice",
      last_name: "Smith",
      role: "admin",
      domain_type: "business",
      signup_date: "2026-01-15T10:00:00Z",
      last_login: "2026-02-20T08:00:00Z",
      account_status: "active",
      email_domain: "example.com",
      email_verified: true,
      company_name: "Acme Inc",
    };
    const creditRow = {
      credits_total: 10,
      credits_used: 3,
      credits_remaining: 7,
    };

    let callIndex = 0;
    (db.prepare as ReturnType<typeof vi.fn>).mockImplementation(() => {
      callIndex++;
      if (callIndex === 1) {
        return { bind: vi.fn().mockReturnValue({ first: vi.fn().mockResolvedValue(userRow) }) };
      }
      return { bind: vi.fn().mockReturnValue({ first: vi.fn().mockResolvedValue(creditRow) }) };
    });

    const result = await getUserDetail(db, "usr-1", TENANT_ID);

    expect(result).not.toBeNull();
    expect(result!.email).toBe("alice@example.com");
    expect(result!.company_name).toBe("Acme Inc");
    expect(result!.credits_total).toBe(10);
    expect(result!.credits_used).toBe(3);
    expect(result!.credits_remaining).toBe(7);
  });

  it("should return null for non-existent user", async () => {
    const db = createMockDb();
    (db.prepare as ReturnType<typeof vi.fn>).mockReturnValue({
      bind: vi.fn().mockReturnValue({ first: vi.fn().mockResolvedValue(null) }),
    });

    const result = await getUserDetail(db, "non-existent", TENANT_ID);
    expect(result).toBeNull();
  });

  it("should return null for cross-tenant user", async () => {
    const db = createMockDb();
    // User query returns null because tenant_id doesn't match
    (db.prepare as ReturnType<typeof vi.fn>).mockReturnValue({
      bind: vi.fn().mockReturnValue({ first: vi.fn().mockResolvedValue(null) }),
    });

    const result = await getUserDetail(db, "usr-1", "other-tenant");
    expect(result).toBeNull();
  });

  it("should return zero credits when no credit rows exist", async () => {
    const db = createMockDb();
    let callIndex = 0;
    (db.prepare as ReturnType<typeof vi.fn>).mockImplementation(() => {
      callIndex++;
      if (callIndex === 1) {
        return {
          bind: vi.fn().mockReturnValue({
            first: vi.fn().mockResolvedValue({
              id: "usr-1", email: "a@b.com", first_name: null, last_name: null,
              role: "user", domain_type: "business", signup_date: "2026-01-01",
              last_login: null, account_status: "active", email_domain: "b.com",
              email_verified: false, company_name: null,
            }),
          }),
        };
      }
      // credits query returns null
      return { bind: vi.fn().mockReturnValue({ first: vi.fn().mockResolvedValue(null) }) };
    });

    const result = await getUserDetail(db, "usr-1", TENANT_ID);
    expect(result!.credits_total).toBe(0);
    expect(result!.credits_used).toBe(0);
    expect(result!.credits_remaining).toBe(0);
  });
});

describe("updateUserRole", () => {
  it("should return changes=1 on successful update", async () => {
    const db = createMockDb();
    (db.prepare as ReturnType<typeof vi.fn>).mockReturnValue({
      bind: vi.fn().mockReturnValue({
        run: vi.fn().mockResolvedValue({ meta: { changes: 1 } }),
      }),
    });

    const result = await updateUserRole(db, "usr-1", "admin", TENANT_ID);
    expect(result.changes).toBe(1);
  });

  it("should return changes=0 when user not found", async () => {
    const db = createMockDb();
    (db.prepare as ReturnType<typeof vi.fn>).mockReturnValue({
      bind: vi.fn().mockReturnValue({
        run: vi.fn().mockResolvedValue({ meta: { changes: 0 } }),
      }),
    });

    const result = await updateUserRole(db, "non-existent", "admin", TENANT_ID);
    expect(result.changes).toBe(0);
  });

  it("should pass role and tenant_id as bind parameters", async () => {
    const db = createMockDb();
    const mockBind = vi.fn().mockReturnValue({
      run: vi.fn().mockResolvedValue({ meta: { changes: 1 } }),
    });
    (db.prepare as ReturnType<typeof vi.fn>).mockReturnValue({ bind: mockBind });

    await updateUserRole(db, "usr-1", "super_admin", TENANT_ID);

    expect(mockBind).toHaveBeenCalledWith(
      "super_admin",
      expect.any(String), // updated_at timestamp
      "usr-1",
      TENANT_ID,
    );
  });
});

describe("countSuperAdmins", () => {
  it("should return count of super_admins in tenant", async () => {
    const db = createMockDb();
    (db.prepare as ReturnType<typeof vi.fn>).mockReturnValue({
      bind: vi.fn().mockReturnValue({
        first: vi.fn().mockResolvedValue({ count: 2 }),
      }),
    });

    const count = await countSuperAdmins(db, TENANT_ID);
    expect(count).toBe(2);
  });

  it("should return 0 when no super_admins exist", async () => {
    const db = createMockDb();
    (db.prepare as ReturnType<typeof vi.fn>).mockReturnValue({
      bind: vi.fn().mockReturnValue({
        first: vi.fn().mockResolvedValue(null),
      }),
    });

    const count = await countSuperAdmins(db, TENANT_ID);
    expect(count).toBe(0);
  });
});
