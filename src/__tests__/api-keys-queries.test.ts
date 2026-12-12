/**
 * Tests for API key D1 query functions (EBATT-030).
 * Uses mock D1Database following established project patterns.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import {
  createApiKey,
  getApiKeyByHash,
  listApiKeysByUser,
  getApiKeyById,
  updateLastUsed,
  revokeApiKey,
  mapRateLimitTier,
} from "@/lib/api-keys/queries";
import type { D1Database } from "@/lib/cloudflare-types";

function createMockDb(overrides?: {
  firstResult?: unknown;
  allResults?: unknown[];
  runMeta?: { changes: number };
}): D1Database {
  const mockStmt = {
    bind: vi.fn().mockReturnThis(),
    first: vi.fn().mockResolvedValue(overrides?.firstResult ?? null),
    all: vi.fn().mockResolvedValue({
      results: overrides?.allResults ?? [],
      success: true,
      meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
    }),
    run: vi.fn().mockResolvedValue({
      success: true,
      meta: {
        duration: 1,
        size_after: 0,
        rows_read: 0,
        rows_written: 0,
        last_row_id: 0,
        changes: overrides?.runMeta?.changes ?? 0,
      },
    }),
    raw: vi.fn().mockResolvedValue([]),
  };

  return {
    prepare: vi.fn().mockReturnValue(mockStmt),
    dump: vi.fn(),
    batch: vi.fn(),
    exec: vi.fn(),
  } as unknown as D1Database;
}

const MOCK_KEY_ROW = {
  id: "ak_test123456ab",
  key_hash: "abc123hash",
  key_prefix: "ek_live_AbCdEfGh",
  tenant_id: "ebatt",
  user_id: "user-123",
  name: "Test Key",
  permissions: "calculate,batteries:read",
  rate_limit_tier: "standard",
  created_at: "2026-02-25 12:00:00",
  last_used_at: null,
  revoked_at: null,
};

const MOCK_KEY_WITH_USER = {
  ...MOCK_KEY_ROW,
  user_email: "test@example.com",
  user_role: "user",
  user_tenant_id: "ebatt",
};

describe("API Key Queries", () => {
  describe("createApiKey", () => {
    it("should call INSERT with correct params and return row", async () => {
      const db = createMockDb({ firstResult: MOCK_KEY_ROW });
      const result = await createApiKey(db, {
        id: "ak_test123456ab",
        keyHash: "abc123hash",
        keyPrefix: "ek_live_AbCdEfGh",
        tenantId: "ebatt",
        userId: "user-123",
        name: "Test Key",
        permissions: "calculate,batteries:read",
      });

      expect(db.prepare).toHaveBeenCalledOnce();
      expect(result.id).toBe("ak_test123456ab");
      expect(result.name).toBe("Test Key");
    });

    it("should throw when INSERT returns null", async () => {
      const db = createMockDb({ firstResult: null });
      await expect(
        createApiKey(db, {
          id: "ak_fail",
          keyHash: "hash",
          keyPrefix: "ek_live_prefix",
          tenantId: "ebatt",
          userId: "user-1",
          name: "Fail Key",
          permissions: "calculate",
        }),
      ).rejects.toThrow("Failed to create API key");
    });
  });

  describe("getApiKeyByHash", () => {
    it("should return key with user data when found", async () => {
      const db = createMockDb({ firstResult: MOCK_KEY_WITH_USER });
      const result = await getApiKeyByHash(db, "abc123hash");
      expect(result).not.toBeNull();
      expect(result?.user_email).toBe("test@example.com");
      expect(result?.user_role).toBe("user");
    });

    it("should select and return the key owner's home tenant (EBATT-647)", async () => {
      const db = createMockDb({ firstResult: MOCK_KEY_WITH_USER });
      const result = await getApiKeyByHash(db, "abc123hash");

      const sql = (db.prepare as Mock).mock.calls[0][0] as string;
      expect(sql).toContain("u.tenant_id AS user_tenant_id");
      expect(result?.user_tenant_id).toBe("ebatt");
    });

    it("should return null when no key matches hash", async () => {
      const db = createMockDb({ firstResult: null });
      const result = await getApiKeyByHash(db, "nonexistent");
      expect(result).toBeNull();
    });
  });

  describe("listApiKeysByUser", () => {
    it("should return paginated keys and total count", async () => {
      const db = createMockDb({
        firstResult: { total: 2 },
        allResults: [MOCK_KEY_ROW, { ...MOCK_KEY_ROW, id: "ak_second" }],
      });
      const result = await listApiKeysByUser(db, "user-123", "ebatt", 1, 20);
      expect(result.total).toBe(2);
      expect(result.keys).toHaveLength(2);
    });

    it("should return empty when user has no keys", async () => {
      const db = createMockDb({ firstResult: { total: 0 }, allResults: [] });
      const result = await listApiKeysByUser(db, "user-999", "ebatt", 1, 20);
      expect(result.total).toBe(0);
      expect(result.keys).toHaveLength(0);
    });
  });

  describe("getApiKeyById", () => {
    it("should return key when found for owner", async () => {
      const db = createMockDb({ firstResult: MOCK_KEY_ROW });
      const result = await getApiKeyById(db, "ak_test123456ab", "user-123");
      expect(result).not.toBeNull();
      expect(result?.id).toBe("ak_test123456ab");
    });

    it("should return null when key not found or wrong owner", async () => {
      const db = createMockDb({ firstResult: null });
      const result = await getApiKeyById(db, "ak_test123456ab", "wrong-user");
      expect(result).toBeNull();
    });
  });

  describe("updateLastUsed", () => {
    it("should call UPDATE with key ID", async () => {
      const db = createMockDb();
      await updateLastUsed(db, "ak_test123456ab");
      expect(db.prepare).toHaveBeenCalledOnce();
    });
  });

  describe("revokeApiKey", () => {
    it("should return true when key is revoked (1 row changed)", async () => {
      const db = createMockDb({ runMeta: { changes: 1 } });
      const result = await revokeApiKey(db, "ak_test123456ab", "user-123");
      expect(result).toBe(true);
    });

    it("should return false when key not found or already revoked", async () => {
      const db = createMockDb({ runMeta: { changes: 0 } });
      const result = await revokeApiKey(db, "ak_nonexistent", "user-123");
      expect(result).toBe(false);
    });
  });

  describe("mapRateLimitTier", () => {
    it("should map standard to free", () => {
      expect(mapRateLimitTier("standard")).toBe("free");
    });

    it("should map known tiers correctly", () => {
      expect(mapRateLimitTier("basic")).toBe("basic");
      expect(mapRateLimitTier("pro")).toBe("pro");
      expect(mapRateLimitTier("enterprise")).toBe("enterprise");
    });

    it("should default unknown tiers to free", () => {
      expect(mapRateLimitTier("unknown")).toBe("free");
    });
  });
});
