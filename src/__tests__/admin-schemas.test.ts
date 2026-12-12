/**
 * Tests for admin Zod validation schemas (EBATT-015 Sprint 2).
 * Covers: listUsersQuerySchema coercion/defaults, updateRoleSchema validation.
 */
import { describe, it, expect } from "vitest";
import { listUsersQuerySchema, updateRoleSchema } from "@/lib/admin/schemas";

describe("listUsersQuerySchema", () => {
  it("should apply default page=1 and pageSize=20", () => {
    const result = listUsersQuerySchema.parse({});
    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(20);
  });

  it("should coerce string page and pageSize to numbers", () => {
    const result = listUsersQuerySchema.parse({ page: "3", pageSize: "50" });
    expect(result.page).toBe(3);
    expect(result.pageSize).toBe(50);
  });

  it("should accept valid numeric inputs", () => {
    const result = listUsersQuerySchema.parse({ page: 2, pageSize: 10 });
    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(10);
  });

  it("should reject page less than 1", () => {
    const result = listUsersQuerySchema.safeParse({ page: 0 });
    expect(result.success).toBe(false);
  });

  it("should reject pageSize greater than 100", () => {
    const result = listUsersQuerySchema.safeParse({ pageSize: 101 });
    expect(result.success).toBe(false);
  });

  it("should reject non-integer page", () => {
    const result = listUsersQuerySchema.safeParse({ page: 1.5 });
    expect(result.success).toBe(false);
  });
});

describe("updateRoleSchema", () => {
  it("should accept 'user' role", () => {
    const result = updateRoleSchema.parse({ role: "user" });
    expect(result.role).toBe("user");
  });

  it("should accept 'admin' role", () => {
    const result = updateRoleSchema.parse({ role: "admin" });
    expect(result.role).toBe("admin");
  });

  it("should accept 'super_admin' role", () => {
    const result = updateRoleSchema.parse({ role: "super_admin" });
    expect(result.role).toBe("super_admin");
  });

  it("should accept 'expert' role (EBATT-288)", () => {
    const result = updateRoleSchema.parse({ role: "expert" });
    expect(result.role).toBe("expert");
  });

  it("should reject invalid role", () => {
    const result = updateRoleSchema.safeParse({ role: "moderator" });
    expect(result.success).toBe(false);
  });

  it("should reject empty role", () => {
    const result = updateRoleSchema.safeParse({ role: "" });
    expect(result.success).toBe(false);
  });

  it("should reject missing role field", () => {
    const result = updateRoleSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});
