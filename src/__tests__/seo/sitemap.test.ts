/**
 * EBATT-998 Sprint 2 §5 tests 1–5 and amendment A2: the host-aware sitemap and the pure composer.
 * The request brand is a hoisted mutable value so both tenant branches run without a Worker binding,
 * as metadata.test.ts does for SA_1.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestTenantBrand } from "@/lib/tenant/brand";

const mocks = vi.hoisted(() => ({ brand: null as unknown as RequestTenantBrand }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/tenant/brand", () => ({ getRequestTenantBrand: async () => mocks.brand }));

import sitemap from "@/app/sitemap";
import { sitemapEntries } from "@/lib/seo/sitemap-entries";

const DEFAULT_BRAND: RequestTenantBrand = {
  tenantId: "ebatt",
  displayName: "eBatt.ai",
  productName: null,
  logoUrl: null,
  primaryColorHex: null,
  origin: "https://ebatt.ai",
};
const DEFAULT_NO_ORIGIN: RequestTenantBrand = { ...DEFAULT_BRAND, origin: undefined };
const TENANT_BRAND: RequestTenantBrand = {
  tenantId: "kereru",
  displayName: "Kereru",
  productName: "Kereru Battery",
  logoUrl: null,
  primaryColorHex: null,
  origin: "https://kereru.example",
};
const TENANT_NO_ORIGIN: RequestTenantBrand = { ...TENANT_BRAND, origin: null };

const EBATT = "https://ebatt.ai";
const ADR_PREFIX = `${EBATT}/methodology/adr/`;
const ADR_015 = `${ADR_PREFIX}ADR-015-section-method-adjudication`;

beforeEach(() => {
  mocks.brand = DEFAULT_BRAND;
});

describe("sitemap (EBATT-998)", () => {
  it("should list 32 entries at ebatt.ai with /batteries once, the dated ADR-015 and no battery child (case 1)", async () => {
    const entries = await sitemap();
    expect(entries).toHaveLength(32);
    for (const entry of entries) {
      expect(entry.url.startsWith(EBATT), entry.url).toBe(true);
    }
    expect(entries.filter((entry) => entry.url === `${EBATT}/batteries`)).toHaveLength(1);
    const adr = entries.filter((entry) => entry.url === ADR_015);
    expect(adr).toHaveLength(1);
    expect(adr[0].lastModified).toBe("2026-08-22");
    expect(entries.some((entry) => entry.url.startsWith(`${EBATT}/batteries/`))).toBe(false);
  });

  it("should fall back to DEFAULT_ORIGIN when the default tenant has no origin (case 2)", async () => {
    mocks.brand = DEFAULT_NO_ORIGIN;
    const entries = await sitemap();
    expect(entries).toHaveLength(32);
    for (const entry of entries) {
      expect(entry.url.startsWith(EBATT), entry.url).toBe(true);
    }
  });

  it("should list only the tenant's 12 routes at its origin (case 3)", async () => {
    mocks.brand = TENANT_BRAND;
    const entries = await sitemap();
    expect(entries).toHaveLength(12);
    for (const entry of entries) {
      expect(entry.url).not.toContain("ebatt.ai");
    }
    const urls = entries.map((entry) => entry.url);
    expect(urls).toContain("https://kereru.example");
    expect(urls).toContain("https://kereru.example/tools");
    for (const companyPath of ["/pricing", "/about", "/methodology/adr"]) {
      expect(
        urls.some(
          (url) =>
            url === `https://kereru.example${companyPath}` ||
            url.startsWith(`https://kereru.example${companyPath}/`),
        ),
        companyPath,
      ).toBe(false);
    }
    expect(urls.some((url) => url.includes("/methodology/adr/"))).toBe(false);
  });

  it("should return no URLs for a tenant with no usable origin (case 4)", async () => {
    mocks.brand = TENANT_NO_ORIGIN;
    await expect(sitemap()).resolves.toEqual([]);
  });

  it("should be stable across two calls and date only the seven records (case 5)", async () => {
    const first = await sitemap();
    const second = await sitemap();
    expect(second).toEqual(first);
    const recordUrls = new Set(
      first.filter((entry) => entry.url.startsWith(ADR_PREFIX)).map((entry) => entry.url),
    );
    expect(recordUrls.size).toBe(7);
    for (const entry of first) {
      if (!recordUrls.has(entry.url)) expect(entry.lastModified).toBeUndefined();
    }
  });

  it("should compose 32 default and 12 tenant entries from the pure module alone (A2)", () => {
    expect(sitemapEntries(EBATT, false)).toHaveLength(32);
    expect(sitemapEntries("https://kereru.example", true)).toHaveLength(12);
  });
});
