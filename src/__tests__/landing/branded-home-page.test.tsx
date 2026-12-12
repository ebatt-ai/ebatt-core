// @vitest-environment jsdom
/**
 * EBATT-895 Sprint 1 (SPEC §5 cases 1–7): BrandedHomePage renders only what the tenant row and
 * its settings carry — the product name, the tagline or S-2, S-3 only when siteVendorOnly, and one
 * card per homeTools slug — with no eBatt identity and no speed claim (R4/R5).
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

import BrandedHomePage from "@/components/landing/BrandedHomePage";

const BRAND: TenantBrand = {
  tenantId: "ra-bs-home",
  displayName: "RA Site",
  productName: "RA Product",
  logoUrl: "/tenants/kereru/logo.svg",
  primaryColorHex: null,
};

const S2 = "Engineering calculators for standby battery and DC power systems.";
const S3 = "A quote request made on this site goes to RA Site.";
const TOOL_ORDER = ["dc-system-configurator", "ieee-485-battery-sizing", "hydrogen-venting-calculator"];
const CARD_COPY: Readonly<Record<string, { title: string; text: string }>> = {
  "dc-system-configurator": {
    title: "DC System Configurator",
    text: "Pick a standard DC power system for your load and battery autonomy.",
  },
  "ieee-485-battery-sizing": {
    title: "IEEE 485 Battery Sizing",
    text: "Size a stationary battery to IEEE 485 from a duty cycle.",
  },
  "hydrogen-venting-calculator": {
    title: "Hydrogen Venting",
    text: "Calculate battery-room ventilation to EN 50272-2.",
  },
};
const EBATT_CLAIMS = ["world", "minutes", "weeks", "ebatt.ai", "quote engine"];

function settingsWith(overrides: Partial<SiteSettings> = {}): SiteSettings {
  return { ...DEFAULT_SITE_SETTINGS, ...overrides };
}

function renderPage(overrides: Partial<SiteSettings> = {}, brand: TenantBrand = BRAND): HTMLElement {
  return render(<BrandedHomePage brand={brand} settings={settingsWith(overrides)} />).container;
}

afterEach(() => {
  cleanup();
});

describe("BrandedHomePage (EBATT-895 Sprint 1)", () => {
  it("should render exactly one h1 with the product name and the tenant logo (case 1)", () => {
    const container = renderPage();
    const headings = container.querySelectorAll("h1");
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe("RA Product");
    const logo = container.querySelector("img");
    expect(logo).toHaveAttribute("src", "/tenants/kereru/logo.svg");
  });

  it("should use the S-2 lede when homeTagline is null, else the tagline (case 2)", () => {
    const withoutTagline = renderPage({ homeTagline: null });
    expect(withoutTagline.textContent).toContain(S2);
    cleanup();
    const withTagline = renderPage({ homeTagline: "RA tagline." });
    expect(withTagline.textContent).toContain("RA tagline.");
    expect(withTagline.textContent).not.toContain(S2);
  });

  it("should render the S-3 sentence only when siteVendorOnly is set (case 3)", () => {
    const off = renderPage({ siteVendorOnly: false });
    expect(off.querySelector("[data-site-vendor-sentence]")).toBeNull();
    expect(off.textContent).not.toContain("goes to");
    cleanup();
    const on = renderPage({ siteVendorOnly: true });
    expect(on.querySelector("[data-site-vendor-sentence]")?.textContent).toBe(S3);
  });

  it("should render one card per homeTools slug, in the stored order (case 4)", () => {
    const container = renderPage();
    const cards = [...container.querySelectorAll("[data-home-tool]")];
    expect(cards.map((card) => card.getAttribute("data-home-tool"))).toEqual(TOOL_ORDER);
    for (const card of cards) {
      const slug = card.getAttribute("data-home-tool") ?? "";
      expect(card.querySelector("h2")?.textContent).toBe(CARD_COPY[slug].title);
      expect(card.querySelector("p")?.textContent).toBe(CARD_COPY[slug].text);
      const link = card.querySelector("a");
      expect(link).toHaveAttribute("href", `/tools/${slug}`);
      expect(link?.textContent).toBe("Open");
    }
    cleanup();
    const one = renderPage({ homeTools: ["hydrogen-venting-calculator"] });
    expect(one.querySelectorAll("[data-home-tool]")).toHaveLength(1);
  });

  it("should carry no eBatt identity or speed claim in any combination (case 5)", () => {
    const taglines: Array<string | null> = [null, "RA tagline."];
    const vendorFlags = [false, true];
    const toolLists: SiteSettings["homeTools"][] = [DEFAULT_SITE_SETTINGS.homeTools, ["ieee-485-battery-sizing"]];
    for (const homeTagline of taglines) {
      for (const siteVendorOnly of vendorFlags) {
        for (const homeTools of toolLists) {
          const container = renderPage({ homeTagline, siteVendorOnly, homeTools });
          const text = (container.textContent ?? "").toLowerCase();
          for (const claim of EBATT_CLAIMS) expect(text).not.toContain(claim);
          cleanup();
        }
      }
    }
  });

  it("should render no JSON-LD, eBatt size marker, background image or header-logo class (case 6)", () => {
    const container = renderPage();
    expect(container.querySelector('script[type="application/ld+json"]')).toBeNull();
    expect(container.querySelector("[data-ebatt-size]")).toBeNull();
    const styled = [...container.querySelectorAll("[style]")];
    expect(styled.filter((el) => (el.getAttribute("style") ?? "").includes("landing-bg.png"))).toEqual([]);
    const logos = [...container.querySelectorAll("img")];
    expect(logos.filter((img) => ["h-8 w-auto", "h-6 w-auto"].includes(img.className))).toEqual([]);
  });

  it("should omit the logo when logoUrl is null and fall back to the display name (case 7)", () => {
    const container = renderPage({}, { ...BRAND, logoUrl: null, productName: null });
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe("RA Site");
  });
});
