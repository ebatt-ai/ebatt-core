/**
 * Tests for API key generation and hashing (EBATT-030).
 */
import { describe, it, expect } from "vitest";
import {
  generateRawKey,
  generateApiKeyId,
  extractKeyPrefix,
  hashKey,
  generateApiKey,
} from "@/lib/api-keys/generate";

describe("API Key Generation", () => {
  describe("generateRawKey", () => {
    it("should produce a key with ek_live_ prefix", () => {
      const key = generateRawKey();
      expect(key.startsWith("ek_live_")).toBe(true);
    });

    it("should produce a key of consistent length (~51 chars)", () => {
      const key = generateRawKey();
      // ek_live_ (8) + base64url(32 bytes) = 8 + ~43 = ~51
      expect(key.length).toBeGreaterThanOrEqual(48);
      expect(key.length).toBeLessThanOrEqual(55);
    });

    it("should produce unique keys on each call", () => {
      const keys = new Set(Array.from({ length: 10 }, () => generateRawKey()));
      expect(keys.size).toBe(10);
    });

    it("should only contain valid base64url characters after prefix", () => {
      const key = generateRawKey();
      const body = key.slice(8);
      expect(body).toMatch(/^[A-Za-z0-9_-]+$/);
    });
  });

  describe("generateApiKeyId", () => {
    it("should produce an ID with ak_ prefix", () => {
      const id = generateApiKeyId();
      expect(id.startsWith("ak_")).toBe(true);
    });

    it("should produce an ID of length 15 (ak_ + 12 chars)", () => {
      const id = generateApiKeyId();
      expect(id.length).toBe(15);
    });

    it("should only contain lowercase alphanumeric after prefix", () => {
      const id = generateApiKeyId();
      const body = id.slice(3);
      expect(body).toMatch(/^[a-z0-9]+$/);
    });
  });

  describe("extractKeyPrefix", () => {
    it("should return ek_live_ + first 8 chars of body", () => {
      const rawKey = "ek_live_ABCDEFGHIJKLMNOP";
      const prefix = extractKeyPrefix(rawKey);
      expect(prefix).toBe("ek_live_ABCDEFGH");
    });

    it("should handle exact key format from generateRawKey", () => {
      const key = generateRawKey();
      const prefix = extractKeyPrefix(key);
      expect(prefix.startsWith("ek_live_")).toBe(true);
      expect(prefix.length).toBe(16); // ek_live_ (8) + 8 body chars
    });
  });

  describe("hashKey", () => {
    it("should produce a 64-char hex string (SHA-256)", async () => {
      const hash = await hashKey("ek_live_test123");
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
    });

    it("should be deterministic (same input -> same hash)", async () => {
      const key = "ek_live_deterministic_test";
      const hash1 = await hashKey(key);
      const hash2 = await hashKey(key);
      expect(hash1).toBe(hash2);
    });

    it("should produce different hashes for different keys", async () => {
      const hash1 = await hashKey("ek_live_key1");
      const hash2 = await hashKey("ek_live_key2");
      expect(hash1).not.toBe(hash2);
    });
  });

  describe("generateApiKey", () => {
    it("should return rawKey, keyHash, and keyPrefix", async () => {
      const result = await generateApiKey();
      expect(result.rawKey).toBeDefined();
      expect(result.keyHash).toBeDefined();
      expect(result.keyPrefix).toBeDefined();
    });

    it("should have rawKey starting with ek_live_", async () => {
      const result = await generateApiKey();
      expect(result.rawKey.startsWith("ek_live_")).toBe(true);
    });

    it("should have keyHash as 64-char hex", async () => {
      const result = await generateApiKey();
      expect(result.keyHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it("should have keyPrefix matching the raw key prefix", async () => {
      const result = await generateApiKey();
      expect(result.rawKey.startsWith(result.keyPrefix)).toBe(true);
    });

    it("should have consistent hash for the generated raw key", async () => {
      const result = await generateApiKey();
      const verifyHash = await hashKey(result.rawKey);
      expect(verifyHash).toBe(result.keyHash);
    });
  });
});
