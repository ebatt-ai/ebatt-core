// @vitest-environment jsdom
/**
 * EBATT-929 Sprint 1 — the LFP-1 AI result card renders the tool's
 * `governingCheck` and `racks` projections as `Sized by: …` and
 * `Racks: N required / N installed`, and renders neither line when the tool did
 * not project them (a result saved before EBATT-914). Every value comes from the
 * prop object; the card never recomputes anything.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { LithiumResultCard } from "../lithium-result-card";
import type { LithiumResultCardData } from "../lithium-result-card";
import { lfpKickerLabel } from "@/lib/calculations/shared/constants-public";
import { LFP_METHOD_VERSION } from "@/lib/calculations/shared/lithium-sizing-types";

afterEach(cleanup);

const base: LithiumResultCardData = {
  requiredCapacityAh: 483,
  lithiumSizing: { methodVersion: LFP_METHOD_VERSION },
};

describe("EBATT-929 — LithiumResultCard governing check and racks", () => {
  it.each([
    ["ampere-hours", "Sized by: the ampere-hour limit"],
    ["current", "Sized by: the current limit"],
    ["low-charge", "Sized by: the low-charge limit"],
  ] as const)("maps governingCheck %s to the approved sentence", (governingCheck, sentence) => {
    render(<LithiumResultCard data={{ ...base, governingCheck }} />);

    const line = screen.getByTestId("lfp1-governing-check");
    expect(line.textContent).toBe(sentence);
  });

  it("renders the rack line as N required / M installed with no undefined text", () => {
    const { container } = render(
      <LithiumResultCard
        data={{ ...base, racks: { required: 4, installed: 5, cRateOnRequiredRacks: 0.75 } }}
      />,
    );

    expect(screen.getByTestId("lfp1-racks").textContent).toBe("Racks: 4 required / 5 installed");
    expect(container.textContent).not.toContain("undefined");
    expect(container.textContent).not.toContain("null");
  });

  it("omits both lines when the tool projected neither, keeping the labels, notice and rows", () => {
    const { container } = render(
      <LithiumResultCard data={{ ...base, correctedCapacityAh: 505 }} />,
    );

    expect(screen.queryByTestId("lfp1-governing-check")).toBeNull();
    expect(screen.queryByTestId("lfp1-racks")).toBeNull();
    expect(screen.getByText(lfpKickerLabel(LFP_METHOD_VERSION))).toBeInTheDocument();
    expect(screen.getByTestId("lfp1-accuracy-notice-calc-card")).toBeInTheDocument();
    expect(screen.getByText("Required capacity")).toBeInTheDocument();
    expect(screen.getByText("Corrected capacity")).toBeInTheDocument();
    expect(container.textContent).not.toContain("undefined");
    expect(container.textContent).not.toContain("null");
  });

  it("renders no undefined or null text for a full fixture", () => {
    const { container } = render(
      <LithiumResultCard
        data={{
          requiredCapacityAh: 483,
          correctedCapacityAh: 505,
          selectedBatteryCount: 6,
          cellsInSeries: 15,
          energyCapacityKwh: 11.5,
          totalDurationHours: 8,
          designMargin: 1.15,
          temperatureFactor: 1.11,
          governingCheck: "ampere-hours",
          racks: { required: 5, installed: 6, cRateOnRequiredRacks: 0.08 },
          provisional: "no cold derate applied; current rating not derated for temperature",
        }}
      />,
    );

    expect(container.textContent).not.toContain("undefined");
    expect(container.textContent).not.toContain("null");
  });
});
