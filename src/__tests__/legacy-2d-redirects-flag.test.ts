/**
 * EBATT-326 Sprint 1 — accidental-re-flip guard.
 * Asserts the REAL LEGACY_2D_REDIRECTS_ENABLED value (no vi.doMock) is `true`,
 * so /room-layout and /h2-zones stay retired (param-mapped redirects to
 * /design-studio). This lives in its own file precisely because the
 * redirect-page suites vi.doMock("@/lib/config", ...); mocking there must not
 * mask a silent re-flip to `false` here.
 */
import { describe, it, expect } from "vitest";
import { LEGACY_2D_REDIRECTS_ENABLED } from "@/lib/config";

describe("LEGACY_2D_REDIRECTS_ENABLED (real value)", () => {
  it("should be true so the legacy 2D routes stay retired", () => {
    expect(LEGACY_2D_REDIRECTS_ENABLED).toBe(true);
  });
});
