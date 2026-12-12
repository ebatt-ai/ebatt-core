// @vitest-environment jsdom
/**
 * EBATT-787 Sprint 2 — the shared charge-voltage compensation block, rendered
 * (both variants; spec §5 Sprint 2 cases 5-7).
 *
 * Every assertion is scoped to this block's `data-testid` nodes, as in
 * `ieee485-rating-basis-line.test.tsx`: the block's ids are the contract.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { IEEE485ChargeCompensationLine } from "@/components/tools/IEEE485ChargeCompensationLine";
import type { RatingBasisVariant } from "@/components/tools/IEEE485RatingBasisLine";

afterEach(() => cleanup());

const HEADING = "Charge voltages at the lowest expected electrolyte temperature";

/** The component's own prop type, so a fixture cannot drift from the real surface. */
type LineResult = Parameters<typeof IEEE485ChargeCompensationLine>[0]["result"];

/** Spec §4.4: VRLA at 5 °C, equalize 2.35, maximum 56.4 (24 cells). */
const BREACH_RESULT: LineResult = {
  chargeVoltageCompensation: {
    kind: "compensated",
    temperatureC: 5,
    referenceTemperatureC: 25,
    tempcoVPerCellPerC: -0.003,
    floatVpcAtReference: 2.25,
    floatVpc: 2.31,
    equalizeVpcAtReference: 2.35,
    equalizeVpc: 2.41,
    upperBoundAtTemperature: {
      satisfied: false,
      stringVoltage: 57.84,
      limitVoltage: 56.4,
      marginVolts: -1.44,
      message:
        "24 cells at 2.41 V/cell equalizing give 57.84 V against a maximum of 56.4 V (ADR-019 (c)).",
    },
  },
};

const LITHIUM_REASON =
  "Charge voltages are not temperature-compensated for LiFePO4 here: it is charged to 3.6 V/cell " +
  "and not boosted (ADR-019 (b)), and the -3 mV/cell/°C of ADR-019 (b.2) is applied to lead-acid only.";

const LITHIUM_RESULT: LineResult = {
  chargeVoltageCompensation: { kind: "not-modelled", temperatureC: 5, reason: LITHIUM_REASON },
};

const VARIANTS: readonly RatingBasisVariant[] = ["cosmic", "legacy"];

describe("IEEE485ChargeCompensationLine", () => {
  it.each(VARIANTS)(
    "5. %s: should render the heading and one line per sentence for a breached result",
    (variant) => {
      render(<IEEE485ChargeCompensationLine result={BREACH_RESULT} variant={variant} />);

      const block = screen.getByTestId("ieee485-charge-compensation");
      expect(block).toBeVisible();
      expect(within(block).getByText(HEADING)).toBeInTheDocument();
      const lines = within(block).getAllByTestId("ieee485-charge-compensation-line");
      expect(lines).toHaveLength(3);
      expect(lines[0].textContent).toBe(
        "Float 2.31 V/cell at 5 °C (2.25 V/cell at 25 °C, -3 mV/cell/°C, ADR-019 (b.2)).",
      );
      expect(lines[1].textContent).toBe("Equalize 2.41 V/cell at 5 °C (2.35 V/cell at 25 °C).");
      expect(lines[2].textContent).toMatch(
        /^At 5 °C: .*57\.84 V.* Above the maximum; the cell count was not changed\.$/,
      );
    },
  );

  it.each(VARIANTS)(
    "6. %s: should render nothing for a result without the key (Journey C)",
    (variant) => {
      const { container } = render(
        <div data-testid="anchor">
          <IEEE485ChargeCompensationLine result={{}} variant={variant} />
        </div>,
      );
      // Presence anchor: the wrapper rendered, so the empty block is not a crashed tree.
      expect(screen.getByTestId("anchor")).toBeInTheDocument();
      expect(screen.getByTestId("anchor").firstChild).toBeNull();
      expect(container.querySelector("[data-testid='ieee485-charge-compensation']")).toBeNull();
    },
  );

  it.each(VARIANTS)(
    "7. %s: should render only the reason for a lithium result, no compensated voltage",
    (variant) => {
      render(<IEEE485ChargeCompensationLine result={LITHIUM_RESULT} variant={variant} />);

      const block = screen.getByTestId("ieee485-charge-compensation");
      expect(within(block).getByText(HEADING)).toBeInTheDocument();
      const lines = within(block).getAllByTestId("ieee485-charge-compensation-line");
      expect(lines).toHaveLength(1);
      expect(lines[0].textContent).toBe(LITHIUM_REASON);
      expect(within(block).queryByText(/V\/cell at/)).toBeNull();
    },
  );
});
