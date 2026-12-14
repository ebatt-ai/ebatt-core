// @vitest-environment jsdom
/**
 * EBATT-990 Sprint 2 (SPEC §4.5 / case 4): the battery detail specs grid prints the stored rating
 * basis as `20 h to 1.75 V/cell at 20 °C` for a 20-hour Deep Cycle Gel row, and `—` when the payload
 * carries a null or absent basis (old-shape KV payload). Fetch and navigation mocks follow
 * src/app/room-layout/__tests__/selected-battery-review-status.test.tsx.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "990" }),
}));

vi.mock("lucide-react", () => ({
  ArrowLeft: (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": "arrow-left", ...props }),
  Loader2: (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": "loader", ...props }),
}));

const BATTERY = {
  manufacturer: "EverExceed",
  model_name: "12-100G",
  product_range: "EE Deep Cycle Gel Range",
  chemistry: "VRLA",
  nominal_voltage: 12,
  cell_count: 6,
  nominal_capacity_ah: 100,
  weight_kg: 31,
  dimensions: { length_mm: 305, width_mm: 168, height_mm: 215 },
  design_life_years: 12,
};

let body: unknown;

function installFetchMock(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/auth/check")) {
        return { ok: true, status: 200, json: async () => ({ ok: true }) } as unknown as Response;
      }
      if (url.includes("/api/v1/batteries/990")) {
        return { ok: true, status: 200, json: async () => body } as unknown as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }),
  );
}

import BatteryDetailClient from "@/components/batteries/BatteryDetailClient";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BatteryDetailClient — Rating basis (EBATT-990 Sprint 2)", () => {
  it("should print the stored 20-hour basis and its label", async () => {
    body = {
      success: true,
      result: {
        battery: { ...BATTERY, rating_basis: { capacity_rate_hours: 20, end_cell_voltage: 1.75, capacity_ref_temp_c: 20 } },
        discharge_rates: {},
      },
    };
    installFetchMock();
    render(<BatteryDetailClient />);

    expect(await screen.findByText("20 h to 1.75 V/cell at 20 °C")).toBeInTheDocument();
    expect(screen.getByText("Rating basis")).toBeInTheDocument();
  });

  it("should print a dash and no sentence when the basis is null", async () => {
    body = { success: true, result: { battery: { ...BATTERY, rating_basis: null }, discharge_rates: {} } };
    installFetchMock();
    render(<BatteryDetailClient />);

    expect(await screen.findByText("Rating basis")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText(/h to .* V\/cell at .* °C/)).toBeNull();
  });

  it("should print a dash when the payload omits the basis (old-shape result)", async () => {
    body = { success: true, result: { battery: { ...BATTERY }, discharge_rates: {} } };
    installFetchMock();
    render(<BatteryDetailClient />);

    expect(await screen.findByText("Rating basis")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText(/h to .* V\/cell at .* °C/)).toBeNull();
  });
});
