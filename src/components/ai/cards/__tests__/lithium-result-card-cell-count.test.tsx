// @vitest-environment jsdom
/**
 * EBATT-942 Sprint 3 — the LFP string-design block on the AI result card.
 *
 * Every value comes from the prop object; the card prints the engine's check
 * messages and the shared advisory verbatim and renders no block (and no
 * `undefined`/`null` text) for a result saved before the feature.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { LithiumResultCard } from "../lithium-result-card";
import type { LithiumResultCardData } from "../lithium-result-card";
import {
  LFP_METHOD_VERSION,
  type LfpStringCheck,
  type LfpStringDesign,
} from "@/lib/calculations/shared/lithium-sizing-types";

afterEach(cleanup);

const RA_CHECKS: LfpStringCheck[] = [
  {
    id: "float",
    status: "high",
    busVoltageV: 54,
    minVpc: 3.3,
    maxVpc: 3.45,
    actualVpc: 3.6,
    message:
      "Float voltage: 54.00 V over 15 cells is 3.60 V/cell, above the entered window 3.30-3.45 V/cell.",
  },
  {
    id: "charge-max",
    status: "not-checked",
    busVoltageV: null,
    minVpc: null,
    maxVpc: null,
    actualVpc: null,
    message:
      "Charge maximum: not checked — enter the bus maximum charge voltage and the charge maximum per cell.",
  },
  {
    id: "cutoff",
    status: "not-checked",
    busVoltageV: null,
    minVpc: null,
    maxVpc: null,
    actualVpc: null,
    message:
      "Cut-off: not checked — enter the minimum load operating voltage and the cut-off per cell.",
  },
];

const RA_DESIGN: LfpStringDesign = {
  cellsInSeries: 15,
  options: { minCells: 16, maxCells: 16 },
  recommendedCells: 16,
  checks: RA_CHECKS,
  warnings: [
    "String design: 15 cells in series does not fit every entered limit; 16 cells is the nearest count that does. Advisory only: the rated Ah is unchanged.",
  ],
};

const base: LithiumResultCardData = {
  requiredCapacityAh: 483,
  lithiumSizing: { methodVersion: LFP_METHOD_VERSION },
};

describe("EBATT-942 — LithiumResultCard cell-count check", () => {
  it("renders the cells, every check message and the feasible advisory", () => {
    const { container } = render(
      <LithiumResultCard
        data={{ ...base, lithiumSizing: { methodVersion: LFP_METHOD_VERSION, stringDesign: RA_DESIGN } }}
      />,
    );

    const block = screen.getByTestId("lfp-cell-count-check");
    expect(block).toHaveTextContent("Cells in series: 15.");
    for (const check of RA_CHECKS) {
      expect(block).toHaveTextContent(check.message);
    }
    expect(block).toHaveTextContent(
      "Advisory: 16 cells in series fits every entered limit; the rated Ah is unchanged.",
    );
    const text = container.textContent ?? "";
    expect(text).not.toContain("IEEE 485");
    expect(text).not.toContain("6.2.2");
  });

  it("renders no block and no undefined/null text for a result without stringDesign", () => {
    const { container } = render(<LithiumResultCard data={base} />);

    expect(screen.queryByTestId("lfp-cell-count-check")).toBeNull();
    expect(container.textContent).not.toContain("undefined");
    expect(container.textContent).not.toContain("null");
  });

  it("renders the no-limits advisory when every check is not-checked", () => {
    const design: LfpStringDesign = {
      cellsInSeries: 15,
      options: null,
      recommendedCells: null,
      checks: [
        { ...RA_CHECKS[0], status: "not-checked", actualVpc: null, message: "Float voltage: not checked." },
        { ...RA_CHECKS[1], message: "Charge maximum: not checked." },
        { ...RA_CHECKS[2], message: "Cut-off: not checked." },
      ],
      warnings: [],
    };
    render(
      <LithiumResultCard
        data={{ ...base, lithiumSizing: { methodVersion: LFP_METHOD_VERSION, stringDesign: design } }}
      />,
    );

    expect(screen.getByTestId("lfp-cell-count-check")).toHaveTextContent(
      "Advisory: no cell limits entered; the string check is not checked.",
    );
  });
});
