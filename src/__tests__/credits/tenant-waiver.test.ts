/**
 * EBATT-897 Sprint 1: the waiver readers fail closed and delegate the `ebatt`/unbranded pins to
 * `tenantSiteSettings`. `resolveTenant` is mocked at its module boundary so the suite is
 * deterministic; the real `tenantSiteSettings` runs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolveTenant: vi.fn() }));
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenant: mocks.resolveTenant,
}));

import {
  creditsWaivedFor,
  creditsWaivedForRequest,
} from "@/lib/credits/tenant-waiver";
import { DEFAULT_SITE_SETTINGS } from "@/lib/tenant/site-settings";

const WAIVED = { ...DEFAULT_SITE_SETTINGS, creditsWaived: true };

beforeEach(() => {
  mocks.resolveTenant.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("creditsWaivedFor", () => {
  it("should be true for a branded tenant whose siteSettings waives credits", () => {
    expect(creditsWaivedFor({ id: "ra-bs-waive", siteSettings: WAIVED })).toBe(true);
  });

  it("should be false for ebatt, an absent siteSettings, null and undefined", () => {
    // A hand-written cache entry cannot change the ebatt pin.
    expect(creditsWaivedFor({ id: "ebatt", siteSettings: WAIVED })).toBe(false);
    // A pre-0125 cached TenantConfig has no siteSettings.
    expect(creditsWaivedFor({ id: "ra-bs-waive" })).toBe(false);
    expect(creditsWaivedFor(null)).toBe(false);
    expect(creditsWaivedFor(undefined)).toBe(false);
  });
});

describe("creditsWaivedForRequest", () => {
  it("should return the resolved tenant's waiver", async () => {
    mocks.resolveTenant.mockResolvedValue({ id: "ra-bs-waive", siteSettings: WAIVED });
    await expect(
      creditsWaivedForRequest(new Request("https://ra-bs-waive.test/"), { DB: {} as never }),
    ).resolves.toBe(true);
  });

  it("should return false and log the error class only when resolveTenant rejects", async () => {
    mocks.resolveTenant.mockRejectedValue(new Error("lookup failed"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      creditsWaivedForRequest(new Request("https://ra-bs-waive.test/"), { DB: {} as never }),
    ).resolves.toBe(false);

    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(logged.mock.calls[0][0]))).toEqual({
      event: "credit_waiver_tenant_resolve_failed",
      code: "Error",
    });
  });
});
