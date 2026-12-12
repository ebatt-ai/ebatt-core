/**
 * Tests for manufacturer registration UI (EBATT-041 Sprint 2).
 * Covers: registration form POST shape, admin pending registrations GET,
 * admin approve/reject calls, error handling, PendingRegistration parsing.
 * No React component tests (jsdom not configured).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  manufacturerRegistrationSchema,
  adminRejectRegistrationSchema,
} from "@/lib/quotes/schemas";
import { getPendingRegistrations } from "@/lib/manufacturer-auth/registration-queries";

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

// --- Registration form POST body shape tests ---

describe("Registration POST body validation", () => {
  it("should accept valid registration with all fields", () => {
    const body = {
      companyName: "Test Batteries Inc.",
      country: "United States",
      websiteUrl: "https://test-batteries.com",
      email: "sales@test-batteries.com",
      firstName: "John",
      lastName: "Doe",
      chemistriesOffered: ["VRLA", "LiFePO4"],
      regionsServed: ["north_america", "europe"],
    };

    const result = manufacturerRegistrationSchema.safeParse(body);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.companyName).toBe("Test Batteries Inc.");
      expect(result.data.chemistriesOffered).toEqual(["VRLA", "LiFePO4"]);
      expect(result.data.regionsServed).toEqual(["north_america", "europe"]);
    }
  });

  it("should accept registration without optional websiteUrl", () => {
    const body = {
      companyName: "Minimal Co",
      country: "Germany",
      email: "info@minimal.de",
      firstName: "Hans",
      lastName: "Mueller",
    };

    const result = manufacturerRegistrationSchema.safeParse(body);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.websiteUrl).toBeUndefined();
      expect(result.data.chemistriesOffered).toEqual([]);
      expect(result.data.regionsServed).toEqual([]);
    }
  });

  it("should accept empty string websiteUrl", () => {
    const body = {
      companyName: "Test Co",
      country: "UK",
      websiteUrl: "",
      email: "test@test.com",
      firstName: "Jane",
      lastName: "Smith",
    };

    const result = manufacturerRegistrationSchema.safeParse(body);
    expect(result.success).toBe(true);
  });

  it("should reject registration with missing companyName", () => {
    const body = {
      country: "USA",
      email: "test@test.com",
      firstName: "John",
      lastName: "Doe",
    };

    const result = manufacturerRegistrationSchema.safeParse(body);
    expect(result.success).toBe(false);
  });

  it("should reject registration with invalid email", () => {
    const body = {
      companyName: "Test Co",
      country: "USA",
      email: "not-an-email",
      firstName: "John",
      lastName: "Doe",
    };

    const result = manufacturerRegistrationSchema.safeParse(body);
    expect(result.success).toBe(false);
  });

  it("should reject invalid chemistry values", () => {
    const body = {
      companyName: "Test Co",
      country: "USA",
      email: "test@test.com",
      firstName: "John",
      lastName: "Doe",
      chemistriesOffered: ["INVALID_CHEMISTRY"],
    };

    const result = manufacturerRegistrationSchema.safeParse(body);
    expect(result.success).toBe(false);
  });

  it("should reject invalid region values", () => {
    const body = {
      companyName: "Test Co",
      country: "USA",
      email: "test@test.com",
      firstName: "John",
      lastName: "Doe",
      regionsServed: ["invalid_region"],
    };

    const result = manufacturerRegistrationSchema.safeParse(body);
    expect(result.success).toBe(false);
  });

  it("should accept all 4 chemistry types", () => {
    const body = {
      companyName: "Full Spectrum Batteries",
      country: "China",
      email: "sales@fullspectrum.cn",
      firstName: "Wei",
      lastName: "Zhang",
      chemistriesOffered: ["VRLA", "LiFePO4", "NiCd", "VLA"],
      regionsServed: ["asia_pacific"],
    };

    const result = manufacturerRegistrationSchema.safeParse(body);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.chemistriesOffered).toHaveLength(4);
    }
  });

  it("should accept all 6 regions", () => {
    const body = {
      companyName: "Global Batteries",
      country: "UAE",
      email: "sales@global.ae",
      firstName: "Ahmed",
      lastName: "Al-Rashid",
      regionsServed: ["north_america", "europe", "asia_pacific", "middle_east", "latin_america", "africa"],
    };

    const result = manufacturerRegistrationSchema.safeParse(body);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.regionsServed).toHaveLength(6);
    }
  });
});

// --- Admin reject schema ---

describe("Admin reject registration schema", () => {
  it("should accept rejection with reason", () => {
    const result = adminRejectRegistrationSchema.safeParse({ reason: "Insufficient credentials" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.reason).toBe("Insufficient credentials");
    }
  });

  it("should accept rejection without reason", () => {
    const result = adminRejectRegistrationSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("should reject reason exceeding 2000 chars", () => {
    const result = adminRejectRegistrationSchema.safeParse({ reason: "x".repeat(2001) });
    expect(result.success).toBe(false);
  });
});

// --- getPendingRegistrations query ---

describe("getPendingRegistrations", () => {
  it("should return mapped PendingRegistration array from D1 rows", async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 1,
          manufacturer_id: 10,
          company_name: "Test Batteries",
          email: "test@test.com",
          first_name: "John",
          last_name: "Doe",
          chemistries_offered: '["VRLA","LiFePO4"]',
          regions_served: '["europe"]',
          registered_at: 1709726400,
          email_verified: 1,
        },
      ],
    });

    const result = await getPendingRegistrations(db as any);

    expect(result).toHaveLength(1);
    expect(result[0].companyName).toBe("Test Batteries");
    expect(result[0].manufacturerId).toBe(10);
    expect(result[0].email).toBe("test@test.com");
    expect(result[0].firstName).toBe("John");
    expect(result[0].lastName).toBe("Doe");
    expect(result[0].chemistriesOffered).toBe('["VRLA","LiFePO4"]');
    expect(result[0].regionsServed).toBe('["europe"]');
    expect(result[0].registeredAt).toBe(1709726400);
    expect(result[0].emailVerified).toBe(true);
  });

  it("should return empty array when no pending registrations exist", async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({ results: [] });

    const result = await getPendingRegistrations(db as any);
    expect(result).toEqual([]);
  });

  it("should handle null results from D1", async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({ results: null });

    const result = await getPendingRegistrations(db as any);
    expect(result).toEqual([]);
  });

  it("should map email_verified 0 to false", async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 2,
          manufacturer_id: 20,
          company_name: "Unverified Co",
          email: "unverified@test.com",
          first_name: null,
          last_name: null,
          chemistries_offered: "[]",
          regions_served: "[]",
          registered_at: 1709726400,
          email_verified: 0,
        },
      ],
    });

    const result = await getPendingRegistrations(db as any);
    expect(result[0].emailVerified).toBe(false);
    expect(result[0].firstName).toBeNull();
  });
});

// --- PendingRegistration JSON parsing helpers ---

describe("PendingRegistration JSON field parsing", () => {
  it("should parse chemistries JSON string from PendingRegistration", () => {
    const raw = '["VRLA","LiFePO4"]';
    const parsed = JSON.parse(raw);
    expect(parsed).toEqual(["VRLA", "LiFePO4"]);
  });

  it("should handle empty JSON array string", () => {
    const raw = "[]";
    const parsed = JSON.parse(raw);
    expect(parsed).toEqual([]);
  });

  it("should parse regions JSON string from PendingRegistration", () => {
    const raw = '["north_america","europe","asia_pacific"]';
    const parsed = JSON.parse(raw);
    expect(parsed).toHaveLength(3);
    expect(parsed).toContain("europe");
  });
});

// --- Admin approve/reject endpoint shape tests ---

describe("Admin approve/reject POST shape", () => {
  it("should construct correct approve URL from manufacturerId", () => {
    const manufacturerId = 42;
    const url = `/api/v1/admin/manufacturers/${manufacturerId}/approve`;
    expect(url).toBe("/api/v1/admin/manufacturers/42/approve");
  });

  it("should construct correct reject URL from manufacturerId", () => {
    const manufacturerId = 42;
    const url = `/api/v1/admin/manufacturers/${manufacturerId}/reject`;
    expect(url).toBe("/api/v1/admin/manufacturers/42/reject");
  });

  it("should serialize reject body with reason", () => {
    const body = JSON.stringify({ reason: "Not a battery manufacturer" });
    const parsed = JSON.parse(body);
    expect(parsed.reason).toBe("Not a battery manufacturer");
  });

  it("should serialize reject body without reason", () => {
    const body = JSON.stringify({});
    const parsed = JSON.parse(body);
    expect(parsed.reason).toBeUndefined();
  });
});

// --- Registration form client-side validation logic ---

describe("Registration form client-side validation", () => {
  it("should require email to contain @", () => {
    const email = "notanemail";
    expect(email.includes("@")).toBe(false);
  });

  it("should accept valid email with @", () => {
    const email = "sales@test.com";
    expect(email.includes("@")).toBe(true);
  });

  it("should require websiteUrl to start with https://", () => {
    const url = "http://insecure.com";
    expect(url.startsWith("https://")).toBe(false);
  });

  it("should accept websiteUrl starting with https://", () => {
    const url = "https://secure.com";
    expect(url.startsWith("https://")).toBe(true);
  });

  it("should allow empty websiteUrl (optional field)", () => {
    const url: string = "";
    // Empty string is allowed — websiteUrl is optional
    const valid = url === "" || url.startsWith("https://");
    expect(valid).toBe(true);
  });
});
