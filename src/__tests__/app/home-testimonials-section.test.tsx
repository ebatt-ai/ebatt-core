// @vitest-environment jsdom
/**
 * EBATT-968 (TM_S5) — where the section sits on both home pages (§8.1 cases 20–22).
 * The async Server Component is stubbed so the placement is visible in jsdom; its own render is
 * covered by WhatEngineersSay.test.tsx.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { TenantBrand } from "@/lib/api/tenant";
import { DEFAULT_SITE_SETTINGS } from "@/lib/tenant/site-settings";

vi.mock("@/components/landing/EnergyEffects", () => ({
  default: () => React.createElement("div", { "data-testid": "energy-stub" }),
}));
vi.mock("@/components/landing/EnergyEffectsReducedMotion", () => ({
  default: () => React.createElement("div", { "data-testid": "energy-reduced-stub" }),
}));
vi.mock("@/components/seo/JsonLd", () => ({
  default: () => null,
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));
vi.mock("@/components/testimonials/WhatEngineersSay", () => ({
  default: () => React.createElement("div", { "data-testid": "what-engineers-say-stub" }),
}));

import CosmicHomePage from "@/app/CosmicHomePage";
import LegacyHomePage from "@/app/LegacyHomePage";
import BrandedHomePage from "@/components/landing/BrandedHomePage";

const CTA = "Your next battery project starts here";
const STUB = '[data-testid="what-engineers-say-stub"]';

afterEach(cleanup);

function stubOf(container: HTMLElement): Element {
  const stub = container.querySelector(STUB);
  expect(stub).not.toBeNull();
  return stub as Element;
}

function heading(text: string): Element {
  const found = [...document.querySelectorAll("h1, h2, h3")].find((el) => el.textContent === text);
  expect(found, `heading ${JSON.stringify(text)}`).toBeDefined();
  return found as Element;
}

/** True when `other` precedes the stub (so the stub comes after it). */
function after(stub: Element, other: Element): boolean {
  return (stub.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
}

/** True when `other` follows the stub (so the stub comes before it). */
function before(stub: Element, other: Element): boolean {
  return (stub.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

describe("home-page testimonial section placement (EBATT-968)", () => {
  it("should place the section after the calculator tiles and before the CTA on CosmicHomePage (case 20)", () => {
    const { container } = render(React.createElement(CosmicHomePage));
    const stub = stubOf(container);
    expect(after(stub, heading("IEEE 485 Battery Sizing"))).toBe(true);
    expect(before(stub, heading(CTA))).toBe(true);
  });

  it("should place the section after Why Choose eBatt.ai? and before the CTA on LegacyHomePage (case 21)", () => {
    const { container } = render(React.createElement(LegacyHomePage));
    const stub = stubOf(container);
    expect(after(stub, heading("Why Choose eBatt.ai?"))).toBe(true);
    expect(before(stub, heading(CTA))).toBe(true);
  });

  it("should not render the section on BrandedHomePage and must not make either page static (case 22)", () => {
    const brand: TenantBrand = {
      tenantId: "ra-bs-home",
      displayName: "RA Site",
      productName: "RA Product",
      logoUrl: null,
      primaryColorHex: null,
    };
    const { container } = render(
      React.createElement(BrandedHomePage, { brand, settings: DEFAULT_SITE_SETTINGS }),
    );
    expect(container.querySelector(STUB)).toBeNull();

    const source = (path: string): string => readFileSync(join(process.cwd(), path), "utf8");
    const staticExport = /\bexport\s+const\s+(?:dynamic|revalidate)\b/;
    for (const page of ["src/app/CosmicHomePage.tsx", "src/app/LegacyHomePage.tsx"]) {
      expect(staticExport.test(source(page)), `${page} declares dynamic/revalidate`).toBe(false);
    }
    expect(source("src/components/landing/BrandedHomePage.tsx")).not.toContain("WhatEngineersSay");
  });
});
