// @vitest-environment jsdom
/**
 * EBATT-953 Sprint 3 — the catalogue-fill plate renders one row per value the
 * selected module filled and the operator has not edited, each printed with the
 * word `catalogue`; an empty mark set renders nothing (SPEC §4.3, plan 3.4).
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  catalogueLithiumFill,
  catalogueFillMarks,
} from "@/lib/batteries/lithium-catalogue-fill";
import type { LithiumModuleFill } from "@/lib/batteries/lithium-module-schemas";
import {
  EMPTY_LITHIUM_FIELDS,
  type LithiumSizingFieldValues,
} from "@/hooks/useLithiumSizingInputs";
import { LithiumCatalogueFill } from "@/components/tools/LithiumCatalogueFill";

afterEach(cleanup);

const MODULE: LithiumModuleFill = {
  cells_in_series: 16,
  module_low_voltage_disconnect_v: null,
  charge_voltage_v: 58.4,
  bms_discharge_cutoff_a: 100,
  short_time_peak_w: null,
  short_time_peak_w_seconds: null,
  short_time_peak_a: 230,
  short_time_peak_a_seconds: 10,
  charge_current_limit_a: 80,
  charge_temp_min_c: 0,
  charge_temp_max_c: 45,
  discharge_temp_min_c: -10,
  discharge_temp_max_c: 55,
  cycle_life_cycles: null,
  cycle_life_rate_c: null,
  cycle_life_temp_c: null,
  cycle_life_depth_pct: null,
  cycle_life_end_soh_pct: null,
  calendar_life_years: null,
};

function filledForm(): LithiumSizingFieldValues {
  const fill = catalogueLithiumFill({
    chemistry: "LiFePO4",
    nominal_capacity_ah: 230,
    lithium_module: MODULE,
  });
  return { ...EMPTY_LITHIUM_FIELDS, ...fill };
}

describe("LithiumCatalogueFill — the plate", () => {
  it("prints one row per marked field, with its value and the word catalogue", () => {
    const fields = filledForm();
    const marks = catalogueFillMarks(
      catalogueLithiumFill({
        chemistry: "LiFePO4",
        nominal_capacity_ah: 230,
        lithium_module: MODULE,
      })!,
      fields,
    );
    render(<LithiumCatalogueFill fields={fields} marks={marks} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    expect(screen.getByTestId("lithium-catalogue-continuousC")).toHaveTextContent(
      "continuous rating: 0.43 C — catalogue",
    );
    expect(screen.getByTestId("lithium-catalogue-cellChargeMaxV")).toHaveTextContent(
      "cell charge maximum: 3.65 V/cell — catalogue",
    );
  });

  it("renders the kicker and helper for one selected row", () => {
    const fields = filledForm();
    render(<LithiumCatalogueFill fields={fields} marks={new Set(["continuousC"])} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("CATALOGUE FILL")).toBeInTheDocument();
    expect(screen.getByText(/Filled from the selected module's stored/)).toBeInTheDocument();
  });

  it("renders nothing when the mark set is empty", () => {
    const { container } = render(
      <LithiumCatalogueFill fields={filledForm()} marks={new Set()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("omits an unmarked key even when the form carries its value", () => {
    const fields = filledForm();
    expect(fields.tiers[0].cRating).toBe(1);
    render(<LithiumCatalogueFill fields={fields} marks={new Set(["continuousC"])} />);
    expect(screen.queryByTestId("lithium-catalogue-tier1")).toBeNull();
  });
});
