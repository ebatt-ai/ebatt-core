// @vitest-environment jsdom
/**
 * EBATT-319 Sprint 2 — incomplete / deactivated badge render matrix.
 *
 * Proves claim↔effect parity for the two SPEC §2 flags across the AI result
 * cards (SearchBatteries / BatteryDetail / CompareBatteries) and the battery
 * picker (CatalogBatteryTab), and pins the byte-exact copy (U+2014 em-dash).
 *
 * The BLOCKING correctness point (Risk R1): the incomplete badge fires only on
 * strict `has_discharge_data === false`. An absent/undefined flag (old-shape /
 * KV-cached rows) must render NO badge — a truthiness check would falsely flag
 * every legacy row. A dedicated case pins `undefined → no badge`.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import {
  SearchBatteriesCard,
  BatteryDetailCard,
  CompareBatteriesCard,
  type BatterySearchResult,
  type BatteryDetail,
} from "@/components/ai/cards/battery-summary-cards";
import CatalogBatteryTab from "@/components/batteries/CatalogBatteryTab";
import {
  INCOMPLETE_DISCHARGE_BADGE,
  DEACTIVATED_BADGE,
} from "@/lib/batteries/badge-copy";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function searchResult(over: Partial<BatterySearchResult>): BatterySearchResult {
  return {
    model_name: "M-1",
    manufacturer: "ACME",
    chemistry: "VRLA",
    nominal_voltage: 12,
    nominal_capacity_ah: 100,
    ...over,
  };
}

/**
 * Real getBatteryDetail / compareBatteries[n] output shape — a
 * { battery, discharge_rates } WRAPPER (the ToolResultCard router casts it to
 * BatteryDetail verbatim). The Sprint-1 derived flags live on `battery.*`, so
 * the fixture nests them there, exercising the true runtime read path
 * (`data.battery?.*`) rather than the flat shape the runtime never produces.
 */
function detail(batteryOver: Record<string, unknown>): BatteryDetail {
  return {
    battery: {
      id: 1,
      manufacturer: "ACME",
      model_name: "M-1",
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
      weight_kg: 30,
      design_life_years: 10,
      ...batteryOver,
    },
    discharge_rates: {},
  } as unknown as BatteryDetail;
}

describe("badge copy constants (byte-exact, U+2014)", () => {
  it("uses the em-dash, not a hyphen", () => {
    expect(INCOMPLETE_DISCHARGE_BADGE).toBe(
      "Incomplete — no discharge data; not valid for full IEEE485 selection ranking",
    );
    expect(DEACTIVATED_BADGE).toBe("Deactivated — retained for existing designs");
  });
});

describe("SearchBatteriesCard incomplete badge", () => {
  it("renders incomplete copy when has_discharge_data === false", () => {
    render(
      <SearchBatteriesCard
        data={{ batteries: [searchResult({ has_discharge_data: false })], total: 1 }}
      />,
    );
    expect(screen.getByText(INCOMPLETE_DISCHARGE_BADGE)).toBeInTheDocument();
  });

  it("renders no badge when has_discharge_data === true", () => {
    render(
      <SearchBatteriesCard
        data={{ batteries: [searchResult({ has_discharge_data: true })], total: 1 }}
      />,
    );
    expect(screen.queryByText(INCOMPLETE_DISCHARGE_BADGE)).not.toBeInTheDocument();
  });

  it("renders no badge when the flag is omitted (old shape) — R1", () => {
    render(<SearchBatteriesCard data={{ batteries: [searchResult({})], total: 1 }} />);
    expect(screen.queryByText(INCOMPLETE_DISCHARGE_BADGE)).not.toBeInTheDocument();
  });
});

describe("BatteryDetailCard badges", () => {
  it("renders incomplete copy when has_discharge_data === false", () => {
    render(<BatteryDetailCard data={detail({ has_discharge_data: false })} />);
    expect(screen.getByText(INCOMPLETE_DISCHARGE_BADGE)).toBeInTheDocument();
  });

  it("renders deactivated copy when deactivated === true", () => {
    render(<BatteryDetailCard data={detail({ deactivated: true })} />);
    expect(screen.getByText(DEACTIVATED_BADGE)).toBeInTheDocument();
  });

  it("renders neither badge when both flags omitted", () => {
    render(<BatteryDetailCard data={detail({})} />);
    expect(screen.queryByText(INCOMPLETE_DISCHARGE_BADGE)).not.toBeInTheDocument();
    expect(screen.queryByText(DEACTIVATED_BADGE)).not.toBeInTheDocument();
  });

  it("ignores a top-level flag — flags only render from data.battery (guards B1)", () => {
    // The wrapper tools never emit flags at the top level; this pins that the
    // card reads the nested location and guards against regressing back to the
    // rejected `data.has_discharge_data` / `data.deactivated` read.
    render(
      <BatteryDetailCard
        data={{ has_discharge_data: false, deactivated: true } as unknown as BatteryDetail}
      />,
    );
    expect(screen.queryByText(INCOMPLETE_DISCHARGE_BADGE)).not.toBeInTheDocument();
    expect(screen.queryByText(DEACTIVATED_BADGE)).not.toBeInTheDocument();
  });
});

describe("CompareBatteriesCard badges", () => {
  it("renders the deactivated copy for a deactivated battery", () => {
    render(
      <CompareBatteriesCard
        data={{
          batteries: [
            detail({ model_name: "LIVE-1" }),
            detail({ model_name: "DEAD-1", deactivated: true }),
          ],
        }}
      />,
    );
    expect(screen.getByText(DEACTIVATED_BADGE)).toBeInTheDocument();
    // Only the one deactivated row is flagged.
    expect(screen.getAllByText(DEACTIVATED_BADGE)).toHaveLength(1);
  });
});

function batteryRow(over: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 1,
    manufacturer: "ACME",
    model_name: "ROW-1",
    product_range: null,
    chemistry: "VRLA",
    nominal_voltage: 12,
    cell_count: 6,
    nominal_capacity_ah: 100,
    weight_kg: 30,
    dimensions: { length_mm: 100, width_mm: 100, height_mm: 100 },
    design_life_years: 10,
    ...over,
  };
}

describe("CatalogBatteryTab picker incomplete badge", () => {
  it("shows the incomplete copy exactly once — only on the rate-less row", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        result: {
          batteries: [
            batteryRow({ id: 1, model_name: "RATELESS-1", has_discharge_data: false }),
            batteryRow({ id: 2, model_name: "RATED-1", has_discharge_data: true }),
          ],
          pagination: { page: 1, limit: 20, total: 2, total_pages: 1 },
        },
      }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<CatalogBatteryTab isOpen onSelect={vi.fn()} />);

    // Await the on-mount fetch → table render.
    await screen.findByText("RATED-1");
    expect(screen.getAllByText(INCOMPLETE_DISCHARGE_BADGE)).toHaveLength(1);
  });
});
