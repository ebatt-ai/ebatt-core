// @vitest-environment jsdom
/**
 * Regression test for EBATT-BUGFIX-2263 (GitHub issue #2263): the Energy Effects
 * gear button and its panel sit at the bottom-LEFT so they no longer overlap the
 * feedback button, which stays fixed at the bottom-right.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import EnergyEffectsPanel from "@/components/landing/EnergyEffectsPanel";
import type { EnergyParams } from "@/components/landing/energy-effects-sketch";

const PARAMS: EnergyParams = { orbitN: 30, ionN: 55, gridN: 8, starN: 35, opacity: 0.8, glow: 0.7 };

describe("EnergyEffectsPanel position (#2263)", () => {
  afterEach(() => cleanup());

  it("should anchor the toggle button and the open panel to the bottom-left", () => {
    const params: React.MutableRefObject<EnergyParams> = { current: { ...PARAMS } };
    render(<EnergyEffectsPanel params={params} />);

    const toggle = screen.getByRole("button", { name: "Toggle energy effects settings" });
    expect(toggle).toHaveClass("left-4");
    expect(toggle).not.toHaveClass("right-4");

    fireEvent.click(toggle);

    const panel = screen.getByText("Energy Effects").closest(".fixed");
    expect(panel).not.toBeNull();
    expect(panel).toHaveClass("left-4");
    expect(panel).not.toHaveClass("right-4");
  });
});
