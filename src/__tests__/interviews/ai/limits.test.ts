/**
 * EBATT-722 Sprint 1, SPEC §5 S1 cases 8-9 plus A7's constant pin (plan Phase 1.3).
 *
 * The limiter is the shipped in-memory rolling window (`_resetRollingWindow` between tests, fake
 * timers for the window), so this suite pins the decision/record split and the per-invitation key,
 * not any cross-isolate behaviour — the window is per Worker isolate by design.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _resetRollingWindow } from "@/lib/rate-limit/rolling-window";
import {
  INTERVIEW_CHAT_MAX_MESSAGE_CHARS,
  INTERVIEW_CHAT_MAX_TRANSCRIPT_CHARS,
  INTERVIEW_CHAT_MAX_TURNS_PER_RESPONSE,
  INTERVIEW_CHAT_TURNS_PER_MINUTE,
  checkTurnRate,
  messageTooLong,
  recordTurn,
  turnBudgetLeft,
} from "@/lib/interviews/ai/limits";

const INVITATION = "iinv-722-rate";
const OTHER_INVITATION = "iinv-722-other";

beforeEach(() => {
  _resetRollingWindow();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("EBATT-722 Sprint 1 — chat limits", () => {
  it("allows six turns a minute, refuses the seventh, and allows again after the window", () => {
    for (let turn = 0; turn < 6; turn += 1) {
      expect(checkTurnRate(INVITATION)).toBeNull();
      recordTurn(INVITATION);
    }
    const refused = checkTurnRate(INVITATION);
    expect(refused?.code).toBe("turn_rate_exceeded");
    expect(refused && "retryAfterSec" in refused ? refused.retryAfterSec : 0).toBeGreaterThan(0);

    vi.advanceTimersByTime(61_000);
    expect(checkTurnRate(INVITATION)).toBeNull();
  });

  it("does not record on check, and keeps a window per invitation", () => {
    for (let check = 0; check < 7; check += 1) expect(checkTurnRate(INVITATION)).toBeNull();
    for (let turn = 0; turn < 6; turn += 1) recordTurn(INVITATION);
    expect(checkTurnRate(INVITATION)?.code).toBe("turn_rate_exceeded");
    expect(checkTurnRate(OTHER_INVITATION)).toBeNull();
  });

  it("counts the turn budget down to zero and never below", () => {
    expect(turnBudgetLeft(0)).toBe(60);
    expect(turnBudgetLeft(59)).toBe(1);
    expect(turnBudgetLeft(60)).toBe(0);
    expect(turnBudgetLeft(75)).toBe(0);
  });

  it("measures message length by characters at the 4,000 boundary", () => {
    expect(messageTooLong("a".repeat(INTERVIEW_CHAT_MAX_MESSAGE_CHARS))).toBe(false);
    expect(messageTooLong("a".repeat(INTERVIEW_CHAT_MAX_MESSAGE_CHARS + 1))).toBe(true);
    // Non-ASCII characters are one character each here: the cap names text.length, not bytes.
    expect(messageTooLong("€".repeat(INTERVIEW_CHAT_MAX_MESSAGE_CHARS))).toBe(false);
    expect(messageTooLong("€".repeat(INTERVIEW_CHAT_MAX_MESSAGE_CHARS + 1))).toBe(true);
  });

  it("pins the A7 values", () => {
    expect(INTERVIEW_CHAT_TURNS_PER_MINUTE).toBe(6);
    expect(INTERVIEW_CHAT_MAX_TURNS_PER_RESPONSE).toBe(60);
    expect(INTERVIEW_CHAT_MAX_TRANSCRIPT_CHARS).toBe(60_000);
  });
});
