/**
 * EBATT-995 Sprint 1: the one-canonical helper and the company-page list. The request brand is a
 * hoisted mutable value so every branch of `canonicalOrigin` is exercised without a Worker binding.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestTenantBrand } from "@/lib/tenant/brand";

const mocks = vi.hoisted(() => ({ brand: null as unknown as RequestTenantBrand }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/tenant/brand", () => ({ getRequestTenantBrand: async () => mocks.brand }));

import { isCompanyPage } from "@/lib/seo/company-pages";
import {
  DEFAULT_ORIGIN,
  normalisePath,
  pageMetadata,
  requestSiteOrigin,
} from "@/lib/seo/metadata";

const DEFAULT_BRAND: RequestTenantBrand = {
  tenantId: "ebatt",
  displayName: "eBatt.ai",
  productName: null,
  logoUrl: null,
  primaryColorHex: null,
};

const TENANT_BRAND: RequestTenantBrand = {
  tenantId: "kereru",
  displayName: "Kereru",
  productName: "Kereru Battery",
  logoUrl: null,
  primaryColorHex: null,
  origin: "https://kereru.example",
};

beforeEach(() => {
  mocks.brand = DEFAULT_BRAND;
});

describe("pageMetadata canonical", () => {
  it("should canonicalise a product path to the default origin and inherit the layout robots (case 1)", async () => {
    const metadata = await pageMetadata({ path: "/tools" });
    expect(metadata.alternates).toEqual({ canonical: "https://ebatt.ai/tools" });
    expect(metadata.robots).toBeUndefined();
  });

  it("should canonicalise a product path to the answering tenant's origin (case 2)", async () => {
    mocks.brand = TENANT_BRAND;
    const metadata = await pageMetadata({ path: "/tools" });
    expect(metadata.alternates).toEqual({ canonical: "https://kereru.example/tools" });
  });

  it("should keep eBatt's canonical on a company page on a tenant host (case 3)", async () => {
    mocks.brand = TENANT_BRAND;
    const metadata = await pageMetadata({ path: "/pricing" });
    expect(metadata.alternates).toEqual({ canonical: "https://ebatt.ai/pricing" });
  });

  it("should emit the bare origin for the home page (case 4, amendment A1)", async () => {
    const metadata = await pageMetadata({ path: "/" });
    expect(metadata.alternates).toEqual({ canonical: "https://ebatt.ai" });
  });

  it("should omit the canonical when a tenant has no usable origin (case 5)", async () => {
    mocks.brand = { ...TENANT_BRAND, origin: null };
    const metadata = await pageMetadata({ path: "/tools" });
    expect(metadata.alternates).toBeUndefined();
    expect(metadata.robots).toBeUndefined();
  });

  it("should return title and description unchanged (case 12)", async () => {
    const metadata = await pageMetadata({ path: "/tools", title: "T", description: "D" });
    expect(metadata.title).toBe("T");
    expect(metadata.description).toBe("D");
  });
});

describe("pageMetadata noindex", () => {
  it("should set noindex/nofollow and no canonical when no path is given (case 6)", async () => {
    const metadata = await pageMetadata({ index: false });
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates).toBeUndefined();
  });

  it("should keep the canonical of a published noindex/follow record (case 7)", async () => {
    const metadata = await pageMetadata({
      index: false,
      follow: true,
      path: "/trust/first-claim",
    });
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.alternates).toEqual({
      canonical: "https://ebatt.ai/trust/first-claim",
    });
  });
});

describe("pageMetadata path contract", () => {
  it("should reject an indexable call without a path but accept a noindex one (case 9)", async () => {
    await expect(pageMetadata({})).rejects.toThrow(/path is required/);
    await expect(pageMetadata({ index: false })).resolves.toMatchObject({
      robots: { index: false, follow: false },
    });
  });
});

describe("normalisePath", () => {
  it("should drop the query and hash, add a leading slash and map empty to root (case 8)", () => {
    expect(normalisePath("/a?b#c")).toBe("/a");
    expect(normalisePath("a")).toBe("/a");
    expect(normalisePath("")).toBe("/");
  });
});

describe("requestSiteOrigin (EBATT-998 Sprint 2)", () => {
  it("should keep the default tenant's own origin", () => {
    expect(requestSiteOrigin({ ...DEFAULT_BRAND, origin: "https://www.ebatt.ai" })).toBe(
      "https://www.ebatt.ai",
    );
  });

  it("should fall back to DEFAULT_ORIGIN on the default tenant with no origin", () => {
    expect(DEFAULT_ORIGIN).toBe("https://ebatt.ai");
    expect(requestSiteOrigin(DEFAULT_BRAND)).toBe(DEFAULT_ORIGIN);
  });

  it("should name the tenant's origin", () => {
    expect(requestSiteOrigin(TENANT_BRAND)).toBe("https://kereru.example");
  });

  it("should return null for a tenant with no usable origin", () => {
    expect(requestSiteOrigin({ ...TENANT_BRAND, origin: null })).toBeNull();
  });
});

describe("isCompanyPage", () => {
  it("should match company prefixes and their subpaths only (case 10)", () => {
    for (const path of ["/features", "/features/issues", "/methodology/adr/x", "/trust/en-50272-2"]) {
      expect(isCompanyPage(path), path).toBe(true);
    }
    for (const path of ["/about-us", "/contact", "/tools"]) {
      expect(isCompanyPage(path), path).toBe(false);
    }
  });
});
