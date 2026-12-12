// @vitest-environment jsdom
/**
 * EBATT-931 Sprint 2 — the three battery summary cards read the tool output.
 *
 * searchBatteries returns a summary with `model_name` / `nominal_capacity_ah`;
 * getBatteryDetail and compareBatteries return `{ battery, discharge_rates }`
 * wrappers. These cases pin the field mapping, the absent-value rule (no row
 * and no unit when a value is missing) and the router dispatch.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import {
  SearchBatteriesCard,
  BatteryDetailCard,
  CompareBatteriesCard,
  type BatteryDetail,
  type CompareBatteriesOutput,
} from "@/components/ai/cards/battery-summary-cards";
import { getToolCard } from "@/components/ai/ToolResultCard";
import {
  INCOMPLETE_DISCHARGE_BADGE,
  DEACTIVATED_BADGE,
} from "@/lib/batteries/badge-copy";

afterEach(() => {
  cleanup();
});

const SEARCH_OUTPUT = {
  batteries: [
    {
      id: 7,
      model_name: "RA-FICTIONAL-100",
      manufacturer: "Fictional Cell Co",
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
    },
  ],
  total: 1,
};

describe("SearchBatteriesCard field mapping", () => {
  it("renders the real tool summary fields", () => {
    render(<SearchBatteriesCard data={SEARCH_OUTPUT} />);
    expect(screen.getByText("RA-FICTIONAL-100")).toBeInTheDocument();
    expect(screen.getByText(/12V/)).toBeInTheDocument();
    expect(screen.getByText(/100Ah/)).toBeInTheDocument();
  });

  it("does not render a fixture built with the old field names", () => {
    render(
      <SearchBatteriesCard
        data={{
          batteries: [
            {
              model: "OLD-SHAPE-1",
              manufacturer: "Fictional Cell Co",
              chemistry: "VRLA",
              nominal_voltage: 12,
              capacity_ah: 100,
            },
          ],
          total: 1,
        } as unknown as typeof SEARCH_OUTPUT}
      />,
    );
    expect(screen.queryByText("OLD-SHAPE-1")).not.toBeInTheDocument();
    expect(screen.queryByText(/100Ah/)).not.toBeInTheDocument();
  });

  it("renders no capacity unit when nominal_capacity_ah is omitted", () => {
    render(
      <SearchBatteriesCard
        data={{ batteries: [{ model_name: "RA-FICTIONAL-100", nominal_voltage: 12 }], total: 1 }}
      />,
    );
    expect(screen.queryByText(/\d+Ah/)).not.toBeInTheDocument();
    expect(screen.getByText(/12V/)).toBeInTheDocument();
  });

  it("renders no voltage unit when nominal_voltage is omitted", () => {
    render(
      <SearchBatteriesCard
        data={{ batteries: [{ model_name: "RA-FICTIONAL-100", nominal_capacity_ah: 100 }], total: 1 }}
      />,
    );
    expect(screen.queryByText(/\d+V/)).not.toBeInTheDocument();
    expect(screen.getByText(/100Ah/)).toBeInTheDocument();
  });

  it("still renders the model name when both units are absent", () => {
    render(<SearchBatteriesCard data={{ batteries: [{ model_name: "RA-FICTIONAL-100" }], total: 1 }} />);
    expect(screen.getByText("RA-FICTIONAL-100")).toBeInTheDocument();
  });
});

function detail(battery: Record<string, unknown>): BatteryDetail {
  return { battery, discharge_rates: {} } as unknown as BatteryDetail;
}

const DETAIL_BATTERY = {
  id: 1,
  model_name: "RA-FICTIONAL-100",
  manufacturer: "Fictional Cell Co",
  chemistry: "VRLA",
  nominal_voltage: 12,
  nominal_capacity_ah: 100,
  weight_kg: 45,
  design_life_years: 10,
  dimensions: { length_mm: 330, width_mm: 171, height_mm: 214 },
};

describe("BatteryDetailCard field mapping", () => {
  it("renders the nested battery row", () => {
    render(<BatteryDetailCard data={detail(DETAIL_BATTERY)} />);
    expect(screen.getByText("RA-FICTIONAL-100")).toBeInTheDocument();
    expect(screen.getByText("Fictional Cell Co")).toBeInTheDocument();
    expect(screen.getByText("VRLA")).toBeInTheDocument();
    expect(screen.getByText("12V")).toBeInTheDocument();
    expect(screen.getByText("100Ah")).toBeInTheDocument();
    expect(screen.getByText("45kg")).toBeInTheDocument();
    expect(screen.getByText("10 years")).toBeInTheDocument();
    expect(screen.getByText("330×171×214mm")).toBeInTheDocument();
  });

  it("renders no weight row and no unit when weight_kg is null", () => {
    const { container } = render(<BatteryDetailCard data={detail({ ...DETAIL_BATTERY, weight_kg: null })} />);
    expect(container.textContent).not.toContain("kg");
    expect(container.textContent).not.toContain("null");
    expect(screen.getByText("RA-FICTIONAL-100")).toBeInTheDocument();
  });

  it("positive control: weight_kg 45 renders 45kg", () => {
    render(<BatteryDetailCard data={detail(DETAIL_BATTERY)} />);
    expect(screen.getByText("45kg")).toBeInTheDocument();
  });

  it("tolerates a missing data.battery and renders no badge", () => {
    const { container } = render(
      <BatteryDetailCard
        data={{ has_discharge_data: false, deactivated: true } as unknown as BatteryDetail}
      />,
    );
    expect(container.textContent).not.toContain("undefined");
    expect(screen.queryByText(INCOMPLETE_DISCHARGE_BADGE)).not.toBeInTheDocument();
    expect(screen.queryByText(DEACTIVATED_BADGE)).not.toBeInTheDocument();
  });
});

describe("CompareBatteriesCard field mapping", () => {
  const compare: CompareBatteriesOutput = {
    batteries: [
      detail({ ...DETAIL_BATTERY, model_name: "RA-FICTIONAL-101", weight_kg: 45 }),
      detail({ ...DETAIL_BATTERY, model_name: "RA-FICTIONAL-102", weight_kg: null }),
    ],
  };

  it("renders both model names and one unit for the row that has a weight", () => {
    const { container } = render(<CompareBatteriesCard data={compare} />);
    expect(screen.getByText(/RA-FICTIONAL-101/)).toBeInTheDocument();
    expect(screen.getByText(/RA-FICTIONAL-102/)).toBeInTheDocument();
    const text = container.textContent ?? "";
    expect(text.split("kg").length - 1).toBe(1);
    expect(text).not.toContain("undefined");
    expect(text).not.toContain("null");
  });

  it("keeps the empty-list JSON path", () => {
    const { container } = render(<CompareBatteriesCard data={{ batteries: [] }} />);
    expect(container.querySelector("pre")).not.toBeNull();
  });
});

describe("getToolCard dispatch", () => {
  it("returns the search card for searchBatteries", () => {
    const element = getToolCard("searchBatteries", SEARCH_OUTPUT);
    expect(element.type).toBe(SearchBatteriesCard);
  });

  it("returns the detail card for getBatteryDetail", () => {
    const element = getToolCard("getBatteryDetail", detail(DETAIL_BATTERY));
    expect(element.type).toBe(BatteryDetailCard);
  });

  it("returns the compare card for compareBatteries", () => {
    const element = getToolCard("compareBatteries", {
      batteries: [detail(DETAIL_BATTERY)],
    });
    expect(element.type).toBe(CompareBatteriesCard);
  });
});
