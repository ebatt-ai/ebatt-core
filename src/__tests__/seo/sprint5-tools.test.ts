// @vitest-environment jsdom
/**
 * EBATT-995 Sprint 5 (spec tests 1 and 2): the five tool pages name their own canonical and keep
 * today's metadata. `branded-page-titles.test.ts` covers the other four; no test imported the UPS
 * page, so this file pins it: today's title/description and the eBatt canonical on the default
 * site, and the tenant title plus tenant-origin canonical on a site whose `brandedHome` is on.
 */
import { describe, expect, it, vi } from "vitest";
import type { TenantBrand } from "@/lib/api/tenant";
import type { RequestTenantBrand } from "@/lib/tenant/brand";
import { DEFAULT_SITE_SETTINGS, type SiteSettings } from "@/lib/tenant/site-settings";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));
vi.mock("@/components/tools/UpsSizingForm", () => ({ UpsSizingForm: () => null }));
vi.mock("@/lib/tenant/brand", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant/brand")>();
  return { ...actual, getRequestTenantBrand: vi.fn() };
});

import { generateMetadata } from "@/app/tools/ups-battery-sizing/page";
import { getRequestTenantBrand } from "@/lib/tenant/brand";

const TODAY_TITLE = "UPS Battery Sizing Calculator — Free Online Tool | eBatt.ai";
const DESCRIPTION =
  "Size a UPS battery from a lithium module's printed constant-power table. The UPS-1 method returns the module count, the printed row it used and its provisional basis.";
const DEFAULT_BRAND: TenantBrand = {
  tenantId: "ebatt", displayName: "eBatt.ai", productName: null, logoUrl: null, primaryColorHex: null,
};
const BRANDED_BRAND: RequestTenantBrand = {
  tenantId: "ra-bs-home", displayName: "RA Site", productName: "RA Product", logoUrl: null,
  primaryColorHex: null, origin: "https://ra.test",
  settings: { ...DEFAULT_SITE_SETTINGS, brandedHome: true } as SiteSettings,
};

describe("/tools/ups-battery-sizing generateMetadata (EBATT-995 Sprint 5)", () => {
  it("should keep today's title/description and canonicalise on the eBatt host", async () => {
    vi.mocked(getRequestTenantBrand).mockResolvedValue(DEFAULT_BRAND);
    const metadata = await generateMetadata();
    expect(metadata.title).toBe(TODAY_TITLE);
    expect(metadata.description).toBe(DESCRIPTION);
    expect(metadata.alternates).toEqual({ canonical: "https://ebatt.ai/tools/ups-battery-sizing" });
    expect(metadata.robots).toBeUndefined();
  });

  it("should use the tenant title and tenant-origin canonical on a brandedHome site", async () => {
    vi.mocked(getRequestTenantBrand).mockResolvedValue(BRANDED_BRAND);
    const metadata = await generateMetadata();
    expect(metadata.title).toBe("UPS Battery Sizing | RA Site");
    expect(metadata.alternates).toEqual({ canonical: "https://ra.test/tools/ups-battery-sizing" });
    expect(metadata.openGraph?.url).toBe("https://ra.test/tools/ups-battery-sizing");
  });
});
