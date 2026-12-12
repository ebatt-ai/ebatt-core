// @vitest-environment jsdom
/**
 * EBATT-819 T5–T6: neither home page promises a safety distance any more; both carry the
 * aperture sizing the H2 engine actually performs. Only the client effects, next/link and
 * JsonLd are mocked, as home-claim-basis-marker.test.tsx:9-27 does.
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

const SAFETY_DISTANCE = /safety[\s\u00a0]*distance/i;

afterEach(() => {
  cleanup();
});

function expectApertureSizingAndNoDistance(text: string): void {
  expect(text).toContain("Ventilation airflow");
  expect(text).toContain("aperture sizing");
  expect(text).not.toMatch(SAFETY_DISTANCE);
}

describe("EBATT-819 home pages do not promise safety distances", () => {
  it("T5: CosmicHomePage advertises aperture sizing and no safety distance", () => {
    const { container } = render(React.createElement(CosmicHomePage));
    expectApertureSizingAndNoDistance(container.textContent ?? "");
  });

  it("T6: LegacyHomePage advertises aperture sizing and no safety distance", () => {
    const { container } = render(React.createElement(LegacyHomePage));
    expectApertureSizingAndNoDistance(container.textContent ?? "");
  });
});
