// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("@/components/landing/EnergyEffectsReducedMotion", () => ({
  default: () => React.createElement("div", { "data-testid": "energy-reduced-stub" }),
}));
vi.mock("@/components/seo/JsonLd", () => ({
  default: () => null,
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
  }) =>
    React.createElement("a", { href, ...rest }, children),
}));

import CosmicHomePage from "@/app/CosmicHomePage";

describe("CosmicHomePage — hero", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the EbattMark element", () => {
    render(React.createElement(CosmicHomePage));
    // EbattMark renders some element inside the hero
    expect(document.querySelector("svg, [data-ebatt-mark], .font-display")).toBeTruthy();
  });

  it("renders h1 with byte-equivalent headline copy", () => {
    render(React.createElement(CosmicHomePage));
    const [h1] = screen.getAllByRole("heading", { level: 1 });
    expect(h1.textContent).toContain("The world's first AI-powered");
    expect(h1.textContent).toContain("battery quote engine");
  });

  it("renders subhead 'Making batteries more available'", () => {
    render(React.createElement(CosmicHomePage));
    expect(
      screen.getByText(/Making batteries more available/i),
    ).toBeTruthy();
  });

  it("renders paragraph with canonical copy", () => {
    render(React.createElement(CosmicHomePage));
    const paragraphs = document.querySelectorAll("p");
    const combined = Array.from(paragraphs)
      .map((p) => p.textContent ?? "")
      .join(" ");
    expect(combined).toContain("Size, select, and procure industrial battery systems in minutes");
    expect(combined).toContain("IEEE");
    expect(combined).toContain("485 compliance");
  });

  it("renders 'Start Sizing' CTA in hero linking to /tools", () => {
    render(React.createElement(CosmicHomePage));
    const links = screen.getAllByRole("link", { name: /Start Sizing/i });
    // At least one CTA links to /tools (hero + CTA card both do)
    expect(links.length).toBeGreaterThanOrEqual(1);
    expect(links[0]).toHaveAttribute("href", "/tools");
  });

  it("renders 'See How It Works' CTA linking to #how-it-works", () => {
    render(React.createElement(CosmicHomePage));
    const link = screen.getByRole("link", { name: /See How It Works/i });
    expect(link).toHaveAttribute("href", "#how-it-works");
  });
});
