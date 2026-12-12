/**
 * Tests for manufacturer self-serve registration (EBATT-041 Sprint 1).
 * Covers: registration queries, email templates, Zod schemas, route behavior.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  checkExistingRegistration,
  registerManufacturer,
  verifyRegistrationEmail,
  getPendingRegistrations,
  approveRegistration,
  rejectRegistration,
  getManufacturerUser,
} from "@/lib/manufacturer-auth/registration-queries";
import {
  generateRegistrationVerificationHTML,
  generateAdminRegistrationNotificationHTML,
  generateRegistrationApprovalHTML,
  generateRegistrationRejectionHTML,
} from "@/lib/manufacturer-auth/registration-emails";
import {
  manufacturerRegistrationSchema,
  adminRejectRegistrationSchema,
} from "@/lib/quotes/schemas";

// --- D1 mock helpers (same pattern as manufacturer-auth.test.ts) ---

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
  companyName: "Acme Batteries",
  country: "Germany",
  websiteUrl: "https://acme-batteries.com",
  email: "sales@acme-batteries.com",
  firstName: "Hans",
  lastName: "Mueller",
  chemistriesOffered: ["VRLA", "LiFePO4"] as ("VRLA" | "LiFePO4")[],
  regionsServed: ["europe", "middle_east"] as ("europe" | "middle_east")[],
};

// --- Schema validation tests ---

describe("manufacturerRegistrationSchema", () => {
  it("should accept valid registration input", () => {
    const result = manufacturerRegistrationSchema.safeParse(VALID_REGISTRATION);
    expect(result.success).toBe(true);
  });

  it("should reject missing required fields", () => {
    const result = manufacturerRegistrationSchema.safeParse({
      companyName: "Acme",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid email", () => {
    const result = manufacturerRegistrationSchema.safeParse({
      ...VALID_REGISTRATION,
      email: "not-an-email",
    });
    expect(result.success).toBe(false);
  });

  it("should accept empty websiteUrl", () => {
    const result = manufacturerRegistrationSchema.safeParse({
      ...VALID_REGISTRATION,
      websiteUrl: "",
    });
    expect(result.success).toBe(true);
  });

  it("should reject invalid websiteUrl", () => {
    const result = manufacturerRegistrationSchema.safeParse({
      ...VALID_REGISTRATION,
      websiteUrl: "not-a-url",
    });
    expect(result.success).toBe(false);
  });

  it("should default chemistriesOffered to empty array", () => {
    const input = { ...VALID_REGISTRATION };
    delete (input as Record<string, unknown>).chemistriesOffered;
    const result = manufacturerRegistrationSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.chemistriesOffered).toEqual([]);
    }
  });

  it("should default regionsServed to empty array", () => {
    const input = { ...VALID_REGISTRATION };
    delete (input as Record<string, unknown>).regionsServed;
    const result = manufacturerRegistrationSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.regionsServed).toEqual([]);
    }
  });
});

describe("adminRejectRegistrationSchema", () => {
  it("should accept empty object", () => {
    const result = adminRejectRegistrationSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("should accept reason string", () => {
    const result = adminRejectRegistrationSchema.safeParse({
      reason: "Company does not meet requirements",
    });
    expect(result.success).toBe(true);
  });
});

// --- Query layer tests ---

describe("checkExistingRegistration", () => {
  it("should detect existing email", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst
      .mockResolvedValueOnce({ id: "existing-user-id" }) // email exists
      .mockResolvedValueOnce(null); // company does not exist

    const result = await checkExistingRegistration(
      db as any,
      "sales@acme.com",
      "New Company",
    );

    expect(result.emailExists).toBe(true);
    expect(result.companyExists).toBe(false);
  });

  it("should detect existing company name", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst
      .mockResolvedValueOnce(null) // email does not exist
      .mockResolvedValueOnce({ id: 42 }); // company exists

    const result = await checkExistingRegistration(
      db as any,
      "new@company.com",
      "EverExceed",
    );

    expect(result.emailExists).toBe(false);
    expect(result.companyExists).toBe(true);
  });

  it("should return false for both when no conflicts", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst
      .mockResolvedValueOnce(null) // email does not exist
      .mockResolvedValueOnce(null); // company does not exist

    const result = await checkExistingRegistration(
      db as any,
      "new@company.com",
      "Brand New Corp",
    );

    expect(result.emailExists).toBe(false);
    expect(result.companyExists).toBe(false);
  });
});

describe("registerManufacturer", () => {
  it("should INSERT into 3 tables and return userId + token", async () => {
    const { db, mockRun } = createMockDb();
    mockRun
      .mockResolvedValueOnce({ meta: { last_row_id: 5, changes: 1 } }) // manufacturers INSERT
      .mockResolvedValueOnce({ meta: { last_row_id: 3, changes: 1 } }) // manufacturer_profiles INSERT
      .mockResolvedValueOnce({ meta: { last_row_id: 0, changes: 1 } }); // manufacturer_users INSERT

    const result = await registerManufacturer(db as any, VALID_REGISTRATION);

    expect(result.userId).toBeDefined();
    expect(result.userId.length).toBe(36); // UUID format
    expect(result.verificationToken).toBeDefined();
    expect(result.verificationToken.length).toBe(64); // 32 bytes hex
    expect(db.prepare).toHaveBeenCalledTimes(3);
  });
});

describe("verifyRegistrationEmail", () => {
  it("should verify valid token and return user data", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValueOnce({
      id: "user-123",
      email: "sales@acme.com",
      first_name: "Hans",
    });
    mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    const result = await verifyRegistrationEmail(db as any, "valid-token");

    expect(result).not.toBeNull();
    expect(result?.userId).toBe("user-123");
    expect(result?.email).toBe("sales@acme.com");
    expect(result?.firstName).toBe("Hans");
  });

  it("should return null for expired/invalid token", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const result = await verifyRegistrationEmail(db as any, "expired-token");

    expect(result).toBeNull();
  });

  it("should clear token after verification (single-use)", async () => {
    const { db, mockFirst, mockRun, mockBind } = createMockDb();
    mockFirst.mockResolvedValueOnce({
      id: "user-123",
      email: "sales@acme.com",
      first_name: null,
    });
    mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    await verifyRegistrationEmail(db as any, "valid-token");

    // Second prepare call should be the UPDATE to clear the token
    expect(db.prepare).toHaveBeenCalledTimes(2);
    const updateSql = db.prepare.mock.calls[1][0] as string;
    expect(updateSql).toContain("verification_token = NULL");
    expect(updateSql).toContain("email_verified = 1");
  });
});

describe("getPendingRegistrations", () => {
  it("should return email-verified pending registrations", async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 1,
          manufacturer_id: 5,
          company_name: "Acme Batteries",
          email: "sales@acme.com",
          first_name: "Hans",
          last_name: "Mueller",
          chemistries_offered: '["VRLA"]',
          regions_served: '["europe"]',
          registered_at: 1709600000,
          email_verified: 1,
        },
      ],
    });

    const result = await getPendingRegistrations(db as any);

    expect(result).toHaveLength(1);
    expect(result[0].companyName).toBe("Acme Batteries");
    expect(result[0].emailVerified).toBe(true);
    expect(result[0].manufacturerId).toBe(5);
  });

  it("should return empty array when no pending registrations", async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({ results: [] });

    const result = await getPendingRegistrations(db as any);

    expect(result).toEqual([]);
  });
});

describe("approveRegistration", () => {
  it("should update profile_status to active in one guarded batch", async () => {
    const { db } = createMockDb();
    db.batch.mockResolvedValueOnce([{ meta: { changes: 1 } }]);

    const result = await approveRegistration(db as any, 5);

    expect(result.changes).toBe(1);
    expect(db.batch).toHaveBeenCalledTimes(1);
    expect(db.prepare).toHaveBeenCalledTimes(4);
    const sql = db.prepare.mock.calls.map((call) => call[0] as string);
    expect(sql[0]).toContain("profile_status = 'active'");
    expect(sql[0]).toContain("profile_status = 'pending'"); // WHERE guard
    expect(sql[2]).toContain("INSERT OR IGNORE INTO organisations");
    expect(sql[3]).toContain("org_id IS NULL");
  });

  it("should return 0 changes for non-pending manufacturer", async () => {
    const { db } = createMockDb();
    db.batch.mockResolvedValueOnce([{ meta: { changes: 0 } }]);

    const result = await approveRegistration(db as any, 999);

    expect(result.changes).toBe(0);
  });
});

describe("rejectRegistration", () => {
  it("should update profile_status to suspended with reason", async () => {
    const { db, mockRun } = createMockDb();
    mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    const result = await rejectRegistration(db as any, 5, "Not a battery manufacturer");

    expect(result.changes).toBe(1);
    const sql = db.prepare.mock.calls[0][0] as string;
    expect(sql).toContain("profile_status = 'suspended'");
    expect(sql).toContain("notes = ?");
  });

  it("should work without reason", async () => {
    const { db, mockRun } = createMockDb();
    mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    const result = await rejectRegistration(db as any, 5);

    expect(result.changes).toBe(1);
  });
});

describe("getManufacturerUser", () => {
  it("should return admin user with company name", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({
      id: "user-abc",
      email: "admin@acme.com",
      first_name: "Hans",
      company_name: "Acme Batteries",
    });

    const result = await getManufacturerUser(db as any, 5);

    expect(result).not.toBeNull();
    expect(result?.email).toBe("admin@acme.com");
    expect(result?.companyName).toBe("Acme Batteries");
  });

  it("should return null when no admin user found", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const result = await getManufacturerUser(db as any, 999);

    expect(result).toBeNull();
  });
});

// --- Email template tests ---

describe("generateRegistrationVerificationHTML", () => {
  it("should produce valid HTML with verify URL", () => {
    const html = generateRegistrationVerificationHTML(
      "https://ebatt.ai/api/v1/manufacturer/auth/verify-registration?token=abc123",
      "Acme Batteries",
    );

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Acme Batteries");
    expect(html).toContain("verify-registration?token=abc123");
    expect(html).toContain("Verify Email Address");
    expect(html).toContain("expires in 1 hour");
  });

  it("should escape HTML in company name", () => {
    const html = generateRegistrationVerificationHTML(
      "https://ebatt.ai/verify",
      '<script>alert("xss")</script>',
    );

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("generateAdminRegistrationNotificationHTML", () => {
  it("should include company details", () => {
    const html = generateAdminRegistrationNotificationHTML(
      "Acme Batteries",
      "sales@acme.com",
      ["VRLA", "LiFePO4"],
    );

    expect(html).toContain("Acme Batteries");
    expect(html).toContain("sales@acme.com");
    expect(html).toContain("VRLA, LiFePO4");
    expect(html).toContain("admin-13");
  });

  it("should show 'None specified' for empty chemistries", () => {
    const html = generateAdminRegistrationNotificationHTML(
      "No Chem Corp",
      "info@nochem.com",
      [],
    );

    expect(html).toContain("None specified");
  });
});

describe("generateRegistrationApprovalHTML", () => {
  it("should include magic link URL", () => {
    const html = generateRegistrationApprovalHTML(
      "Acme Batteries",
      "https://ebatt.ai/api/v1/manufacturer/auth/verify?token=magic123",
    );

    expect(html).toContain("Acme Batteries");
    expect(html).toContain("verify?token=magic123");
    expect(html).toContain("Registration Approved!");
    expect(html).toContain("Access Manufacturer Portal");
  });
});

describe("generateRegistrationRejectionHTML", () => {
  it("should include rejection reason when provided", () => {
    const html = generateRegistrationRejectionHTML(
      "Bad Corp",
      "Company not verified",
    );

    expect(html).toContain("Bad Corp");
    expect(html).toContain("Company not verified");
    expect(html).toContain("Reason");
  });

  it("should omit reason block when no reason given", () => {
    const html = generateRegistrationRejectionHTML("Rejected Corp");

    expect(html).toContain("Rejected Corp");
    expect(html).not.toContain("Reason");
  });

  it("should include contact email", () => {
    const html = generateRegistrationRejectionHTML("Corp", "Some reason");

    expect(html).toContain("hello@ebatt.ai");
  });
});
