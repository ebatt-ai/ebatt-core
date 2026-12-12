/**
 * Tests for AI KV cache helpers.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getCached,
  generateCacheKey,
  CACHE_TTL,
  CATALOG_VERSION_KEY,
  getCatalogVersion,
  bumpCatalogVersion,
} from "@/lib/ai/cache";

/** Stateful in-memory mock KV — `get` reads back what `put` wrote. */
function makeStatefulKV() {
  const store = new Map<string, string>();
  return {
    store,
    get: vi.fn(async (key: string) => (store.has(key) ? store.get(key)! : null)),
    put: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
  };
}

describe("generateCacheKey", () => {
  it("should produce deterministic keys for same params", () => {
    const key1 = generateCacheKey("searchBatteries", { chemistry: "VRLA", limit: 10 });
    const key2 = generateCacheKey("searchBatteries", { chemistry: "VRLA", limit: 10 });
    expect(key1).toBe(key2);
  });

  it("should produce same key regardless of param order", () => {
    const key1 = generateCacheKey("tool", { a: 1, b: 2 });
    const key2 = generateCacheKey("tool", { b: 2, a: 1 });
    expect(key1).toBe(key2);
  });

  it("should produce different keys for different tool names", () => {
    const key1 = generateCacheKey("searchBatteries", { limit: 10 });
    const key2 = generateCacheKey("getBatteryDetail", { limit: 10 });
    expect(key1).not.toBe(key2);
  });

  it("should produce different keys for different params", () => {
    const key1 = generateCacheKey("searchBatteries", { chemistry: "VRLA" });
    const key2 = generateCacheKey("searchBatteries", { chemistry: "LiFePO4" });
    expect(key1).not.toBe(key2);
  });

  it("should exclude undefined params from key", () => {
    const key1 = generateCacheKey("tool", { a: 1, b: undefined });
    const key2 = generateCacheKey("tool", { a: 1 });
    expect(key1).toBe(key2);
  });

  it("should include ai:tool: prefix", () => {
    const key = generateCacheKey("searchBatteries", {});
    expect(key).toMatch(/^ai:tool:searchBatteries:/);
  });
});

describe("getCached", () => {
  let mockKv: {
    get: ReturnType<typeof vi.fn>;
    put: ReturnType<typeof vi.fn>;
  };
  let fetcher: any;

  beforeEach(() => {
    mockKv = {
      get: vi.fn(),
      put: vi.fn(),
    };
    fetcher = vi.fn();
  });

  it("should return cached value on hit", async () => {
    const cachedData = { batteries: [{ id: 1 }], total: 1 };
    mockKv.get.mockResolvedValue(cachedData);

    const result = await getCached(mockKv as any, "test-key", 3600, fetcher);

    expect(result).toEqual(cachedData);
    expect(fetcher).not.toHaveBeenCalled();
    expect(mockKv.put).not.toHaveBeenCalled();
  });

  it("should call fetcher and store result on cache miss", async () => {
    mockKv.get.mockResolvedValue(null);
    const freshData = { batteries: [{ id: 2 }], total: 1 };
    fetcher.mockResolvedValue(freshData);

    const result = await getCached(mockKv as any, "test-key", 3600, fetcher);

    expect(result).toEqual(freshData);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(mockKv.put).toHaveBeenCalledWith(
      "test-key",
      JSON.stringify(freshData),
      { expirationTtl: 3600 },
    );
  });

  it("should call fetcher directly when kv is null", async () => {
    const freshData = { manufacturers: [] };
    fetcher.mockResolvedValue(freshData);

    const result = await getCached(null, "test-key", 3600, fetcher);

    expect(result).toEqual(freshData);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("should call fetcher directly when kv is undefined", async () => {
    const freshData = { result: true };
    fetcher.mockResolvedValue(freshData);

    const result = await getCached(undefined, "test-key", 3600, fetcher);

    expect(result).toEqual(freshData);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("should fall through to fetcher when kv.get throws", async () => {
    mockKv.get.mockRejectedValue(new Error("KV unavailable"));
    const freshData = { batteries: [] };
    fetcher.mockResolvedValue(freshData);

    const result = await getCached(mockKv as any, "test-key", 3600, fetcher);

    expect(result).toEqual(freshData);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("should return result even when kv.put throws", async () => {
    mockKv.get.mockResolvedValue(null);
    mockKv.put.mockRejectedValue(new Error("KV write failed"));
    const freshData = { total: 5 };
    fetcher.mockResolvedValue(freshData);

    const result = await getCached(mockKv as any, "test-key", 3600, fetcher);

    expect(result).toEqual(freshData);
  });

  it("should pass correct TTL to kv.put", async () => {
    mockKv.get.mockResolvedValue(null);
    fetcher.mockResolvedValue({ ok: true });

    await getCached(mockKv as any, "key", 86400, fetcher);

    expect(mockKv.put).toHaveBeenCalledWith(
      "key",
      expect.any(String),
      { expirationTtl: 86400 },
    );
  });
});

describe("CACHE_TTL constants", () => {
  it("should have all expected TTL values", () => {
    expect(CACHE_TTL.BATTERY_SEARCH).toBe(3600);
    expect(CACHE_TTL.BATTERY_DETAIL).toBe(3600);
    expect(CACHE_TTL.COMPARE_BATTERIES).toBe(3600);
    expect(CACHE_TTL.MANUFACTURERS).toBe(86400);
    expect(CACHE_TTL.CALCULATION).toBe(300);
    expect(CACHE_TTL.DISCHARGE_RATE).toBe(3600);
  });
});

describe("catalog version", () => {
  it("should return 0 when the version key is missing", async () => {
    const kv = makeStatefulKV();
    expect(await getCatalogVersion(kv as any)).toBe(0);
  });

  it("should return 0 for null or undefined KV", async () => {
    expect(await getCatalogVersion(null)).toBe(0);
    expect(await getCatalogVersion(undefined)).toBe(0);
  });

  it("should return 0 (not throw) when kv.get throws", async () => {
    const kv = { get: vi.fn().mockRejectedValue(new Error("KV read failed")) };
    await expect(getCatalogVersion(kv as any)).resolves.toBe(0);
  });

  it("should bump from missing to 1, then to 2 (stateful)", async () => {
    const kv = makeStatefulKV();
    expect(await bumpCatalogVersion(kv as any)).toBe(1);
    expect(await getCatalogVersion(kv as any)).toBe(1);
    expect(await bumpCatalogVersion(kv as any)).toBe(2);
    expect(await getCatalogVersion(kv as any)).toBe(2);
    expect(kv.store.get(CATALOG_VERSION_KEY)).toBe("2");
  });

  it("should return 0 and not put for null KV on bump", async () => {
    const kv = makeStatefulKV();
    expect(await bumpCatalogVersion(null)).toBe(0);
    expect(kv.put).not.toHaveBeenCalled();
  });

  it("should produce different cache keys for different catalog versions", () => {
    const v0 = generateCacheKey("searchBatteries", { chemistry: "VRLA", catalog_version: 0 });
    const v1 = generateCacheKey("searchBatteries", { chemistry: "VRLA", catalog_version: 1 });
    expect(v0).not.toBe(v1);
  });

  it("should expose the canonical version key", () => {
    expect(CATALOG_VERSION_KEY).toBe("catalog:version");
  });
});
