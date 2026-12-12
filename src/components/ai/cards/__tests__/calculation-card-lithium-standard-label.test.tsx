// @vitest-environment jsdom
/**
 * EBATT-BUGFIX-3044 — the AI result card's standard label switches on the
 * engine's `lithiumSizing` block, never on a chemistry string.
 *
 * Lithium (block present): LFP-1 kicker, no `IEEE 485` visible text, no
 * `IEEE 485 COMPLIANT` pill, no lead-acid accuracy notice.
 * VRLA control (no block): every label unchanged — this fixture also stands in
 * for a saved pre-LFP-1 lithium result.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { CalculationCard } from "../calculation-cards";
import type { CalcResult } from "../calculation-cards";
import { LFP1_ACCURACY_NOTICE, LFP1_KICKER_LABEL } from "@/lib/calculations/shared/constants-public";

afterEach(cleanup);

const LITHIUM: CalcResult = {
  requiredCapacityAh: 483,
  warnings: [],
  lithiumSizing: { methodVersion: "LFP-1" },
};

const VRLA_CONTROL: CalcResult = {
  requiredCapacityAh: 480,
  warnings: [],
};

describe("EBATT-BUGFIX-3044 — CalculationCard standard label", () => {
  it("renders the LFP-1 kicker and no IEEE 485 text for a lithium result", () => {
    const { container } = render(<CalculationCard data={LITHIUM} />);

    expect(screen.getByText(LFP1_KICKER_LABEL)).toBeInTheDocument();
    expect(container.textContent).not.toContain("IEEE 485");
    expect(screen.queryByText("IEEE 485 COMPLIANT")).toBeNull();
    expect(screen.queryByTestId("ieee485-accuracy-notice-calc-card")).toBeNull();
  });

  it("renders the LFP-1 accuracy notice above the figure for a lithium result", () => {
    const { container } = render(<CalculationCard data={LITHIUM} />);

    const notice = screen.getByTestId("lfp1-accuracy-notice-calc-card");
    expect(notice).toBeInTheDocument();
    expect(notice.textContent).toContain(LFP1_ACCURACY_NOTICE.heading);
    expect(notice.textContent).toContain(LFP1_ACCURACY_NOTICE.body);
    expect(screen.queryByTestId("ieee485-accuracy-notice-calc-card")).toBeNull();

    const noticeIndex = container.innerHTML.indexOf(LFP1_ACCURACY_NOTICE.heading);
    const figureIndex = container.innerHTML.indexOf("Required capacity");
    expect(noticeIndex).toBeGreaterThan(-1);
    expect(figureIndex).toBeGreaterThan(-1);
    expect(noticeIndex).toBeLessThan(figureIndex);
  });

  it("keeps every IEEE 485 label for a VRLA result with no lithium block", () => {
    render(<CalculationCard data={VRLA_CONTROL} />);

    expect(screen.getByText("IEEE 485 · BATTERY SIZING")).toBeInTheDocument();
    expect(screen.getByText("IEEE 485 COMPLIANT")).toBeInTheDocument();
    expect(screen.getByTestId("ieee485-accuracy-notice-calc-card")).toBeInTheDocument();
    expect(screen.queryByTestId("lfp1-accuracy-notice-calc-card")).toBeNull();
  });

  it("shows no pill for a lithium result with a warning", () => {
    render(
      <CalculationCard
        data={{ ...LITHIUM, warnings: ["x"] }}
      />,
    );

    expect(screen.queryByText("IEEE 485 COMPLIANT")).toBeNull();
  });
});
