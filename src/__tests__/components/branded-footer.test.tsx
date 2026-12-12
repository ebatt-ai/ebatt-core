// @vitest-environment jsdom
/**
 * EBATT-895 Sprint 2 (SPEC §5 cases 1–6): SiteFooter picks BrandedFooter only for a site whose
 * `brandedHome` setting is on, and BrandedFooter keeps eBatt Limited's legal row reachable (R6)
 * while dropping the eBatt wordmark, contact addresses, "The project" column and AGPL sentence.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { TenantBrand } from "@/lib/api/tenant";
import { DEFAULT_SITE_SETTINGS, type SiteSettings } from "@/lib/tenant/site-settings";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [key: string]: unknown }) =>
    React.createElement("a", { href, ...rest }, children),
}));

import { SiteFooter } from "@/components/layout/BrandedFooter";

const DEFAULT_BRAND: TenantBrand = {
  tenantId: "ebatt",
  displayName: "eBatt.ai",
  productName: null,
  logoUrl: null,
  primaryColorHex: null,
};

const BRANDED_BRAND: TenantBrand = {
  tenantId: "ra-bs-home",
  displayName: "RA Site",
  productName: "RA Product",
  logoUrl: "/tenants/kereru/logo.svg",
  primaryColorHex: null,
};

const TOOL_ORDER = ["dc-system-configurator", "ieee-485-battery-sizing", "hydrogen-venting-calculator"];
const TOOL_LABELS: Readonly<Record<string, string>> = {
  "dc-system-configurator": "DC System Configurator",
  "ieee-485-battery-sizing": "IEEE 485 Battery Sizing",
  "hydrogen-venting-calculator": "Hydrogen Venting",
};

function settingsWith(overrides: Partial<SiteSettings> = {}): SiteSettings {
  return { ...DEFAULT_SITE_SETTINGS, ...overrides };
}

function brandedBrand(overrides: Partial<TenantBrand> = {}): TenantBrand {
  return { ...BRANDED_BRAND, ...overrides };
}

function renderFooter(brand: TenantBrand): HTMLElement {
  return render(<SiteFooter brand={brand} />).container;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SiteFooter / BrandedFooter (EBATT-895 Sprint 2)", () => {
  it("should render eBatt's Footer for the default brand and every settings-off site (case 1)", () => {
    const sites: TenantBrand[] = [
      DEFAULT_BRAND,
      { ...BRANDED_BRAND, settings: DEFAULT_SITE_SETTINGS },
      {
        ...DEFAULT_BRAND,
        settings: settingsWith({ brandedHome: true }),
      },
    ];
    for (const brand of sites) {
      const container = renderFooter(brand);
      expect(container.querySelector("[data-branded-footer]")).toBeNull();
      expect(container.textContent).toContain("The engineering core is open source under the AGPL.");
      expect(container.textContent).toContain("info@ebatt.ai");
      cleanup();
    }
  });

  it("should render BrandedFooter with no eBatt-only footer copy (case 2)", () => {
    const container = renderFooter(brandedBrand({ settings: settingsWith({ brandedHome: true }) }));
    expect(container.querySelector("[data-branded-footer]")).not.toBeNull();
    const text = container.textContent ?? "";
    for (const omitted of ["AGPL", "info@ebatt.ai", "support@ebatt.ai", "The project", "eBatt.ai"]) {
      expect(text).not.toContain(omitted);
    }
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    for (const href of ["/commercial-licence", "/pricing", "/open-source"]) {
      expect(hrefs).not.toContain(href);
    }
  });

  it("should keep the legal row reachable with the current year (case 3)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T00:00:00Z"));
    const container = renderFooter(brandedBrand({ settings: settingsWith({ brandedHome: true }) }));
    const powered = [...container.querySelectorAll("a")].find((a) => a.textContent === "Powered by eBatt");
    expect(powered).toHaveAttribute("href", "https://ebatt.ai");
    expect(container.textContent).toContain("© 2026 eBatt Limited");
    const privacy = [...container.querySelectorAll("a")].find((a) => a.textContent === "Privacy Policy");
    const terms = [...container.querySelectorAll("a")].find((a) => a.textContent === "Terms of Service");
    expect(privacy).toHaveAttribute("href", "/privacy");
    expect(terms).toHaveAttribute("href", "/terms");
  });

  it("should show the logo and the product name, plus the display name only when it differs (case 4)", () => {
    const container = renderFooter(brandedBrand({ settings: settingsWith({ brandedHome: true }) }));
    expect(container.querySelector("img")).toHaveAttribute("src", "/tenants/kereru/logo.svg");
    expect(container.textContent).toContain("RA Product");
    expect(container.textContent).toContain("RA Site");
    cleanup();

    const noLogo = renderFooter(brandedBrand({
      settings: settingsWith({ brandedHome: true }),
      logoUrl: null,
      productName: null,
    }));
    expect(noLogo.querySelector("img")).toBeNull();
    expect(noLogo.textContent).toContain("RA Site");
    cleanup();

    const sameName = renderFooter(brandedBrand({
      settings: settingsWith({ brandedHome: true }),
      productName: "RA Site",
    }));
    const secondLine = [...sameName.querySelectorAll("p")].filter((p) => p.textContent === "RA Site");
    expect(secondLine).toHaveLength(0);
  });

  it("should link Home then one footer-tool entry per homeTools slug in order (case 5)", () => {
    const container = renderFooter(brandedBrand({ settings: settingsWith({ brandedHome: true }) }));
    const links = [...container.querySelectorAll("nav a")];
    expect(links[0]).toHaveAttribute("href", "/");
    expect(links[0].textContent).toBe("Home");
    const tools = [...container.querySelectorAll("[data-footer-tool]")];
    expect(tools.map((a) => a.getAttribute("data-footer-tool"))).toEqual(TOOL_ORDER);
    for (const tool of tools) {
      const slug = tool.getAttribute("data-footer-tool") ?? "";
      expect(tool).toHaveAttribute("href", `/tools/${slug}`);
      expect(tool.textContent).toBe(TOOL_LABELS[slug]);
    }
    cleanup();

    const one = renderFooter(brandedBrand({
      settings: settingsWith({ brandedHome: true, homeTools: ["ieee-485-battery-sizing"] }),
    }));
    expect(one.querySelectorAll("[data-footer-tool]")).toHaveLength(1);
  });

  it("should carry no RA-PW wordmark or header-logo class (case 6)", () => {
    const container = renderFooter(brandedBrand({ settings: settingsWith({ brandedHome: true }) }));
    const wordmarks = [...container.querySelectorAll("*")].filter(
      (el) => el.className === "text-xl font-bold text-gradient",
    );
    expect(wordmarks).toEqual([]);
    const logos = [...container.querySelectorAll("img")].filter(
      (img) => ["h-8 w-auto", "h-6 w-auto"].includes(img.className),
    );
    expect(logos).toEqual([]);
  });
});
