/**
 * Tests for cache key hashing (EBATT-032: Performance).
 * Verifies short keys remain readable, long keys get SHA-256 hashed,
 * and getCached uses hashed keys for KV operations.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  generateCacheKey,
  ensureCacheKey,
  hashString,
  getCached,
} from "@/lib/ai/cache";

describe("generateCacheKey", () => {
  it("should produce deterministic keys for same params", () => {
    const key1 = generateCacheKey("test", { a: 1, b: "two" });
    const key2 = generateCacheKey("test", { b: "two", a: 1 });
    expect(key1).toBe(key2);
  });

  it("should exclude undefined params", () => {
    const key1 = generateCacheKey("test", { a: 1 });
    const key2 = generateCacheKey("test", { a: 1, b: undefined });
    expect(key1).toBe(key2);
  });

  it("should include ai:tool: prefix", () => {
    const key = generateCacheKey("myTool", { x: 1 });
    expect(key).toMatch(/^ai:tool:myTool:/);
  });
});

describe("hashString", () => {
  it("should produce deterministic hex output", async () => {
    const h1 = await hashString("hello world");
    const h2 = await hashString("hello world");
    expect(h1).toBe(h2);
  });

  it("should produce 64-char hex string (SHA-256)", async () => {
    const hash = await hashString("test input");
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("should produce different hashes for different inputs", async () => {
    const h1 = await hashString("input A");
    const h2 = await hashString("input B");
    expect(h1).not.toBe(h2);
  });
});

describe("ensureCacheKey", () => {
  it("should return original key for short params", async () => {
    const params = { a: 1 };
    const syncKey = generateCacheKey("short", params);
    const asyncKey = await ensureCacheKey("short", params);
    expect(asyncKey).toBe(syncKey);
  });

  it("should hash key when params produce long key", async () => {
    // Create params that produce a key longer than 400 bytes
    const bigArray = Array.from({ length: 50 }, (_, i) => ({
      name: `load-step-${i}`,
      duration: i * 60,
      current: i * 10 + 100,
    }));
    const params = { loads: bigArray, systemVoltage: 125 };

    const rawKey = generateCacheKey("calculateIEEE485", params);
    expect(rawKey.length).toBeGreaterThan(400);

    const hashedKey = await ensureCacheKey("calculateIEEE485", params);
    expect(hashedKey.length).toBeLessThanOrEqual(400);
    expect(hashedKey).toContain("ai:tool:calculateIEEE485:sha256:");
  });

  it("should produce deterministic hashed keys", async () => {
    const bigParams = {
      loads: Array.from({ length: 50 }, (_, i) => ({ v: i })),
    };

    const key1 = await ensureCacheKey("tool", bigParams);
    const key2 = await ensureCacheKey("tool", bigParams);
    expect(key1).toBe(key2);
  });
});

describe("getCached with long keys", () => {
  let mockKv: { get: ReturnType<typeof vi.fn>; put: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    mockKv = {
      get: vi.fn().mockResolvedValue(null),
      put: vi.fn().mockResolvedValue(undefined),
    };
  });

  it("should use original key for short keys", async () => {
    const shortKey = "ai:tool:test:short";
    const fetcher = vi.fn().mockResolvedValue({ result: "data" });

    await getCached(mockKv as unknown as KVNamespace, shortKey, 300, fetcher);

    expect(mockKv.get).toHaveBeenCalledWith(shortKey, "json");
    expect(mockKv.put).toHaveBeenCalledWith(
      shortKey,
      expect.any(String),
      { expirationTtl: 300 },
    );
  });

  it("should hash and use shortened key for long keys", async () => {
    const longKey = "ai:tool:calculateIEEE485:" + "x".repeat(500);
    expect(longKey.length).toBeGreaterThan(400);

    const fetcher = vi.fn().mockResolvedValue({ result: "data" });
    await getCached(mockKv as unknown as KVNamespace, longKey, 300, fetcher);

    // Should NOT use the original long key
    const usedKey = mockKv.get.mock.calls[0][0] as string;
    expect(usedKey.length).toBeLessThanOrEqual(400);
    expect(usedKey).toContain("sha256:");
  });

  it("should return cached value on hit with hashed key", async () => {
    const longKey = "ai:tool:calculateIEEE485:" + "y".repeat(500);
    mockKv.get.mockResolvedValue({ cached: true });

    const fetcher = vi.fn();
    const result = await getCached(
      mockKv as unknown as KVNamespace,
      longKey,
      300,
      fetcher,
    );

    expect(result).toEqual({ cached: true });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("should fall through to fetcher if KV unavailable", async () => {
    const fetcher = vi.fn().mockResolvedValue({ fresh: true });
    const result = await getCached(null, "ai:tool:test:key", 300, fetcher);

    expect(result).toEqual({ fresh: true });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});

// Import KVNamespace type for cast
import type { KVNamespace } from "@/lib/ai/cache";
