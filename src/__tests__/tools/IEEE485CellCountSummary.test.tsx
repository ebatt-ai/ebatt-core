// @vitest-environment jsdom
/**
 * EBATT-697 (#839) — the shared IEEE 485 cell-count block.
 *
 * Every assertion is scoped to this component's `data-testid` nodes. The
 * nominal-basis sentence is ALSO appended to the engine's `complianceNotes`
 * (engine-ieee485.ts:913-914), so a page-wide text query would read two nodes
 * and prove nothing about this block.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  describeCellCount,
  IEEE485CellCountSummary,
  NO_WINDOW_BASIS,
  NO_WINDOW_BASIS_NICAD,
} from "@/components/tools/IEEE485CellCountSummary";
import {
  evaluateVoltageWindow,
  type VoltageWindowVerdict,
} from "@/lib/calculations/shared/voltage-window";

function makeVerdict(overrides: Partial<VoltageWindowVerdict> = {}): VoltageWindowVerdict {
  return {
    basis: { kind: "nominal", cells: 24, reason: "stub reason" },
    minimumCellVoltage: null,
    lowerBound: null,
    upperBound: null,
    suggestedCellCount: null,
    warnings: [],
    notes: [],
    inputs: {
      endOfDischargeVoltage: 1.75,
      equalizeVoltage: null,
      minOperatingVoltage: null,
      maxChargeVoltage: null,
      cableVoltageDrop: 0,
    },
    ...overrides,
  };
}

afterEach(() => cleanup());

describe("IEEE485CellCountSummary", () => {
  it("shows the rule-1 count, both voltages and `rounded down` when the basis is equalizing", () => {
    render(
      <IEEE485CellCountSummary
        variant="cosmic"
        result={{
          cellsInSeries: 23,
          voltageWindow: makeVerdict({
            basis: { kind: "equalizing", cells: 23, maxChargeVoltage: 56, equalizeVoltage: 2.4 },
          }),
        }}
      />,
    );

    expect(screen.getByTestId("ieee485-cell-count-value")).toHaveTextContent("23 cells");
    const basis = screen.getByTestId("ieee485-cell-count-basis");
    expect(basis).toHaveTextContent("§6.2.2 rule 1");
    expect(basis).toHaveTextContent("56 V");
    expect(basis).toHaveTextContent("2.4 V/cell");
    expect(basis).toHaveTextContent("rounded down");
  });

  it("shows the engine's basis.reason verbatim when the basis is nominal", () => {
    const reason =
      "Cell count is the nominal division, NOT IEEE 485 6.2.2 rule 1: no maximum " +
      "charge voltage and equalizing voltage were supplied.";
    render(
      <IEEE485CellCountSummary
        variant="cosmic"
        result={{
          cellsInSeries: 24,
          voltageWindow: makeVerdict({ basis: { kind: "nominal", cells: 24, reason } }),
        }}
      />,
    );

    expect(screen.getByTestId("ieee485-cell-count-basis").textContent).toBe(reason);
  });

  it("shows NO_WINDOW_BASIS when voltageWindow is null, and when the key is absent", () => {
    const { unmount } = render(
      <IEEE485CellCountSummary variant="cosmic" result={{ cellsInSeries: 24, voltageWindow: null }} />,
    );
    expect(screen.getByTestId("ieee485-cell-count-basis").textContent).toBe(NO_WINDOW_BASIS);
    unmount();

    render(<IEEE485CellCountSummary variant="cosmic" result={{ cellsInSeries: 24 }} />);
    expect(screen.getByTestId("ieee485-cell-count-basis").textContent).toBe(NO_WINDOW_BASIS);
  });

  it("shows the rule-3 line when suggestedCellCount is set, and omits it when null", () => {
    const { unmount } = render(
      <IEEE485CellCountSummary
        variant="cosmic"
        result={{ cellsInSeries: 24, voltageWindow: makeVerdict({ suggestedCellCount: 25 }) }}
      />,
    );
    expect(screen.getByTestId("ieee485-cell-count-suggestion").textContent).toBe(
      "Suggested cell count 25 (IEEE 485 §6.2.2 rule 3): reported, not applied.",
    );
    unmount();

    render(
      <IEEE485CellCountSummary
        variant="cosmic"
        result={{ cellsInSeries: 24, voltageWindow: makeVerdict({ suggestedCellCount: null }) }}
      />,
    );
    expect(screen.queryByTestId("ieee485-cell-count-suggestion")).toBeNull();
  });

  it("renders nothing when cellsInSeries is not finite", () => {
    const result = { cellsInSeries: NaN, voltageWindow: null };
    expect(describeCellCount(result)).toBeNull();
    const { container } = render(<IEEE485CellCountSummary variant="cosmic" result={result} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders identical text in the cosmic and legacy variants for the same result", () => {
    const result = {
      cellsInSeries: 23,
      voltageWindow: makeVerdict({
        basis: { kind: "equalizing", cells: 23, maxChargeVoltage: 56, equalizeVoltage: 2.4 },
        suggestedCellCount: 25,
      }),
    };

    const cosmic = render(<IEEE485CellCountSummary variant="cosmic" result={result} />);
    const cosmicText = {
      root: screen.getByTestId("ieee485-cell-count").textContent,
      value: screen.getByTestId("ieee485-cell-count-value").textContent,
      basis: screen.getByTestId("ieee485-cell-count-basis").textContent,
    };
    cosmic.unmount();

    render(<IEEE485CellCountSummary variant="legacy" result={result} />);
    const legacyText = {
      root: screen.getByTestId("ieee485-cell-count").textContent,
      value: screen.getByTestId("ieee485-cell-count-value").textContent,
      basis: screen.getByTestId("ieee485-cell-count-basis").textContent,
    };

    expect(legacyText).toEqual(cosmicText);
  });

  it("agrees with the shared engine path for rule 1 and for the nominal fallback", () => {
    const base = {
      batteryType: "vrla" as const,
      systemVoltage: 48,
      totalDurationMinutes: 60,
      endOfDischargeVoltage: 1.75,
      equalizeVoltage: 2.4,
    };

    const ruleOne = evaluateVoltageWindow({ ...base, maxChargeVoltage: 56 });
    expect(ruleOne.basis.kind).toBe("equalizing");
    expect(ruleOne.basis.cells).toBe(23);
    const d1 = describeCellCount({ cellsInSeries: ruleOne.basis.cells, voltageWindow: ruleOne });
    expect(d1?.cells).toBe(23);
    expect(d1?.basis).toContain("IEEE 485 §6.2.2 rule 1");

    const nominal = evaluateVoltageWindow(base);
    expect(nominal.basis.kind).toBe("nominal");
    expect(nominal.basis.cells).toBe(24);
    const d2 = describeCellCount({ cellsInSeries: nominal.basis.cells, voltageWindow: nominal });
    expect(d2?.cells).toBe(24);
    if (nominal.basis.kind !== "nominal") throw new Error("expected a nominal basis");
    expect(d2?.basis).toBe(nominal.basis.reason);
  });

  it("says `1 cell` (singular) when cellsInSeries is 1", () => {
    render(<IEEE485CellCountSummary variant="legacy" result={{ cellsInSeries: 1, voltageWindow: null }} />);
    expect(screen.getByTestId("ieee485-cell-count-value")).toHaveTextContent("1 cell");
    expect(screen.getByTestId("ieee485-cell-count-value").textContent).toBe("1 cell");
  });

  // #839 requirement 3: the label AND the value, for both counts, in both variants.
  // Scoped to `ieee485-cell-count` (see the file header): the nominal sentence also
  // lives in `complianceNotes`, so a page-wide text query would prove nothing here.
  it.each([
    { cells: 23, basis: { kind: "equalizing", cells: 23, maxChargeVoltage: 56, equalizeVoltage: 2.4 } },
    { cells: 24, basis: { kind: "nominal", cells: 24, reason: "stub reason" } },
  ] as Array<{ cells: number; basis: VoltageWindowVerdict["basis"] }>)(
    "should show the label `Cells in series` and `$cells cells` in both variants when cellsInSeries is $cells",
    ({ cells, basis }) => {
      for (const variant of ["cosmic", "legacy"] as const) {
        const { unmount } = render(
          <IEEE485CellCountSummary
            variant={variant}
            result={{ cellsInSeries: cells, voltageWindow: makeVerdict({ basis }) }}
          />,
        );
        const block = screen.getByTestId("ieee485-cell-count");
        expect(within(block).getByText("Cells in series")).toBeVisible();
        expect(within(block).getByTestId("ieee485-cell-count-value").textContent).toBe(
          `${cells} cells`,
        );
        unmount();
      }
    },
  );

  it("shows the lithium basis with no IEEE 485 attribution when lithiumSizing is present", () => {
    const stringDesign = {
      cellsInSeries: 15,
      options: { minCells: 16, maxCells: 16 },
      recommendedCells: 16,
      checks: [],
      warnings: [],
    };
    render(
      <IEEE485CellCountSummary
        variant="cosmic"
        result={{ cellsInSeries: 15, lithiumSizing: { stringDesign } }}
      />,
    );

    expect(screen.getByTestId("ieee485-cell-count-basis").textContent).toBe(
      "Sized with 15 cells in series.",
    );
    const block = screen.getByTestId("ieee485-cell-count");
    expect(block.textContent).not.toContain("IEEE 485");
    expect(block.textContent).not.toContain("6.2.2");
    expect(screen.queryByTestId("ieee485-cell-count-suggestion")).toBeNull();
  });

  it("keeps the lead-acid nominal-basis note unchanged", () => {
    render(
      <IEEE485CellCountSummary
        variant="cosmic"
        result={{ cellsInSeries: 24, voltageWindow: null }}
      />,
    );
    expect(screen.getByTestId("ieee485-cell-count-basis").textContent).toBe(NO_WINDOW_BASIS);
  });
});

describe("EBATT-993 NiCd attribution (S3 case 5)", () => {
  const windowed = {
    cellsInSeries: 23,
    voltageWindow: makeVerdict({
      basis: { kind: "equalizing", cells: 23, maxChargeVoltage: 56, equalizeVoltage: 2.4 },
      suggestedCellCount: 25,
    }),
  };

  it("drops the IEEE 485 clauses when attributeIeee485 is false", () => {
    const d = describeCellCount(windowed, false);
    expect(d?.basis).toBe(
      "Voltage window: 56 V maximum charge voltage ÷ 2.4 V/cell equalizing voltage, rounded down.",
    );
    expect(d?.suggestion).toBe("Suggested cell count 25: reported, not applied.");
    expect(d?.basis).not.toContain("§6.2.2");
    expect(d?.suggestion).not.toContain("§6.2.2");
  });

  it("uses NO_WINDOW_BASIS_NICAD when there is no window", () => {
    const d = describeCellCount({ cellsInSeries: 24, voltageWindow: null }, false);
    expect(d?.basis).toBe(NO_WINDOW_BASIS_NICAD);
    expect(d?.basis).not.toContain("IEEE 485");
  });

  it("keeps the default true text byte-for-byte", () => {
    const d = describeCellCount(windowed);
    expect(d?.basis).toBe(
      "IEEE 485 §6.2.2 rule 1: 56 V maximum charge voltage ÷ 2.4 V/cell equalizing voltage, rounded down.",
    );
    expect(d?.suggestion).toBe(
      "Suggested cell count 25 (IEEE 485 §6.2.2 rule 3): reported, not applied.",
    );
  });

  it("keeps the lithium early return unchanged for both flag values", () => {
    const stringDesign = {
      cellsInSeries: 15,
      options: { minCells: 16, maxCells: 16 },
      recommendedCells: 16,
      checks: [],
      warnings: [],
    };
    for (const attributeIeee485 of [true, false]) {
      expect(
        describeCellCount(
          { cellsInSeries: 15, lithiumSizing: { stringDesign } },
          attributeIeee485,
        ),
      ).toEqual({ cells: 15, basis: "Sized with 15 cells in series.", suggestion: null });
    }
  });

  it("renders the NiCd copy through the component prop", () => {
    render(
      <IEEE485CellCountSummary variant="cosmic" result={windowed} attributeIeee485={false} />,
    );
    const basis = screen.getByTestId("ieee485-cell-count-basis");
    expect(basis.textContent).toBe(
      "Voltage window: 56 V maximum charge voltage ÷ 2.4 V/cell equalizing voltage, rounded down.",
    );
    expect(screen.getByTestId("ieee485-cell-count-suggestion").textContent).toBe(
      "Suggested cell count 25: reported, not applied.",
    );
  });
});
