// @vitest-environment jsdom
/**
 * EBATT-796 Sprint 1, case 9: the rendered legacy home page no longer promises a company logo on
 * reports, still renders its Engineer-Ready Output card, and serves the shared offer sentence from
 * the real JsonLd component. Only the client effects and next/link are mocked; JsonLd is not.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("@/components/landing/EnergyEffects", () => ({
  default: () => React.createElement("div", { "data-testid": "energy-stub" }),
}));
vi.mock("@/components/testimonials/WhatEngineersSay", () => ({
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

import LegacyHomePage from "@/app/LegacyHomePage";
import { calculatorOfferDescription } from "@/lib/seo/calculator-offer";

interface ServedOffer {
  description?: unknown;
  price?: unknown;
}

describe("LegacyHomePage — Engineer-Ready Output card and JSON-LD (case 9)", () => {
  afterEach(() => {
    cleanup();
  });

  it("should not promise a company logo and should keep the report copy", () => {
    render(React.createElement(LegacyHomePage));
    expect(screen.queryByText(/company logo/i)).toBeNull();
    expect(screen.getByText(/Engineer-Ready Output/)).toBeTruthy();
    expect(
      screen.getByText(/Professional PDF reports ready for submittals\. Full methodology\./),
    ).toBeTruthy();
  });

  it("should serve exactly one ld+json block whose offer is the shared sentence", () => {
    render(React.createElement(LegacyHomePage));
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    expect(scripts).toHaveLength(1);
    const data = JSON.parse(scripts[0].textContent ?? "") as { offers?: ServedOffer };
    expect(data.offers?.description).toBe(calculatorOfferDescription());
    expect(data.offers?.price).toBe("0");
  });
});
