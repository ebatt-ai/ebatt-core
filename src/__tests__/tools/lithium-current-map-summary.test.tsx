// @vitest-environment jsdom
/**
 * EBATT-977 Sprint 3 — the calculator's current-map sentences (SPEC §4.6 /
 * §5 S3 case 9). `LithiumSizingSummary` stays a pure projection: the block
 * renders the engine's messages and step evidence, never a recomputed figure.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type {
  IEEE485LithiumSizing,
  LithiumCurrentMapCheck,
} from "@/lib/calculations/shared/ieee485-lithium-result";
import { LithiumSizingSummary } from "@/components/tools/LithiumSizingSummary";

afterEach(cleanup);

function check(overrides: Partial<LithiumCurrentMapCheck> = {}): LithiumCurrentMapCheck {
  return {
    status: "applied",
    designTemperatureC: 0,
    appliedTemperatureC: 0,
    moduleAh: 100,
    modulesRequired: 3,
    requiredAh: 300,
    governed: true,
    governing: null,
    steps: [
      { stepIndex: 0, amperes: 10, startStateOfCharge: 1, stateOfChargePct: 80, limitA: 100, limitBasis: "continuous", moduleCurrentA: 10 },
      { stepIndex: 1, amperes: 60, startStateOfCharge: 0.625, stateOfChargePct: 20, limitA: 30, limitBasis: "continuous", moduleCurrentA: 20 },
    ],
    messages: ["Current map applied at 0 °C: every step (2) is within its cell's limit."],
    ...overrides,
  };
}

/** Only the fields the component reads; the engine fills the rest. */
function fixture(overrides: Partial<IEEE485LithiumSizing> = {}): IEEE485LithiumSizing {
  return {
    methodVersion: "LFP-2",
    governedBy: "current",
    racks: { rackAh: 100, racksRequired: 3, racksInstalled: 4, cRateOnRequiredRacks: 0.2 },
    ratedAhOneDecimal: 300,
    provisional: null,
    factors: {
      continuousC: { value: 1, source: "default" },
      startingCharge: { value: 1, source: "default" },
    },
    ...overrides,
  } as unknown as IEEE485LithiumSizing;
}

describe("LithiumSizingSummary — the current-map block", () => {
  it("should render both messages and the per-step module currents", () => {
    const currentMap = check({
      messages: [
        "Current map applied at 0 °C: every step (2) is within its cell's limit.",
        "The current map raised the battery to 300.0 Ah (3 × 100 Ah modules): step 2 requires 66.0 A with the design margin.",
      ],
      steps: [
        { stepIndex: 0, amperes: 10, startStateOfCharge: 1, stateOfChargePct: 80, limitA: 100, limitBasis: "continuous", moduleCurrentA: 10 },
        { stepIndex: 1, amperes: 60, startStateOfCharge: 0.625, stateOfChargePct: 20, limitA: 30, limitBasis: "continuous", moduleCurrentA: 20 },
      ],
    });
    render(<LithiumSizingSummary lithiumSizing={fixture({ currentMap })} />);
    expect(screen.getByTestId("lithium-current-map")).toHaveTextContent(
      "Current map applied at 0 °C",
    );
    expect(screen.getByTestId("lithium-current-map")).toHaveTextContent(
      "The current map raised the battery to 300.0 Ah",
    );
    expect(screen.getByTestId("lithium-current-map-steps")).toHaveTextContent(
      "step 2: 20.0 A of 30 A per module (20 % row)",
    );
  });

  it("should render an uncovered step as 'no cell at or below'", () => {
    const currentMap = check({
      status: "partial",
      governed: false,
      requiredAh: 144.736842,
      messages: ["Current map at 0 °C covers 1 of 2 steps; the uncovered steps are sized by the continuous current rating."],
      steps: [
        { stepIndex: 0, amperes: 10, startStateOfCharge: 1, stateOfChargePct: 80, limitA: 100, limitBasis: "continuous", moduleCurrentA: 10 },
        { stepIndex: 1, amperes: 60, startStateOfCharge: 0.37, stateOfChargePct: null, limitA: null, limitBasis: null, moduleCurrentA: null },
      ],
    });
    render(<LithiumSizingSummary lithiumSizing={fixture({ governedBy: "ampere-hours", currentMap, provisional: "current map covers only part of the duty cycle" })} />);
    expect(screen.getByTestId("lithium-current-map-steps")).toHaveTextContent(
      "step 2: no cell at or below 37.0 %",
    );
  });

  it("should render no block when the result carries no map", () => {
    render(<LithiumSizingSummary lithiumSizing={fixture()} />);
    expect(screen.queryByTestId("lithium-current-map")).toBeNull();
    expect(screen.queryByTestId("lithium-current-map-steps")).toBeNull();
  });

  it("should render the partial stamp as its own provisional line", () => {
    const currentMap = check({ status: "partial", governed: false });
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          currentMap,
          provisional:
            "no cold derate applied; current map covers only part of the duty cycle",
        })}
      />,
    );
    const provisional = screen.getByTestId("lithium-provisional");
    const lines = Array.from(provisional.querySelectorAll("p")).map((p) => p.textContent ?? "");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("no cold derate applied");
    expect(lines[1]).toContain("current map covers only part of the duty cycle");
  });
});
