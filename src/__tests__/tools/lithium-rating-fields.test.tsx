// @vitest-environment jsdom
/**
 * EBATT-939 Sprint 1 — the LFP-2 rating field group rendered directly.
 *
 * SPEC §5 S1 cases 8–9: the exact ids, the placeholders, both callbacks and the
 * two error renderings. Rendered without the hook: the component is a pure
 * projection of the field-state values and errors it is handed.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  EMPTY_LITHIUM_FIELDS,
  type LithiumSizingFieldValues,
} from "@/hooks/useLithiumSizingInputs";
import { LithiumRatingFields } from "@/components/tools/LithiumRatingFields";

afterEach(cleanup);

const FIXED_CHEMISTRY = "Cell chemistry: LFP (fixed — LFP-2 sizes LFP only).";
const TABLE_HELPER =
  "Enter one C rating per datasheet temperature. A table replaces the single continuous rating; leave every row blank to use that field. A design temperature below the coldest row is refused.";
const CONFLICT =
  "Enter a temperature table or a single continuous rating, not both.";
const STRING_DESIGN_HELPER =
  "Enter the manufacturer's figures. A check whose limits are blank reports \"not checked\"; these checks are advisory and never change the rated Ah.";
const STRING_DESIGN_CONTROLS = [
  ["lithium-float-voltage", "floatVoltage", "54"],
  ["lithium-cell-charge-max-v", "cellChargeMaxV", "3.65"],
  ["lithium-cell-cutoff-v", "cellCutoffV", "2.5"],
  ["lithium-cell-float-min-v", "cellFloatMinV", "3.3"],
  ["lithium-cell-float-max-v", "cellFloatMaxV", "3.45"],
] as const;

function makeFields(
  overrides: Partial<LithiumSizingFieldValues> = {},
): LithiumSizingFieldValues {
  return { ...EMPTY_LITHIUM_FIELDS, ...overrides };
}

function renderFields(
  options: {
    fields?: Partial<LithiumSizingFieldValues>;
    errors?: Record<string, string>;
    onField?: (field: unknown, value: unknown) => void;
    onRatingRow?: (index: unknown, part: unknown, value: unknown) => void;
  } = {},
) {
  const onField = options.onField ?? vi.fn();
  const onRatingRow = options.onRatingRow ?? vi.fn();
  render(
    <LithiumRatingFields
      fields={makeFields(options.fields)}
      errors={options.errors ?? {}}
      onField={onField as never}
      onRatingRow={onRatingRow as never}
    />,
  );
  return { onField, onRatingRow };
}

describe("LithiumRatingFields — EBATT-939 Sprint 1", () => {
  it("8. renders the kicker, fixed chemistry and every control id and placeholder", () => {
    renderFields();

    expect(screen.getByText("LFP-2 RATING BASIS")).toBeInTheDocument();
    expect(screen.getByText(FIXED_CHEMISTRY)).toBeInTheDocument();
    expect(screen.getByText(TABLE_HELPER)).toBeInTheDocument();

    expect(screen.getByLabelText("Maximum discharge temperature")).toHaveAttribute(
      "placeholder",
      "55",
    );
    expect(screen.getByLabelText("Starting charge")).toHaveAttribute(
      "placeholder",
      "100",
    );

    for (let n = 1; n <= 6; n += 1) {
      const temperature = document.getElementById(`lithium-rating-${n}-temperature`);
      const rating = document.getElementById(`lithium-rating-${n}-c`);
      expect(temperature).not.toBeNull();
      expect(rating).not.toBeNull();
      expect(temperature).toHaveAttribute("placeholder", "°C");
      expect(rating).toHaveAttribute("placeholder", "C");
    }
  });

  it("9a. onField fires for the two numeric controls", () => {
    const { onField } = renderFields();
    const ceiling = screen.getByLabelText("Maximum discharge temperature");
    const starting = screen.getByLabelText("Starting charge");

    fireEvent.change(ceiling, { target: { value: "45" } });
    expect(onField).toHaveBeenCalledWith("maxDischargeTemperature", 45);

    fireEvent.change(starting, { target: { value: "50" } });
    expect(onField).toHaveBeenCalledWith("startingChargePercent", 50);
  });

  it("9b. onRatingRow fires with the row index and part", () => {
    const { onRatingRow } = renderFields();
    const temperature = document.getElementById("lithium-rating-1-temperature") as HTMLElement;
    const rating = document.getElementById("lithium-rating-1-c") as HTMLElement;

    fireEvent.change(temperature, { target: { value: "0" } });
    expect(onRatingRow).toHaveBeenCalledWith(0, "temperatureC", 0);

    fireEvent.change(rating, { target: { value: "0.5" } });
    expect(onRatingRow).toHaveBeenCalledWith(0, "continuousC", 0.5);
  });

  it("9c. the conflict error renders under its testid and a row error under its row", () => {
    renderFields({ errors: { currentRating: CONFLICT, ratingRow1: "Each temperature can appear once." } });

    expect(screen.getByTestId("lithium-rating-conflict")).toHaveTextContent(CONFLICT);
    expect(screen.getByText("Each temperature can appear once.")).toBeInTheDocument();
  });
});

describe("LithiumRatingFields — EBATT-942 string design", () => {
  it("S4-5. the five controls render blank, with no placeholder, and fire onField", () => {
    const { onField } = renderFields();

    expect(screen.getByText("STRING DESIGN")).toBeInTheDocument();
    expect(screen.getByText(STRING_DESIGN_HELPER)).toBeInTheDocument();

    for (const [id, name, value] of STRING_DESIGN_CONTROLS) {
      const input = document.getElementById(id) as HTMLInputElement;
      expect(input).not.toBeNull();
      expect(input.value).toBe("");
      expect(input).not.toHaveAttribute("placeholder");
      fireEvent.change(input, { target: { value } });
      expect(onField).toHaveBeenCalledWith(name, Number(value));
    }
  });

  it("S4-5b. the float-window error renders under lithium-string-design-error", () => {
    renderFields({ errors: { floatWindow: "Enter both float limits, or neither." } });
    expect(screen.getByTestId("lithium-string-design-error")).toHaveTextContent(
      "Enter both float limits, or neither.",
    );
  });
});

describe("LithiumRatingFields — EBATT-945 recharge", () => {
  const RECHARGE_HELPER =
    "No value is assumed: a blank recharge time leaves the recharge not sized, a blank charge current limit is reported as not entered, a blank charge temperature window is not checked, and a blank charge efficiency factor is reported as 1.00.";
  const RECHARGE_CONTROLS = [
    ["lithium-recharge-time-hours", "rechargeTimeHours", "4"],
    ["lithium-charge-current-limit-a", "chargeCurrentLimitA", "100"],
    ["lithium-charge-temperature-min-c", "chargeTemperatureMinC", "0"],
    ["lithium-charge-temperature-max-c", "chargeTemperatureMaxC", "45"],
    ["lithium-charge-efficiency-factor", "chargeEfficiencyFactor", "1.05"],
  ] as const;

  it("S6-1. renders the RECHARGE kicker and helper, and five blank controls with no placeholder", () => {
    const { onField } = renderFields();

    expect(screen.getByText("RECHARGE")).toBeInTheDocument();
    expect(screen.getByText(RECHARGE_HELPER)).toBeInTheDocument();

    for (const [id, name, value] of RECHARGE_CONTROLS) {
      const input = document.getElementById(id) as HTMLInputElement;
      expect(input).not.toBeNull();
      expect(input.value).toBe("");
      expect(input).not.toHaveAttribute("placeholder");
      fireEvent.change(input, { target: { value } });
      expect(onField).toHaveBeenCalledWith(name, Number(value));
    }
  });

  it("S6-2. renders a per-field error under its input and the window error under lithium-recharge-error", () => {
    renderFields({
      errors: {
        chargeEfficiencyFactor: "chargeEfficiencyFactor 2.1 must be between 1 and 2.",
        chargeTemperatureWindow: "chargeTemperatureMaxC 5 °C must be above chargeTemperatureMinC 10 °C.",
      },
    });

    expect(
      screen.getByText("chargeEfficiencyFactor 2.1 must be between 1 and 2."),
    ).toBeInTheDocument();
    expect(screen.getByTestId("lithium-recharge-error")).toHaveTextContent(
      "chargeTemperatureMaxC 5 °C must be above chargeTemperatureMinC 10 °C.",
    );
  });
});
