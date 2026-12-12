import { describe, it, expect } from "vitest";

import { isSafeReturnTo, safeReturnTo } from "@/lib/routing/return-to";

/**
 * EBATT-BUGFIX-726 (#726) — unit coverage for the shared open-redirect guard
 * extracted from CreditsPageClient.tsx. Mirrors the payload set asserted by
 * src/__tests__/credits/credits-return-to.test.tsx (protocol-relative,
 * absolute, backslash-relative, control-character) against the pure function,
 * plus the `safeReturnTo` fallback wrapper used at the navigation sites.
 */
describe("isSafeReturnTo", () => {
  const safe = ["/projects/abc-123", "/tools?x=1", "/", "/tools#anchor"];
  const unsafe = [
    "//evil.com",
    "https://evil.com",
    "http://evil.com/fake-login",
    "/\\evil.com",
    "/\t/evil.com",
    "evil.com",
    "javascript:alert(1)",
    "",
  ];

  it.each(safe)("accepts the same-origin relative path %j", (v) => {
    expect(isSafeReturnTo(v)).toBe(true);
  });

  it.each(unsafe)("rejects the off-origin or malformed value %j", (v) => {
    expect(isSafeReturnTo(v)).toBe(false);
  });
});

describe("safeReturnTo", () => {
  it("returns the value when it is a same-origin relative path", () => {
    expect(safeReturnTo("/projects/abc-123", "/tools")).toBe(
      "/projects/abc-123",
    );
    expect(safeReturnTo("/tools?x=1", "/tools")).toBe("/tools?x=1");
  });

  it("falls back for protocol-relative, absolute and control-char payloads", () => {
    expect(safeReturnTo("//evil.com", "/tools")).toBe("/tools");
    expect(safeReturnTo("https://evil.com", "/tools")).toBe("/tools");
    expect(safeReturnTo("/\\evil.com", "/tools")).toBe("/tools");
    expect(safeReturnTo("/\t/evil.com", "/tools")).toBe("/tools");
  });

  it("falls back for null, undefined and empty values", () => {
    expect(safeReturnTo(null, "/tools?welcome=true")).toBe(
      "/tools?welcome=true",
    );
    expect(safeReturnTo(undefined, "/tools?welcome=true")).toBe(
      "/tools?welcome=true",
    );
    expect(safeReturnTo("", "/tools?welcome=true")).toBe("/tools?welcome=true");
  });
});
