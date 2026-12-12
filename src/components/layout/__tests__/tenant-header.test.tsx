// @vitest-environment jsdom
/**
 * EBATT-585 Sprint 3 (DSC-PW-S1) — tenant brand in both header variants.
 * Without a provider each header renders the eBatt logo block unchanged; inside
 * TenantBrandProvider it shows the tenant logo and product name (SPEC §4.5).
 * EBATT-596 (#1409): the name takes the brand colour only at ≥ 4.5:1 on that header; otherwise an aria-hidden accent bar carries it.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { TenantBrand } from "@/lib/api/tenant";
import { contrastRatio, WCAG_AA_TEXT_CONTRAST } from "@/lib/api/tenant";
import { TenantBrandProvider } from "@/components/layout/TenantBrandProvider";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => ({ state: "unauthenticated", isAdmin: false, user: null }),
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: null,
    status: "idle",
    error: null,
    activate: vi.fn(),
    deactivate: vi.fn(),
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    createProject: vi.fn(),
    archiveActive: vi.fn(),
    listProjects: vi.fn(async () => []),
  }),
}));

// LegacyHeader imports X as well as Menu.
vi.mock("lucide-react", () => ({
  Menu: (props: Record<string, unknown>) => React.createElement("svg", { "data-testid": "icon-menu", ...props }),
  X: (props: Record<string, unknown>) => React.createElement("svg", { "data-testid": "icon-x", ...props }),
}));

vi.mock("@/components/shared/OfflineIndicator", () => ({
  default: () => React.createElement("div", { "data-testid": "offline-indicator" }),
}));

vi.mock("@/components/layout/ProjectNavChip", () => ({
  default: () => React.createElement("div", { "data-testid": "project-nav-chip-stub" }),
}));

vi.mock("@/components/layout/AccountMenu", () => ({
  default: () => React.createElement("div", { "data-testid": "account-menu-stub" }),
}));

import LegacyHeader from "@/components/layout/LegacyHeader";
import CosmicHeader from "@/components/layout/CosmicHeader";

const FIXTURE_BRAND: TenantBrand = {
  tenantId: "ra-pw-fixture",
  displayName: "RA PW Fixture Co",
  productName: "RA PW Fixture",
  logoUrl: "/icons/icon-192x192.png",
  primaryColorHex: "#123456",
};
const BARE_BRAND: TenantBrand = { ...FIXTURE_BRAND, productName: null, logoUrl: null, primaryColorHex: null };
// #1409 (EBATT-596): the fictional Kereru tenant. #2f6f5e is ~3.28:1 on #060d1f and ~3.02:1 on #0f172a.
const KERERU_NAME = "Kereru Power Standby DC Power System Configurator";
const KERERU_BRAND: TenantBrand = {
  tenantId: "kereru", displayName: "Kereru Power", productName: KERERU_NAME,
  logoUrl: "/tenants/kereru/logo.svg", primaryColorHex: "#2f6f5e",
};
// 12.80:1 on #060d1f, 11.81:1 on #0f172a — legible on both headers.
const BRIGHT_BRAND: TenantBrand = { ...FIXTURE_BRAND, primaryColorHex: "#ffcc00" };

function accentOf(link: HTMLElement): HTMLElement | null {
  return link.querySelector<HTMLElement>("[data-brand-accent]");
}

/**
 * The innermost span whose text is the tenant name. CosmicHeader wraps the name in a lockup span
 * with the same textContent, which nameSpan() returns first; the style sits on the inner one.
 */
function brandNameSpan(link: HTMLElement, text: string): HTMLElement {
  const spans = Array.from(link.querySelectorAll("span")).filter((el) => el.textContent === text);
  const span = spans[spans.length - 1];
  if (!span) throw new Error(`name span "${text}" not rendered`);
  return span;
}

function renderHeader(Header: () => React.ReactElement, brand?: TenantBrand): HTMLElement {
  const ui = brand ? <TenantBrandProvider brand={brand}><Header /></TenantBrandProvider> : <Header />;
  return render(ui).container;
}

function homeLink(container: HTMLElement): HTMLAnchorElement {
  const link = container.querySelector<HTMLAnchorElement>('header a[href="/"]');
  if (!link) throw new Error("home link not rendered");
  return link;
}

/** The span that carries the tenant name text inside the home link. */
function nameSpan(link: HTMLElement, text: string): HTMLElement {
  const span = Array.from(link.querySelectorAll("span")).find((el) => el.textContent === text);
  if (!span) throw new Error(`name span "${text}" not rendered`);
  return span;
}

afterEach(() => {
  cleanup();
});

describe("LegacyHeader tenant brand (EBATT-585 Sprint 3)", () => {
  it("should render the eBatt name and e tile when no provider is mounted", () => {
    const container = renderHeader(LegacyHeader);
    const link = homeLink(container);
    expect(link.textContent).toContain("eBatt.ai");
    expect(nameSpan(link, "e")).toBeTruthy();
    expect(container.querySelector("header img")).toBeNull();
  });

  it("should render the tenant logo and coloured product name when the brand is complete", () => {
    const container = renderHeader(LegacyHeader, BRIGHT_BRAND);
    const link = homeLink(container);
    const img = link.querySelector('img[src="/icons/icon-192x192.png"]');
    expect(img).not.toBeNull();
    expect(img?.getAttribute("alt")).toBe("");
    expect(link.textContent).toContain("RA PW Fixture");
    expect(container.querySelector("header")?.textContent).not.toContain("eBatt.ai");
    expect(nameSpan(link, "RA PW Fixture").style.color).toBe("var(--brand-primary)");
  });

  it("should fall back to displayName and the e tile when only the tenant name is set", () => {
    const container = renderHeader(LegacyHeader, BARE_BRAND);
    const link = homeLink(container);
    expect(link.textContent).toContain("RA PW Fixture Co");
    expect(nameSpan(link, "e")).toBeTruthy();
    expect(container.querySelector("header img")).toBeNull();
    expect(nameSpan(link, "RA PW Fixture Co").hasAttribute("style")).toBe(false);
  });
});

describe("CosmicHeader tenant brand (EBATT-585 Sprint 3)", () => {
  it("should render the eBatt mark with the eBatt aria-label when no provider is mounted", () => {
    const link = homeLink(renderHeader(CosmicHeader));
    expect(link.getAttribute("aria-label")).toBe("eBatt.ai home");
    expect(link.querySelector('[data-ebatt-size="md"]')).not.toBeNull();
  });

  it("should render the tenant logo and name instead of the eBatt mark when the brand is complete", () => {
    const container = renderHeader(CosmicHeader, FIXTURE_BRAND);
    const link = homeLink(container);
    expect(link.getAttribute("aria-label")).toBe("RA PW Fixture home");
    expect(link.querySelector('img[src="/icons/icon-192x192.png"]')).not.toBeNull();
    expect(container.querySelector("header [data-ebatt-size]")).toBeNull();
  });

  it("should leave the name span unstyled when the tenant has no primary colour", () => {
    const link = homeLink(renderHeader(CosmicHeader, { ...FIXTURE_BRAND, primaryColorHex: null }));
    expect(nameSpan(link, "RA PW Fixture").hasAttribute("style")).toBe(false);
  });
});

describe("contrastRatio (EBATT-596 / #1409)", () => {
  it("should return 21 for white on black in either order", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 10);
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 10);
  });

  it("should return 1 for identical colours", () => {
    expect(contrastRatio("#2f6f5e", "#2f6f5e")).toBe(1);
  });

  it("should place the WCAG reference greys either side of the 4.5:1 AA threshold", () => {
    expect(WCAG_AA_TEXT_CONTRAST).toBe(4.5);
    expect(contrastRatio("#767676", "#ffffff")).toBeGreaterThanOrEqual(WCAG_AA_TEXT_CONTRAST);
    expect(contrastRatio("#777777", "#ffffff")).toBeLessThan(WCAG_AA_TEXT_CONTRAST);
  });

  it.each(["#060d1f", "#0f172a"])("should rate Kereru Power #2f6f5e on %s below 4.5:1 but at least 3:1", (bg) => {
    const ratio = contrastRatio("#2f6f5e", bg);
    expect(ratio).toBeLessThan(WCAG_AA_TEXT_CONTRAST);
    expect(ratio).toBeGreaterThanOrEqual(3);
  });

  it.each(["#abc", "#1234567", "red", ""])("should fail closed with NaN for the malformed colour %j", (bad) => {
    expect(contrastRatio(bad, "#000000")).toBeNaN();
  });

  it("should keep --bg-deep at the #060d1f CosmicHeader mirrors", () => {
    const css = readFileSync(resolve(process.cwd(), "src/app/globals.css"), "utf8");
    expect(css).toMatch(/--bg-deep:\s*#060d1f;/);
  });
});

describe.each([
  ["LegacyHeader", LegacyHeader],
  ["CosmicHeader", CosmicHeader],
] as const)("%s brand colour contrast (EBATT-596 / #1409)", (_name, Header) => {
  it("should keep the Kereru Power name in ink and put #2f6f5e on an aria-hidden accent bar", () => {
    const link = homeLink(renderHeader(Header, KERERU_BRAND));
    expect(brandNameSpan(link, KERERU_NAME).hasAttribute("style")).toBe(false);
    const accent = accentOf(link);
    expect(accent).not.toBeNull();
    expect(accent?.getAttribute("aria-hidden")).toBe("true");
    expect(accent?.style.backgroundColor).toBe("var(--brand-primary)");
  });

  it("should move the RA fixture #123456 off the name and onto the accent bar", () => {
    const link = homeLink(renderHeader(Header, FIXTURE_BRAND));
    expect(brandNameSpan(link, "RA PW Fixture").style.color).toBe("");
    expect(accentOf(link)).not.toBeNull();
  });

  it("should colour the name and render no accent bar when the brand colour reaches 4.5:1", () => {
    const link = homeLink(renderHeader(Header, BRIGHT_BRAND));
    expect(brandNameSpan(link, "RA PW Fixture").style.color).toBe("var(--brand-primary)");
    expect(accentOf(link)).toBeNull();
  });

  it("should render no accent bar without a primary colour or without a provider", () => {
    expect(accentOf(homeLink(renderHeader(Header, { ...FIXTURE_BRAND, primaryColorHex: null })))).toBeNull();
    cleanup();
    expect(accentOf(homeLink(renderHeader(Header)))).toBeNull();
  });
});
