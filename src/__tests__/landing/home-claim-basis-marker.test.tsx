// @vitest-environment jsdom
/**
 * EBATT-802 T7–T9: each home page carries exactly one link to /trust/first-claim, inside the <h1>,
 * inside a muted <sup> marker, and the retained headline is still served with the marker after it.
 * Only the client effects, next/link and JsonLd are mocked, as cosmic-home-hero.test.tsx:7-24 and
 * legacy-home-page-copy.test.tsx:12-25 do.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("@/components/landing/EnergyEffects", () => ({
  default: () => React.createElement("div", { "data-testid": "energy-stub" }),
}));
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
  }) => React.createElement("a", { href, ...rest }, children),
}));

import CosmicHomePage from "@/app/CosmicHomePage";
import LegacyHomePage from "@/app/LegacyHomePage";

const HREF = "/trust/first-claim";
const LABEL = "Basis for this claim";

function marker(root: ParentNode): HTMLAnchorElement {
  const anchors = Array.from(root.querySelectorAll<HTMLAnchorElement>(`a[href="${HREF}"]`));
  expect(anchors).toHaveLength(1);
  return anchors[0];
}

afterEach(cleanup);

describe("home-page claim basis markers (EBATT-802)", () => {
  it("T7: Cosmic carries one marker inside its <h1>, inside a muted <sup>", () => {
    const { container } = render(React.createElement(CosmicHomePage));
    const h1 = container.querySelector("h1");
    expect(h1).not.toBeNull();
    const link = marker(container);
    expect(h1?.contains(link)).toBe(true);
    const sup = link.closest("sup");
    expect(sup).not.toBeNull();
    expect(sup?.className).toContain("text-xs");
    expect(sup?.className).toContain("text-ink-3");
    expect(link.getAttribute("aria-label")).toBe(LABEL);
    expect(link.textContent).toBe("*");
  });

  it("T8: Legacy carries the same marker after its gradient span, inside the <h1>", () => {
    const { container } = render(React.createElement(LegacyHomePage));
    const h1 = container.querySelector("h1");
    expect(h1).not.toBeNull();
    const span = h1?.querySelector("span.text-gradient");
    expect(span).not.toBeNull();
    const link = marker(container);
    expect(h1?.contains(link)).toBe(true);
    const sup = link.closest("sup");
    expect(sup).not.toBeNull();
    expect(sup?.className).toContain("text-xs");
    expect(sup?.className).toContain("text-slate-400");
    expect(link.getAttribute("aria-label")).toBe(LABEL);
    expect(link.textContent).toBe("*");
    expect(span?.compareDocumentPosition(sup as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("T9: both headlines still say 'battery quote engine' and end with the marker", () => {
    for (const Page of [CosmicHomePage, LegacyHomePage]) {
      const { container, unmount } = render(React.createElement(Page));
      const h1 = container.querySelector("h1");
      expect(h1?.textContent).toContain("battery quote engine");
      expect(h1?.textContent?.endsWith("*")).toBe(true);
      unmount();
    }
  });
});
