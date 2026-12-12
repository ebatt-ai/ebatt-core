// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// EBATT-895 Sprint 3: ToolsPage now imports the server-only brand module for its
// generateMetadata, so the module is mocked (the page itself is still a synchronous,
// hookless server component: no "use client", no async). It renders directly under RTL;
// next/link renders an <a> and JsonLd renders a <script>, so no other mock is required.
vi.mock("@/lib/tenant/brand", () => ({
  getRequestTenantBrand: async () => ({
    tenantId: "ebatt",
    displayName: "eBatt.ai",
    productName: null,
    logoUrl: null,
    primaryColorHex: null,
  }),
  brandPageMetadata: (page: unknown) => page,
}));

import ToolsPage from "@/app/tools/page";
describe("Tools index — calculator cards (EBATT-321 Sprint 1)", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders exactly 5 tool cards", () => {
    const { container } = render(<ToolsPage />);
    expect(container.querySelectorAll("a.card").length).toBe(5);
  });

  it("links DC System Configurator to /tools/dc-system-configurator", () => {
    const { container } = render(<ToolsPage />);
    const link = container.querySelector(
      'a[href="/tools/dc-system-configurator"]',
    );
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain("DC System Configurator");
  });

  it("links Hybrid to /hybrid-calculator", () => {
    const { container } = render(<ToolsPage />);
    const link = container.querySelector('a[href="/hybrid-calculator"]');
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain("Hybrid");
  });

  it("links UPS Battery Sizing to /tools/ups-battery-sizing", () => {
    const { container } = render(<ToolsPage />);
    const link = container.querySelector(
      'a[href="/tools/ups-battery-sizing"]',
    );
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain("UPS Battery Sizing");
  });

  it("keeps the original IEEE 485 and Hydrogen Venting cards", () => {
    const { container } = render(<ToolsPage />);
    expect(
      container.querySelector('a[href="/tools/ieee-485-battery-sizing"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('a[href="/tools/hydrogen-venting-calculator"]'),
    ).not.toBeNull();
  });
});
