/**
 * EBATT-895 Sprint 1 (SPEC §5 cases 8–11): Home() renders BrandedHomePage only for a brand whose
 * settings have brandedHome on; the default tenant, the settings-off brand and tenant `ebatt` keep
 * the existing Cosmic/Legacy switch unchanged (R1/R2).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { TenantBrand } from "@/lib/api/tenant";
import { DEFAULT_SITE_SETTINGS, type SiteSettings } from "@/lib/tenant/site-settings";

const mocks = vi.hoisted(() => ({
  brand: null as unknown as TenantBrand,
  ui: "cosmic" as "cosmic" | "legacy",
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/tenant/brand", () => ({ getRequestTenantBrand: async () => mocks.brand }));
vi.mock("@/lib/flags/ui-flag", () => ({ readUiFlag: async () => mocks.ui }));
vi.mock("@/app/CosmicHomePage", () => ({ default: function CosmicHomePage() { return null; } }));
vi.mock("@/app/LegacyHomePage", () => ({ default: function LegacyHomePage() { return null; } }));
vi.mock("@/components/landing/BrandedHomePage", () => ({
  default: function BrandedHomePage() { return null; },
}));

import Home from "@/app/page";
import CosmicHomePage from "@/app/CosmicHomePage";
import LegacyHomePage from "@/app/LegacyHomePage";
import BrandedHomePage from "@/components/landing/BrandedHomePage";

const DEFAULT_BRAND: TenantBrand = {
  tenantId: "ebatt",
  displayName: "eBatt.ai",
  productName: null,
  logoUrl: null,
  primaryColorHex: null,
};

const BRANDED_HOME_SETTINGS: SiteSettings = { ...DEFAULT_SITE_SETTINGS, brandedHome: true };

afterEach(() => {
  mocks.ui = "cosmic";
});

async function renderHome(): Promise<ReactElement> {
  return Home();
}

describe("Home() branded switch (EBATT-895 Sprint 1)", () => {
  it("should keep the Cosmic/Legacy switch for the default brand (case 8)", async () => {
    mocks.brand = DEFAULT_BRAND;
    mocks.ui = "cosmic";
    expect((await renderHome()).type).toBe(CosmicHomePage);
    mocks.ui = "legacy";
    expect((await renderHome()).type).toBe(LegacyHomePage);
  });

  it("should keep the switch for a branded brand on default settings (case 9)", async () => {
    mocks.brand = { ...DEFAULT_BRAND, tenantId: "ra-bs-home", productName: "RA Product", settings: DEFAULT_SITE_SETTINGS };
    mocks.ui = "cosmic";
    expect((await renderHome()).type).toBe(CosmicHomePage);
    mocks.ui = "legacy";
    expect((await renderHome()).type).toBe(LegacyHomePage);
  });

  it("should render BrandedHomePage with the brand and settings when brandedHome is on (case 10)", async () => {
    const brand: TenantBrand = {
      ...DEFAULT_BRAND,
      tenantId: "ra-bs-home",
      displayName: "RA Site",
      productName: "RA Product",
      settings: BRANDED_HOME_SETTINGS,
    };
    mocks.brand = brand;
    for (const ui of ["cosmic", "legacy"] as const) {
      mocks.ui = ui;
      const element = await renderHome();
      expect(element.type).toBe(BrandedHomePage);
      const props = element.props as { brand: TenantBrand; settings: SiteSettings };
      expect(props.brand).toBe(brand);
      expect(props.settings).toBe(BRANDED_HOME_SETTINGS);
    }
  });

  it("should keep the Cosmic switch for tenant ebatt even with a hand-written brandedHome (case 11)", async () => {
    mocks.brand = { ...DEFAULT_BRAND, settings: BRANDED_HOME_SETTINGS };
    mocks.ui = "cosmic";
    expect((await renderHome()).type).toBe(CosmicHomePage);
  });
});
