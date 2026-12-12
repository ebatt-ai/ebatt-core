/**
 * Unit tests for rolling-window rate limiter (EBATT-216 Sprint 4).
 *
 * Tests src/lib/rate-limit/rolling-window.ts in isolation using fake timers.
 * Does NOT exercise any HTTP route — pure library behavior only.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  checkRollingWindow,
  recordHit,
  _resetRollingWindow,
} from "@/lib/rate-limit/rolling-window";

const WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const MAX = 3;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-22T00:00:00Z"));
  _resetRollingWindow();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("checkRollingWindow / recordHit", () => {
  it("first call returns allowed=true with retryAfterSec=0", () => {
    const r = checkRollingWindow("chat_ip", "1.2.3.4", MAX, WINDOW_MS);
    expect(r.allowed).toBe(true);
    expect(r.retryAfterSec).toBe(0);
  });

  it("after MAX recordHit calls, next checkRollingWindow is denied with retryAfterSec >= 1", () => {
    for (let i = 0; i < MAX; i++) recordHit("chat_ip", "1.2.3.4");
    const r = checkRollingWindow("chat_ip", "1.2.3.4", MAX, WINDOW_MS);
    expect(r.allowed).toBe(false);
    expect(r.retryAfterSec).toBeGreaterThanOrEqual(1);
  });

  it("stale timestamps older than windowMs are pruned, re-allowing the caller", () => {
    for (let i = 0; i < MAX; i++) recordHit("chat_ip", "1.2.3.4");
    const blocked = checkRollingWindow("chat_ip", "1.2.3.4", MAX, WINDOW_MS);
    expect(blocked.allowed).toBe(false);
    // Advance past the window so all recorded timestamps age out.
    vi.setSystemTime(new Date(Date.now() + WINDOW_MS + 1_000));
    const allowed = checkRollingWindow("chat_ip", "1.2.3.4", MAX, WINDOW_MS);
    expect(allowed.allowed).toBe(true);
    expect(allowed.retryAfterSec).toBe(0);
  });

  it("independent (scope, id) pairs do not interfere", () => {
    for (let i = 0; i < MAX; i++) recordHit("chat_ip", "1.2.3.4");
    const blockedIp = checkRollingWindow("chat_ip", "1.2.3.4", MAX, WINDOW_MS);
    expect(blockedIp.allowed).toBe(false);
    const freeFp = checkRollingWindow("chat_fp", "abc", MAX, WINDOW_MS);
    expect(freeFp.allowed).toBe(true);
    const freeOtherIp = checkRollingWindow(
      "chat_ip",
      "9.9.9.9",
      MAX,
      WINDOW_MS,
    );
    expect(freeOtherIp.allowed).toBe(true);
  });

  it("retryAfterSec is clamped to at least 1 second even when window is nearly closed", () => {
    for (let i = 0; i < MAX; i++) recordHit("chat_ip", "1.2.3.4");
    // Advance to 1ms before the first hit would age out.
    vi.setSystemTime(new Date(Date.now() + WINDOW_MS - 1));
    const r = checkRollingWindow("chat_ip", "1.2.3.4", MAX, WINDOW_MS);
    expect(r.allowed).toBe(false);
    expect(r.retryAfterSec).toBeGreaterThanOrEqual(1);
  });

  it("_resetRollingWindow clears all buckets between tests", () => {
    for (let i = 0; i < MAX; i++) recordHit("chat_ip", "1.2.3.4");
    expect(
      checkRollingWindow("chat_ip", "1.2.3.4", MAX, WINDOW_MS).allowed,
    ).toBe(false);
    _resetRollingWindow();
    const r = checkRollingWindow("chat_ip", "1.2.3.4", MAX, WINDOW_MS);
    expect(r.allowed).toBe(true);
    expect(r.retryAfterSec).toBe(0);
  });
});
