/**
 * Tests for API key rate limiter (EBATT-030).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  checkApiKeyRateLimit,
  getRateLimit,
  _resetRateLimiter,
} from "@/lib/api-keys/rate-limiter";

describe("API Key Rate Limiter", () => {
  beforeEach(() => {
    _resetRateLimiter();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should allow requests under the limit (free tier = 60/min)", () => {
    for (let i = 0; i < 60; i++) {
      expect(checkApiKeyRateLimit("key-1", "free")).toBe(true);
    }
  });

  it("should reject the 61st request in free tier", () => {
    for (let i = 0; i < 60; i++) {
      checkApiKeyRateLimit("key-2", "free");
    }
    expect(checkApiKeyRateLimit("key-2", "free")).toBe(false);
  });

  it("should reset after the 60-second window expires", () => {
    for (let i = 0; i < 60; i++) {
      checkApiKeyRateLimit("key-3", "free");
    }
    expect(checkApiKeyRateLimit("key-3", "free")).toBe(false);

    // Advance time past the window
    vi.advanceTimersByTime(61_000);
    expect(checkApiKeyRateLimit("key-3", "free")).toBe(true);
  });

  it("should track per-key independently", () => {
    for (let i = 0; i < 60; i++) {
      checkApiKeyRateLimit("key-a", "free");
    }
    // key-a is exhausted
    expect(checkApiKeyRateLimit("key-a", "free")).toBe(false);
    // key-b is fresh
    expect(checkApiKeyRateLimit("key-b", "free")).toBe(true);
  });

  it("should use higher limits for pro tier (300/min)", () => {
    for (let i = 0; i < 300; i++) {
      expect(checkApiKeyRateLimit("pro-key", "pro")).toBe(true);
    }
    expect(checkApiKeyRateLimit("pro-key", "pro")).toBe(false);
  });

  it("should use enterprise limits (1000/min)", () => {
    for (let i = 0; i < 1000; i++) {
      checkApiKeyRateLimit("ent-key", "enterprise");
    }
    expect(checkApiKeyRateLimit("ent-key", "enterprise")).toBe(false);
  });

  describe("getRateLimit", () => {
    it("should return correct limits per tier", () => {
      expect(getRateLimit("free")).toBe(60);
      expect(getRateLimit("basic")).toBe(120);
      expect(getRateLimit("pro")).toBe(300);
      expect(getRateLimit("enterprise")).toBe(1000);
    });
  });
});
