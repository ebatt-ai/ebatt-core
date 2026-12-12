// @vitest-environment jsdom
/**
 * EBATT-724 Sprint 2 — the shared rating-basis block, rendered (both variants).
 *
 * Every assertion is scoped to this block's `data-testid` nodes. The same basis
 * sentences do not exist in the engine's `complianceNotes`, but a page-wide text
 * query would still couple this test to the calculators' surrounding prose; the
 * block's ids are the contract.
 *
 * The A3 split is exercised through the component's own prop surface: a result with
 * an empty `complianceNotes` and no `sizingProvenance` is the table-only (A3 (i))
 * shape, and one carrying the disclosure note is the mixed (A3 (ii)) shape.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  IEEE485RatingBasisLine,
  type RatingBasisVariant,
} from "@/components/tools/IEEE485RatingBasisLine";
import { CELL_SPECIFIC_FACTOR_NOTE_PREFIX } from "@/lib/calculations/shared/capacity-rating-basis";

afterEach(() => cleanup());

const HEADING = "Capacity rating basis";

/** The component's own prop type, so a fixture cannot drift from the real surface. */
type BasisLineResult = Parameters<typeof IEEE485RatingBasisLine>[0]["result"];

const TABLE_ONLY_RESULT: BasisLineResult = {
  capacityRatingBasis: {
    rateHours: 8,
    refTempC: 25,
    endCellVoltage: 1.8,
    endVoltageAppliedToCapacity: false,
  },
  complianceNotes: [],
};

const MIXED_RESULT: BasisLineResult = {
  ...TABLE_ONLY_RESULT,
  complianceNotes: [`${CELL_SPECIFIC_FACTOR_NOTE_PREFIX} VRLA duty cycle`],
};

const TRUE_RESULT: BasisLineResult = {
  capacityRatingBasis: {
    rateHours: 8,
    refTempC: 25,
    endCellVoltage: 1.8,
    endVoltageAppliedToCapacity: true,
  },
  complianceNotes: [],
};

const VARIANTS: readonly RatingBasisVariant[] = ["cosmic", "legacy"];

describe("IEEE485RatingBasisLine", () => {
  for (const variant of VARIANTS) {
    it(`${variant}: renders the heading and A3 (i)'s two sentences for a table-only result`, () => {
      render(<IEEE485RatingBasisLine result={TABLE_ONLY_RESULT} variant={variant} />);

      const block = screen.getByTestId("ieee485-rating-basis");
      expect(block).toBeVisible();
      expect(block).toHaveTextContent(HEADING);
      const lines = screen.getAllByTestId("ieee485-rating-basis-line");
      expect(lines).toHaveLength(2);
      expect(lines[0].textContent).toBe(
        "Required capacity is stated at the 8-hour rate to 1.80 V per cell at " +
          "25 °C, the basis this calculation used.",
      );
      expect(lines[1].textContent).toBe(
        "The capacity table used does not vary with end voltage; 1.80 V per cell " +
          "is the design end voltage, and the figure was not computed at it.",
      );
    });

    it(`${variant}: renders A3 (ii)'s mixed sentence when a period took the curve`, () => {
      render(<IEEE485RatingBasisLine result={MIXED_RESULT} variant={variant} />);

      const lines = screen.getAllByTestId("ieee485-rating-basis-line");
      expect(lines).toHaveLength(2);
      expect(lines[1].textContent).toBe(
        "1.80 V per cell is the design end voltage; the figure was not computed " +
          "wholly at it, because at least one period took its factor from a table " +
          "that does not vary with end voltage.",
      );
    });

    it(`${variant}: renders the single sentence when the flag is true`, () => {
      render(<IEEE485RatingBasisLine result={TRUE_RESULT} variant={variant} />);

      expect(screen.getByTestId("ieee485-rating-basis")).toHaveTextContent(HEADING);
      const lines = screen.getAllByTestId("ieee485-rating-basis-line");
      expect(lines).toHaveLength(1);
      expect(lines[0].textContent).toBe(
        "Required capacity is stated at the 8-hour rate to 1.80 V per cell at " +
          "25 °C, the basis this calculation used.",
      );
    });

    it(`${variant}: renders nothing for a stored pre-724 result`, () => {
      // A result shaped like one `restorableIEEE485Result` accepts
      // (project-context/calculator-hydrate.ts), with no basis field.
      const preExisting = { requiredCellCapacity: 120 } as unknown as Parameters<
        typeof IEEE485RatingBasisLine
      >[0]["result"];
      const { container } = render(
        <IEEE485RatingBasisLine result={preExisting} variant={variant} />,
      );
      expect(container).toBeEmptyDOMElement();
      expect(screen.queryByTestId("ieee485-rating-basis")).toBeNull();
    });

    it(`${variant}: renders nothing for a malformed field`, () => {
      const malformed = {
        capacityRatingBasis: { rateHours: "8" },
        complianceNotes: [],
      } as unknown as Parameters<typeof IEEE485RatingBasisLine>[0]["result"];
      const { container } = render(
        <IEEE485RatingBasisLine result={malformed} variant={variant} />,
      );
      expect(container).toBeEmptyDOMElement();
      expect(screen.queryByTestId("ieee485-rating-basis")).toBeNull();
    });
  }
});
