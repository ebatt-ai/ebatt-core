/**
 * Regression-lock tests for email domain classifier (EBATT-216 Sprint 4).
 *
 * Purpose: catch silent drift if DISPOSABLE_DOMAINS set or isLikelyDisposable
 * heuristic ever gets edited. Covers the explicit-set lookup, heuristic
 * matching, and control cases (business + personal) plus defensive
 * malformed-input handling.
 */
import { describe, it, expect } from "vitest";
import { classifyEmailDomain } from "@/lib/email/domain-classifier";

describe("classifyEmailDomain (EBATT-216 Sprint 4 coverage)", () => {
  it.each([
    "mailinator.com",
    "10minutemail.com",
    "guerrillamail.com",
    "tempmail.org",
    "yopmail.com",
    "dispostable.com",
    "sharklasers.com",
  ])("flags known disposable domain %s as disposable + blocked", (domain) => {
    const c = classifyEmailDomain(`throwaway@${domain}`);
    expect(c.type).toBe("disposable");
    expect(c.is_blocked).toBe(true);
  });

  it.each(["tempfoo.com", "trashmailxyz.io", "fake-mailer.net"])(
    "heuristic-matches suspicious domain %s as disposable + blocked",
    (domain) => {
      const c = classifyEmailDomain(`abc@${domain}`);
      expect(c.type).toBe("disposable");
      expect(c.is_blocked).toBe(true);
    },
  );

  it("classifies business email as business + unblocked", () => {
    const c = classifyEmailDomain("someone@ethospower.org");
    expect(c.type).toBe("business");
    expect(c.is_blocked).toBe(false);
  });

  it("classifies known personal-provider email as personal + unblocked", () => {
    const c = classifyEmailDomain("x@gmail.com");
    expect(c.type).toBe("personal");
    expect(c.is_blocked).toBe(false);
  });

  it.each(["no-at-sign", ""])(
    "defensively flags malformed input %p as disposable + blocked",
    (input) => {
      const c = classifyEmailDomain(input);
      expect(c.type).toBe("disposable");
      expect(c.is_blocked).toBe(true);
    },
  );
});
