/**
 * EBATT-895 Sprint 2 (SPEC §5 cases 7–12): brandPageMetadata returns a page object by reference on
 * every site without `brandedHome`, and on a branded site rebuilds title, openGraph, twitter and
 * alternates whole so no eBatt image, URL or site name survives (the brandMetadata rule).
 */
import { describe, expect, it, vi } from "vitest";
import type { Metadata } from "next";
import type { TenantBrand } from "@/lib/api/tenant";
import { DEFAULT_SITE_SETTINGS, type SiteSettings } from "@/lib/tenant/site-settings";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/cloudflare-env", () => ({ getCloudflareEnv: vi.fn() }));

import { brandPageMetadata, type RequestTenantBrand } from "@/lib/tenant/brand";

const OG_DESCRIPTION =
  "Size standby batteries: lead-acid per IEEE 485, NiCd per IEEE 1115 and lithium (LFP). Professional-grade sizing for substation, UPS, and telecommunications DC systems.";

const DEFAULT_BRAND: TenantBrand = {
  tenantId: "ebatt",
  displayName: "eBatt.ai",
  productName: null,
  logoUrl: null,
  primaryColorHex: null,
};

const BRANDED: RequestTenantBrand = {
  tenantId: "ra-bs-home",
  displayName: "RA Site",
  productName: "RA Product",
  logoUrl: null,
  primaryColorHex: null,
  origin: "https://ra.test",
};

function settingsWith(overrides: Partial<SiteSettings> = {}): SiteSettings {
  return { ...DEFAULT_SITE_SETTINGS, ...overrides };
}

function ieeePage(): Metadata {
  return {
    title: "IEEE 485 Battery Sizing Calculator — Free Online Tool | eBatt.ai",
    description: `${OG_DESCRIPTION} Free for 3 uses.`,
    keywords: ["IEEE 485", "battery sizing calculator", "battery capacity calculator"],
    alternates: { canonical: "https://ebatt.ai/tools/ieee-485-battery-sizing" },
    openGraph: {
      title: "IEEE 485 Battery Sizing Calculator | eBatt.ai",
      description: OG_DESCRIPTION,
      url: "https://ebatt.ai/tools/ieee-485-battery-sizing",
      siteName: "eBatt.ai",
      type: "website",
      images: [{ url: "https://ebatt.ai/images/og-ieee485.png", width: 1200, height: 630, alt: "IEEE 485" }],
    },
    twitter: {
      card: "summary_large_image",
      title: "IEEE 485 Battery Sizing Calculator | eBatt.ai",
      description: OG_DESCRIPTION,
      images: ["https://ebatt.ai/images/og-ieee485.png"],
    },
  };
}

describe("brandPageMetadata (EBATT-895 Sprint 2)", () => {
  it("should return the page by reference for the default brand (case 7)", () => {
    const page = ieeePage();
    expect(brandPageMetadata(page, DEFAULT_BRAND, "X")).toBe(page);
  });

  it("should return the page by reference when brandedHome is absent, off, or pinned to ebatt (case 8)", () => {
    const pre0125: RequestTenantBrand = { ...BRANDED };
    const off: RequestTenantBrand = { ...BRANDED, settings: DEFAULT_SITE_SETTINGS };
    const ebattHandWritten: RequestTenantBrand = {
      ...DEFAULT_BRAND,
      settings: settingsWith({ brandedHome: true }),
    };
    for (const brand of [pre0125, off, ebattHandWritten]) {
      const page = ieeePage();
      expect(brandPageMetadata(page, brand, "X")).toBe(page);
    }
  });

  it("should rebuild the title, cards and canonical for a brandedHome site (case 9)", () => {
    const page = ieeePage();
    const brand: RequestTenantBrand = { ...BRANDED, settings: settingsWith({ brandedHome: true }) };
    const branded = brandPageMetadata(page, brand, "IEEE 485 Battery Sizing Calculator");
    const title = "IEEE 485 Battery Sizing Calculator | RA Site";
    expect(branded.title).toBe(title);
    expect(branded.openGraph).toEqual({
      type: "website",
      locale: "en_US",
      url: "https://ra.test/tools/ieee-485-battery-sizing",
      title,
      description: OG_DESCRIPTION,
      siteName: "RA Site",
    });
    expect(branded.twitter).toEqual({ card: "summary", title, description: OG_DESCRIPTION });
    expect(branded.alternates).toEqual({ canonical: "https://ra.test/tools/ieee-485-battery-sizing" });
    expect(branded.keywords).toBe(page.keywords);
  });

  it("should drop the canonical when the tenant origin is unknown (case 10)", () => {
    const brand: RequestTenantBrand = {
      ...BRANDED,
      origin: null,
      settings: settingsWith({ brandedHome: true }),
    };
    const branded = brandPageMetadata(ieeePage(), brand, "IEEE 485 Battery Sizing Calculator");
    expect(branded.alternates).toBeNull();
    expect(branded.openGraph?.url).toBeUndefined();
  });

  it("should add no canonical and keep robots for a page that declares neither (case 11)", () => {
    const page: Metadata = {
      title: "Quote Details | eBatt.ai",
      description: "d",
      robots: { index: false, follow: false },
    };
    const brand: RequestTenantBrand = { ...BRANDED, settings: settingsWith({ brandedHome: true }) };
    const branded = brandPageMetadata(page, brand, "Quote Details");
    expect("alternates" in branded).toBe(false);
    expect(branded.robots).toEqual({ index: false, follow: false });
    expect(branded.openGraph?.description).toBe("d");
    expect(branded.openGraph?.url).toBeUndefined();
  });

  it("should leave no eBatt identity anywhere in the branded result (case 12)", () => {
    const brand: RequestTenantBrand = { ...BRANDED, settings: settingsWith({ brandedHome: true }) };
    const noOrigin: RequestTenantBrand = { ...brand, origin: null };
    const results = [
      brandPageMetadata(ieeePage(), brand, "IEEE 485 Battery Sizing Calculator"),
      brandPageMetadata(ieeePage(), noOrigin, "IEEE 485 Battery Sizing Calculator"),
      brandPageMetadata(
        { title: "Quote Details | eBatt.ai", description: "d", robots: { index: false, follow: false } },
        brand,
        "Quote Details",
      ),
    ];
    for (const result of results) {
      expect(JSON.stringify(result).toLowerCase()).not.toContain("ebatt");
    }
  });
});
