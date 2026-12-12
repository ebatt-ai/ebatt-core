// @vitest-environment jsdom
/**
 * EBATT-645 (mt-bf BF-8, OD-15) — the DCSC RFQ payload carries the priced
 * system's `dataVintage` / `reviewStatus`, and the quote source card renders
 * `INDICATIVE · <vintage>` beside the price with the review status, never a
 * bare price.
 *
 * Cases (SPEC §5, plan §2 Phase 4):
 *   5 — a payload stored WITH both keys renders the configurator's pill text
 *       `INDICATIVE · 2019-2020` inside `dc-price-vintage-quote`, the unchanged
 *       cost string `USD 12345`, and a `Review Status` row reading `unreviewed`.
 *   6 — a legacy payload (both keys deleted) renders `INDICATIVE · vintage
 *       unknown` and `not recorded`; the price still renders.
 *   7 — a payload with no `estimatedLandedCost` renders neither the pill nor the
 *       `Review Status` row, while the other DCSC rows still render (the label
 *       qualifies a price; with no price there is nothing to qualify).
 *   8 — non-suppression: the EBATT-466 design-aid note still renders alongside
 *       the new rows, and an `ieee485_calculator` card gains no vintage testid.
 *
 * The payload is built with the REAL serializer (not a hand-typed JSON literal)
 * so a drift in the key names fails here rather than in production.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { serializeDcscSourceData } from "@/hooks/useRequestQuote";
import type { DcSystemNumericOutputs } from "@/lib/calculations/shared/dc-system-types";
import type { DcscSizingPremises } from "@/lib/quotes/sizing-premises";
import QuoteSourceCard from "@/components/quotes/QuoteSourceCard";

afterEach(() => {
  cleanup();
});

const requirement: DcSystemNumericOutputs = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 2400,
  totalEnergyDemandWh: 4800,
  designEnergyDemandWh: 5280,
  optimumBatteryCapacityAh: 200.4,
  continuousLoadCurrentA: 21.8,
  optimumChargerContinuousRatingA: 60.7,
};

/** EBATT-766: the REQUIRED DCSC sizing premises for the serializer. */
const premises: DcscSizingPremises = {
  loadProfile: [{ isContinuous: true, powerWatts: 2400, durationMinutes: 240 }],
  durationMinutes: 240,
  temperatureC: 25,
  depthOfDischargePercent: 85,
};

function payload(overrides: { withPrice?: boolean } = {}): string {
  return serializeDcscSourceData({
    nominalBatteryVoltage: 110,
    requirement,
    choice: "cheapest",
    selectedSystemId: "sys-9",
    estimatedLandedCost: overrides.withPrice === false ? undefined : 12345,
    landedCostCurrency: overrides.withPrice === false ? undefined : "USD",
    dataVintage: "2019-2020",
    reviewStatus: "unreviewed",
    premises,
  });
}

function renderCard(sourceDataJson: string, sourceType = "dcsc_configurator"): void {
  render(<QuoteSourceCard sourceType={sourceType} sourceDataJson={sourceDataJson} />);
}

describe("EBATT-645 — the DCSC quote card carries the price vintage", () => {
  it("case 5 — renders the configurator's INDICATIVE · <vintage> pill and the review status", () => {
    renderCard(payload());

    const pill = screen.getByTestId("dc-price-vintage-quote");
    expect(pill).toHaveTextContent("INDICATIVE · 2019-2020");
    expect(within(pill).getByText("INDICATIVE · 2019-2020")).toBeInTheDocument();
    // The cost string is computed exactly as before this change.
    expect(screen.getByText("USD 12345")).toBeInTheDocument();
    expect(screen.getByText("Review Status")).toBeInTheDocument();
    expect(screen.getByText("unreviewed")).toBeInTheDocument();
  });

  it("case 6 — a legacy payload falls back to vintage unknown / not recorded, never a bare price", () => {
    const legacy = JSON.parse(payload()) as Record<string, unknown>;
    delete legacy.dataVintage;
    delete legacy.reviewStatus;

    renderCard(JSON.stringify(legacy));

    expect(screen.getByTestId("dc-price-vintage-quote")).toHaveTextContent(
      "INDICATIVE · vintage unknown",
    );
    // EBATT-679: the Publisher row also falls back to "not recorded", so scope to the Review Status row.
    const reviewRow = screen.getByText("Review Status").closest("div");
    expect(reviewRow).not.toBeNull();
    expect(within(reviewRow as HTMLElement).getByText("not recorded")).toBeInTheDocument();
    expect(screen.getByText("USD 12345")).toBeInTheDocument();
  });

  it("case 7 — with no estimated cost neither the pill nor the review-status row renders", () => {
    renderCard(payload({ withPrice: false }));

    expect(screen.queryByTestId("dc-price-vintage-quote")).toBeNull();
    expect(screen.queryByText("Review Status")).toBeNull();
    // The rest of the DCSC branch is untouched.
    expect(screen.getByText("Charger Rating")).toBeInTheDocument();
    expect(screen.getByText("60.7 A")).toBeInTheDocument();
  });

  it("case 8 — the EBATT-466 design-aid note still renders alongside the new rows", () => {
    renderCard(payload());

    expect(screen.getByTestId("dc-capacity-design-aid-quote")).toBeInTheDocument();
    expect(screen.getByTestId("dc-price-vintage-quote")).toHaveTextContent(
      "INDICATIVE · 2019-2020",
    );
  });

  it("case 8 — a non-DCSC payload gains no vintage pill", () => {
    renderCard(
      JSON.stringify({
        calculationType: "ieee485",
        systemVoltage: 48,
        chemistry: "VRLA",
        requiredCapacityAh: 176,
      }),
      "ieee485_calculator",
    );

    expect(screen.queryByTestId("dc-price-vintage-quote")).toBeNull();
    expect(screen.queryByText("Review Status")).toBeNull();
    expect(screen.getByText("Required Capacity")).toBeInTheDocument();
  });
});
