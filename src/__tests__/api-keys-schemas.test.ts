/**
 * Tests for API key Zod schemas (EBATT-030).
 */
import { describe, it, expect } from "vitest";
import {
  createApiKeySchema,
  listApiKeysSchema,
  VALID_PERMISSIONS,
  RATE_LIMIT_TIER_MAP,
  RATE_LIMITS,
} from "@/lib/api-keys/schemas";

describe("API Key Schemas", () => {
  describe("createApiKeySchema", () => {
    it("should accept valid input with name and permissions", () => {
      const result = createApiKeySchema.safeParse({
        name: "My Integration Key",
        permissions: ["calculate", "batteries:read"],
      });
      expect(result.success).toBe(true);
    });

    it("should default permissions to [calculate] when omitted", () => {
      const result = createApiKeySchema.safeParse({
        name: "Test Key",
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.permissions).toEqual(["calculate"]);
      }
    });

    it("should reject empty name", () => {
      const result = createApiKeySchema.safeParse({
        name: "",
        permissions: ["calculate"],
      });
      expect(result.success).toBe(false);
    });

    it("should reject name over 100 characters", () => {
      const result = createApiKeySchema.safeParse({
        name: "a".repeat(101),
        permissions: ["calculate"],
      });
      expect(result.success).toBe(false);
    });

    it("should reject invalid permissions", () => {
      const result = createApiKeySchema.safeParse({
        name: "Test",
        permissions: ["admin:all"],
      });
      expect(result.success).toBe(false);
    });

    it("should reject empty permissions array", () => {
      const result = createApiKeySchema.safeParse({
        name: "Test",
        permissions: [],
      });
      expect(result.success).toBe(false);
    });

    it("should accept all valid permission values", () => {
      const result = createApiKeySchema.safeParse({
        name: "Full Access",
        permissions: [...VALID_PERMISSIONS],
      });
      expect(result.success).toBe(true);
    });
  });

  describe("listApiKeysSchema", () => {
    it("should accept valid page and pageSize", () => {
      const result = listApiKeysSchema.safeParse({ page: 2, pageSize: 10 });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.page).toBe(2);
        expect(result.data.pageSize).toBe(10);
      }
    });

    it("should default to page 1, pageSize 20", () => {
      const result = listApiKeysSchema.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.page).toBe(1);
        expect(result.data.pageSize).toBe(20);
      }
    });

    it("should coerce string page to number", () => {
      const result = listApiKeysSchema.safeParse({ page: "3" });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.page).toBe(3);
      }
    });

    it("should reject page less than 1", () => {
      const result = listApiKeysSchema.safeParse({ page: 0 });
      expect(result.success).toBe(false);
    });

    it("should reject pageSize over 50", () => {
      const result = listApiKeysSchema.safeParse({ pageSize: 51 });
      expect(result.success).toBe(false);
    });
  });

  describe("constants", () => {
    it("should map standard to free tier", () => {
      expect(RATE_LIMIT_TIER_MAP.standard).toBe("free");
    });

    it("should have rate limits for all tiers", () => {
      expect(RATE_LIMITS.free).toBe(60);
      expect(RATE_LIMITS.basic).toBe(120);
      expect(RATE_LIMITS.pro).toBe(300);
      expect(RATE_LIMITS.enterprise).toBe(1000);
    });
  });
});
