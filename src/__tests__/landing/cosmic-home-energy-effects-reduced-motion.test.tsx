// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const mockEnergyEffects = vi.fn((_props?: unknown) => null);
vi.mock("@/components/landing/EnergyEffects", () => ({
  default: (props: unknown) => {
    mockEnergyEffects(props);
    return null;
  },
}));

import EnergyEffectsReducedMotion from "@/components/landing/EnergyEffectsReducedMotion";

function setupMatchMedia(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)" ? matches : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe("EnergyEffectsReducedMotion", () => {
  beforeEach(() => {
    cleanup();
    mockEnergyEffects.mockClear();
  });

  it("passes initialParams={{ opacity: 0.3 }} when prefers-reduced-motion: reduce matches", () => {
    setupMatchMedia(true);
    render(React.createElement(EnergyEffectsReducedMotion));
    expect(mockEnergyEffects).toHaveBeenCalledWith(
      expect.objectContaining({ initialParams: { opacity: 0.3 } }),
    );
  });

  it("passes initialParams={undefined} when prefers-reduced-motion does not match", () => {
    setupMatchMedia(false);
    render(React.createElement(EnergyEffectsReducedMotion));
    expect(mockEnergyEffects).toHaveBeenCalledWith(
      expect.objectContaining({ initialParams: undefined }),
    );
  });
});
