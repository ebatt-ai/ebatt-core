import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { resolveTenantFromHost, type TenantConfig } from "@/lib/api/tenant";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import {
  DEFAULT_TENANT_BRAND, DEFAULT_TENANT_ICONS, brandBodyStyle, brandMetadata,
  brandedDescription, getRequestTenantBrand, isBrandedTenant, tenantIcons, tenantManifest, tenantOrigin,
} from "@/lib/tenant/brand";
import { DEFAULT_SITE_SETTINGS, HOME_TOOL_SLUGS, type SiteSettings } from "@/lib/tenant/site-settings";

// EBATT-585 Sprint 2: request-scoped brand resolution for server components (SPEC §4.2).

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/cloudflare-env", () => ({ getCloudflareEnv: vi.fn() }));
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantFromHost: vi.fn(),
}));

const DB = {} as D1Database;
const AI_CACHE = {} as KVNamespace;

// Old-shape KV JSON: the 10 pre-0081 keys only.
const OLD_SHAPE: TenantConfig = {
  id: "ra-pw-fixture", name: "RA PW Fixture", domain: "pw-fixture.test", displayName: "RA PW Fixture Ltd",
  fromEmail: "RA PW <ra@pw-fixture.test>", replyToEmail: "ra@pw-fixture.test", corsOrigin: "https://pw-fixture.test",
  cookieDomain: "pw-fixture.test", stripeProductPrefix: "RA PW", sourceSite: "pw-fixture.test",
};
const FIXTURE: TenantConfig = {
  ...OLD_SHAPE, productName: "RA PW Fixture", logoUrl: "/icons/icon-192x192.png", primaryColorHex: "#123456", catalogScope: "tenant_only",
};
const EBATT: TenantConfig = { ...OLD_SHAPE, id: "ebatt", displayName: "eBatt.ai", productName: null, logoUrl: null, primaryColorHex: null };
const BASE: Metadata = { title: "eBatt.ai - Base", description: "base description" };

/** The EBATT-615 branded set a tenant naming its product gets, as SPEC §5 lists it. */
function branded(title: string, name: string, url: string | undefined, manifest: string | null): Metadata {
  const description = brandedDescription(title, name);
  return {
    title, description, authors: [{ name }], creator: name, publisher: name,
    alternates: url ? { canonical: url } : null, manifest,
    appleWebApp: { capable: true, statusBarStyle: "black-translucent", title },
    openGraph: { type: "website", locale: "en_US", url, title, description, siteName: name },
    twitter: { card: "summary", title, description },
  };
}

function useHost(host: string): void {
  vi.mocked(headers).mockResolvedValue(new Headers({ host }) as Awaited<ReturnType<typeof headers>>);
}

describe("getRequestTenantBrand", () => {
  let errorSpy: MockInstance;
  let warnSpy: MockInstance;

  beforeEach(() => {
    vi.clearAllMocks();
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    useHost("pw-fixture.test");
    vi.mocked(getCloudflareEnv).mockReturnValue({ DB, AI_CACHE });
  });

  afterEach(() => { errorSpy.mockRestore(); warnSpy.mockRestore(); });

  it("should resolve the tenant for the request host when bindings are present", async () => {
    vi.mocked(resolveTenantFromHost).mockResolvedValue(FIXTURE);
    const brand = await getRequestTenantBrand();
    expect(resolveTenantFromHost).toHaveBeenCalledTimes(1);
    expect(resolveTenantFromHost).toHaveBeenCalledWith("pw-fixture.test", { DB, AI_CACHE });
    const { id: tenantId, displayName, productName, logoUrl, primaryColorHex } = FIXTURE;
    // EBATT-615 case 7: the tenant's own origin rides on the request brand; EBATT-960: a row
    // without icon/manifest yields null for both.
    expect(brand).toEqual({
      tenantId, displayName, productName, logoUrl, primaryColorHex,
      iconUrl: null, manifestUrl: null,
      settings: DEFAULT_SITE_SETTINGS, origin: "https://pw-fixture.test",
    });
  });

  it("should carry the row's icon and manifest through when they are safe (EBATT-960)", async () => {
    vi.mocked(resolveTenantFromHost).mockResolvedValue({
      ...FIXTURE, iconUrl: "/tenants/kereru/icon.svg", manifestUrl: "/tenants/kereru/manifest.json",
    });
    const brand = await getRequestTenantBrand();
    expect(brand.iconUrl).toBe("/tenants/kereru/icon.svg");
    expect(brand.manifestUrl).toBe("/tenants/kereru/manifest.json");
  });

  it("should null an unsafe icon or manifest instead of putting it in the head (EBATT-960)", async () => {
    vi.mocked(resolveTenantFromHost).mockResolvedValue({
      ...FIXTURE, iconUrl: "javascript:alert(1)", manifestUrl: "//evil.example/m.json",
    });
    const brand = await getRequestTenantBrand();
    expect(brand.iconUrl).toBeNull();
    expect(brand.manifestUrl).toBeNull();
  });

  it("15: carries the tenant's parsed settings through getRequestTenantBrand (EBATT-892)", async () => {
    const settings: SiteSettings = {
      brandedHome: true, homeTagline: "RA tagline", homeTools: HOME_TOOL_SLUGS, siteVendorOnly: true, creditsWaived: true,
      engineeringCharge: true,
    };
    vi.mocked(resolveTenantFromHost).mockResolvedValue({ ...FIXTURE, siteSettings: settings });
    expect((await getRequestTenantBrand()).settings).toEqual(settings);
  });

  it("should return the default brand without a lookup when no bindings exist", async () => {
    vi.mocked(getCloudflareEnv).mockReturnValue(null);
    expect(await getRequestTenantBrand()).toBe(DEFAULT_TENANT_BRAND);
    expect(resolveTenantFromHost).not.toHaveBeenCalled();
  });

  it("should return the default brand and log when tenant resolution fails", async () => {
    vi.mocked(resolveTenantFromHost).mockRejectedValue(new Error("D1 down"));
    expect(await getRequestTenantBrand()).toBe(DEFAULT_TENANT_BRAND);
    expect(String(errorSpy.mock.calls[0]?.[0])).toContain("tenant_brand_resolution_failed");
  });

  it("should propagate the headers() error when Next signals dynamic usage", async () => {
    const err = new Error("Dynamic server usage");
    vi.mocked(headers).mockRejectedValue(err);
    await expect(getRequestTenantBrand()).rejects.toBe(err);
  });

  it("should null an unsafe colour and warn when the tenant row holds markup", async () => {
    vi.mocked(resolveTenantFromHost).mockResolvedValue({ ...FIXTURE, primaryColorHex: "red;x" });
    const brand = await getRequestTenantBrand();
    expect(brand.primaryColorHex).toBeNull();
    expect(String(warnSpy.mock.calls[0]?.[0])).toContain("tenant_brand_value_rejected");
  });

  it("should leave style and title untouched, with the eBatt icons, when the tenant has no brand fields", async () => {
    for (const tenant of [OLD_SHAPE, EBATT]) {
      vi.mocked(resolveTenantFromHost).mockResolvedValue(tenant);
      const brand = await getRequestTenantBrand();
      expect(isBrandedTenant(brand)).toBe(false);
      expect(brandBodyStyle(brand)).toBeUndefined();
      expect(brandMetadata(BASE, brand)).toEqual({ ...BASE, icons: DEFAULT_TENANT_ICONS });
    }
  });

  it("should set the colour variable and white-label metadata when the tenant is fully branded", async () => {
    vi.mocked(resolveTenantFromHost).mockResolvedValue(FIXTURE);
    const brand = await getRequestTenantBrand();
    expect(brandBodyStyle(brand)).toEqual({ "--brand-primary": "#123456" });
    expect(brandMetadata(BASE, brand)).toEqual({
      ...branded("RA PW Fixture", "RA PW Fixture Ltd", "https://pw-fixture.test", null), icons: DEFAULT_TENANT_ICONS,
    });
  });

  it("should count a logo-only tenant as branded without changing the title", () => {
    const brand = { ...DEFAULT_TENANT_BRAND, logoUrl: "/icons/icon-192x192.png" };
    expect(isBrandedTenant(brand)).toBe(true);
    expect(brandMetadata(BASE, brand)).toEqual({ ...BASE, icons: DEFAULT_TENANT_ICONS });
  });
});

// EBATT-610: tenant icons; the files they name are pinned on disk (Workers cannot list public/).
const PUBLIC = join(process.cwd(), "public");

/** Every same-origin path in an icons value (descriptor urls and bare strings alike). */
function iconPaths(icons: Metadata["icons"]): string[] {
  return (JSON.stringify(icons).match(/"\/[^"]*"/g) ?? []).map((s) => s.slice(1, -1));
}

describe("tenant icons (EBATT-610)", () => {
  it("should give the eBatt default its icons without the RA-PW fixture logo path", () => {
    expect(tenantIcons(null)).toBe(DEFAULT_TENANT_ICONS);
    expect(DEFAULT_TENANT_ICONS).toEqual({
      icon: [
        { url: "/favicon.ico", sizes: "192x192" },
        { url: "/icons/icon-512x512.png", type: "image/png", sizes: "512x512" },
      ],
      shortcut: "/favicon.ico",
      apple: "/icons/icon-512x512.png",
    });
    expect(JSON.stringify(DEFAULT_TENANT_ICONS)).not.toContain("icon-192x192");
    for (const p of iconPaths(DEFAULT_TENANT_ICONS)) expect(existsSync(join(PUBLIC, p)), p).toBe(true);
  });

  it("should give a tenant its row's SVG mark and no eBatt icon (and the EBATT-615 branded set)", () => {
    const result = brandMetadata(BASE, {
      ...DEFAULT_TENANT_BRAND, tenantId: "kereru", productName: "P",
      iconUrl: "/tenants/kereru/icon.svg", manifestUrl: "/tenants/kereru/manifest.json",
    });
    expect(result).toEqual({
      ...branded("P", "eBatt.ai", undefined, "/tenants/kereru/manifest.json"),
      icons: { icon: { url: "/tenants/kereru/icon.svg", type: "image/svg+xml" } },
    });
  });

  it("should fall back to the eBatt icons for a null or unknown icon URL", () => {
    for (const iconUrl of [null, "/tenants/kereru/icon.ico", "/tenants/kereru/icon.webp"]) {
      expect(tenantIcons(iconUrl)).toBe(DEFAULT_TENANT_ICONS);
    }
  });

  it("should type a .png icon from the row", () => {
    const url = "/tenants/kereru/icon.png";
    expect(tenantIcons(url)).toEqual({ icon: { url, type: "image/png" } });
  });

  it("should name an existing file for the row's SVG mark", () => {
    for (const p of iconPaths(tenantIcons("/tenants/kereru/icon.svg"))) {
      expect(existsSync(join(PUBLIC, p)), p).toBe(true);
    }
  });

  it("should serve /favicon.ico as one ICO entry wrapping the eBatt 192 px PNG byte for byte", () => {
    const ico = readFileSync(join(PUBLIC, "favicon.ico"));
    const png = readFileSync(join(PUBLIC, "icons", "icon-192x192.png"));
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 1]);
    expect([ico[6], ico[7], ico.readUInt16LE(10), ico.readUInt16LE(12)]).toEqual([192, 192, 1, 32]);
    expect([ico.readUInt32LE(14), ico.readUInt32LE(18)]).toEqual([png.length, 22]);
    expect(ico.subarray(22).equals(png)).toBe(true);
  });
});

// EBATT-615: a branded tenant's head names no eBatt; the fixture copies BASE_METADATA (src/app/layout.tsx).
const OG_TEXT = "Advanced battery sizing calculations and hydrogen venting analysis for industrial applications.";
const OG_TITLE = "eBatt.ai - Professional Battery Engineering Tools";
const OG_IMAGE = "https://ebatt.ai/images/og-default.png";
const EBATT_BASE: Metadata = {
  title: "eBatt.ai - Professional Battery Sizing & Hydrogen Venting Calculators",
  description: "Advanced battery sizing calculations and hydrogen venting analysis for industrial applications. "
    + "IEEE 485 compliance, professional-grade tools for engineers and system designers.",
  keywords: ["battery sizing", "hydrogen venting", "IEEE 485", "industrial batteries", "battery calculations",
    "engineering tools", "electrical engineering"],
  authors: [{ name: "eBatt.ai Team" }], creator: "eBatt.ai", publisher: "eBatt.ai",
  alternates: { canonical: "https://ebatt.ai" }, manifest: "/manifest.json",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "eBatt.ai" },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true } },
  openGraph: {
    type: "website", locale: "en_US", url: "https://ebatt.ai", title: OG_TITLE, description: OG_TEXT, siteName: "eBatt.ai",
    images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: "eBatt.ai — AI-Powered Battery Engineering Platform" }],
  },
  twitter: { card: "summary_large_image", title: OG_TITLE, description: OG_TEXT, images: [OG_IMAGE] },
};
const KERERU_PRODUCT = "Kereru Power Standby DC Power System Configurator";
const KERERU_ORIGIN = "https://kereru.example";
const KERERU = { tenantId: "kereru", displayName: "Kereru Power", productName: KERERU_PRODUCT,
  logoUrl: "/tenants/kereru/logo.svg", primaryColorHex: "#2f6f5e",
  iconUrl: "/tenants/kereru/icon.svg", manifestUrl: "/tenants/kereru/manifest.json", origin: KERERU_ORIGIN };
const FIXTURE_BRAND = { ...KERERU, tenantId: "ra-pw-fixture", displayName: "RA PW Fixture Ltd",
  origin: "https://pw-fixture.test", iconUrl: null, manifestUrl: null };

/** The stringified metadata with the one allow-listed own origin removed. */
const withoutOrigin = (meta: Metadata, origin: string): string => JSON.stringify(meta).split(origin).join("");

describe("white-label metadata (EBATT-615)", () => {
  it("should name no eBatt in the Kereru metadata apart from its own origin", () => {
    expect(withoutOrigin(brandMetadata(EBATT_BASE, KERERU), KERERU_ORIGIN)).not.toMatch(/ebatt/i);
  });

  it("should give Kereru its own names, origin, icon, manifest and no OG image", () => {
    const result = brandMetadata(EBATT_BASE, KERERU);
    const description = brandedDescription(KERERU_PRODUCT, "Kereru Power");
    expect(description).toBe("Kereru Power Standby DC Power System Configurator.");
    expect(result).toMatchObject({
      title: KERERU_PRODUCT, description, authors: [{ name: "Kereru Power" }], creator: "Kereru Power",
      publisher: "Kereru Power", alternates: { canonical: KERERU_ORIGIN },
      manifest: "/tenants/kereru/manifest.json", appleWebApp: { title: KERERU_PRODUCT },
      icons: { icon: { url: "/tenants/kereru/icon.svg", type: "image/svg+xml" } },
    });
    expect(result.openGraph).toEqual({
      type: "website", locale: "en_US", url: KERERU_ORIGIN, title: KERERU_PRODUCT, description, siteName: "Kereru Power",
    });
    expect(result.twitter).toEqual({ card: "summary", title: KERERU_PRODUCT, description });
    for (const card of [result.openGraph, result.twitter]) expect(card).not.toHaveProperty("images");
    for (const k of ["keywords", "robots"] as const) expect(result[k], k).toBe(EBATT_BASE[k]);
  });

  it("should leave the eBatt default metadata unchanged, with or without an origin", () => {
    const expected = { ...EBATT_BASE, icons: DEFAULT_TENANT_ICONS };
    expect(brandMetadata(EBATT_BASE, DEFAULT_TENANT_BRAND)).toEqual(expected);
    expect(brandMetadata(EBATT_BASE, { ...DEFAULT_TENANT_BRAND, origin: "https://ebatt.ai" })).toEqual(expected);
  });

  it("should link no manifest for a branded tenant without its own, rather than eBatt's", () => {
    const result = brandMetadata(EBATT_BASE, FIXTURE_BRAND);
    expect(result.manifest).toBeNull();
    expect(result.icons).toBe(DEFAULT_TENANT_ICONS);
    expect(withoutOrigin(result, "https://pw-fixture.test")).not.toMatch(/ebatt/i);
  });

  it("should omit the canonical and og:url when the tenant domain is malformed", () => {
    const result = brandMetadata(EBATT_BASE, { ...FIXTURE_BRAND, displayName: "Acme", origin: null });
    expect(result.alternates).toBeNull();
    expect(result.openGraph).toHaveProperty("url", undefined);
    expect(JSON.stringify(result)).not.toMatch(/ebatt/i);
  });

  it("should build an origin only from a bare lowercase hostname", () => {
    for (const d of ["kereru.example", "pw-fixture.test", "ebatt.ai"]) expect(tenantOrigin(d)).toBe(`https://${d}`);
    for (const d of ["", "localhost", "a.test:8788", "a.test/x", "https://a.test", "A.TEST", 'a.test"><script>']) {
      expect(tenantOrigin(d), d).toBeNull();
    }
  });

  it("should return a tenant's row manifest and null when the row has none", () => {
    expect(tenantManifest("/tenants/kereru/manifest.json")).toBe("/tenants/kereru/manifest.json");
    expect(tenantManifest(null)).toBeNull();
  });
});

describe("kereru brand (EBATT-947)", () => {
  it("should give Kereru its own SVG mark and its own manifest", () => {
    const result = brandMetadata(BASE, { ...DEFAULT_TENANT_BRAND, tenantId: "kereru",
      displayName: "Kereru Power", productName: "Kereru Power Standby DC Power System Configurator",
      iconUrl: "/tenants/kereru/icon.svg", manifestUrl: "/tenants/kereru/manifest.json" });
    expect(result.manifest).toBe("/tenants/kereru/manifest.json");
    expect(result.icons).toEqual({ icon: { url: "/tenants/kereru/icon.svg", type: "image/svg+xml" } });
  });

  it("should give the Kereru manifest its short name, its SVG mark and the app colours", () => {
    const m = JSON.parse(readFileSync(join(PUBLIC, "tenants", "kereru", "manifest.json"), "utf8"));
    const app = JSON.parse(readFileSync(join(PUBLIC, "manifest.json"), "utf8"));
    expect(m.short_name).toBe("Kereru Power");
    expect(m.icons).toEqual([{ src: "/tenants/kereru/icon.svg", sizes: "any", type: "image/svg+xml" }]);
    expect(iconPaths(tenantIcons("/tenants/kereru/icon.svg"))).toEqual([m.icons[0].src]);
    expect([m.background_color, m.theme_color]).toEqual([app.background_color, app.theme_color]);
  });
});

describe("brandedDescription (EBATT-BUGFIX-1516)", () => {
  it("should append 'by <displayName>' when the product name does not contain it", () => {
    expect(brandedDescription("Rack Planner", "Acme")).toBe("Rack Planner by Acme.");
  });

  it("should use the product name alone when it contains the display name case-insensitively", () => {
    expect(brandedDescription("ACME Configurator", "Acme")).toBe("ACME Configurator.");
  });

  it("should never produce a dangling ' by .' for an empty display name (intended: every string contains '')", () => {
    expect(brandedDescription("X", "")).toBe("X.");
  });
});
