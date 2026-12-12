// @vitest-environment jsdom
/**
 * EBATT-729 Sprint 3 §4.8 — the recommendation card's two new rows: the row's
 * catalogue battery capacity and that figure's rating basis from the payload.
 * Fixtures are typed payload literals: the card renders what the server sends
 * and performs no calculation.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { DcCatalogSystemInput } from "@/lib/calculations/shared/dc-system-types";
import type {
  DcPriceOnRequestOptionPayload,
  DcRecommendedSystemPayload,
} from "@/lib/dc-systems/types";
import type { DcRecommendApiResult } from "@/lib/dc-systems/configurator-form";
import { RATING_BASIS_NOT_STATED } from "@/lib/dc-systems/basis-match";
import { RecommendationCard } from "@/components/tools/DcRecommendationCard";
import { DcRecommendationCards } from "@/components/tools/DcRecommendationCards";

afterEach(cleanup);

function mkSystem(
  id: number,
  overrides: Partial<DcCatalogSystemInput> = {},
): DcCatalogSystemInput {
  return {
    id,
    batteryVoltage: 48,
    chargerAmps: 200,
    batteryCapacityAmpHours: 750,
    chargerEnclosureHeightMm: 2000,
    chargerEnclosureWidthMm: 800,
    chargerEnclosureDepthMm: 600,
    chargerEnclosureDescription: "Charger cabinet",
    batteryEnclosureHeightMm: 1600,
    batteryEnclosureWidthMm: 800,
    batteryEnclosureDepthMm: 600,
    batteryEnclosureDescription: "Battery stand",
    chargerInputSupply: 3,
    chargerInputMcbPolesCount: 3,
    chargerInputMcbPolesRating: 63,
    vendorDescription: `Vendor system ${id}`,
    countryOfOrigin: "New Zealand",
    originLatitudeDeg: -36.8485,
    originLongitudeDeg: 174.7633,
    totalPrice: 18000,
    currencyType: "USD",
    ...overrides,
  };
}

function mkPriced(
  id: number,
  overrides: Partial<DcRecommendedSystemPayload> = {},
): DcRecommendedSystemPayload {
  return {
    system: mkSystem(id),
    surplusChargingCapacity: 0.0759,
    surplusBatteryCapacity: 0.06479,
    typicalHeatLoadW: 2673,
    footprintSqMm: 1640000,
    genericSystemId: `GS-${id}`,
    landedCostCurrencyConversion: 0.65,
    deliveryCostFactor: 1.05,
    estimatedLandedCost: 12345.6,
    landedCostCurrency: "USD",
    reviewStatus: "unreviewed",
    dataVintage: "2026",
    priceIndicative: true,
    publisherOrgId: "org_kereru",
    publisherName: "Kereru Power",
    ...overrides,
  };
}

function mkHidden(
  id: number,
  overrides: Partial<DcPriceOnRequestOptionPayload> = {},
): DcPriceOnRequestOptionPayload {
  const { totalPrice: _totalPrice, currencyType: _currencyType, ...system } = mkSystem(id);
  return {
    system,
    surplusChargingCapacity: 0.0759,
    surplusBatteryCapacity: 0.06479,
    typicalHeatLoadW: 2673,
    footprintSqMm: 1640000,
    genericSystemId: `GS-${id}`,
    reviewStatus: "unreviewed",
    dataVintage: "2019-2020",
    publisherOrgId: "org_ebatt",
    publisherName: "eBatt",
    priceOnRequest: true,
    ...overrides,
  };
}

function mkResult(
  overrides: Partial<DcRecommendApiResult["recommendation"]> = {},
): DcRecommendApiResult {
  return {
    requirement: {
      batteryAgingFactor: 1.25,
      capacityRatingFactor: 1.16,
      batteryTemperatureCorrectionFactor: 1.3,
      totalLoadWatts: 13000,
      totalEnergyDemandWh: 25133.3,
      designEnergyDemandWh: 30160,
      optimumBatteryCapacityAh: 701.9,
      continuousLoadCurrentA: 46.3,
      optimumChargerContinuousRatingA: 116.5,
    },
    recommendation: {
      cheapest: mkPriced(12956, { estimatedLandedCost: 26280 }),
      smallest: mkPriced(12622, { estimatedLandedCost: 34550 }),
      candidateCount: 676,
      deliveryEstimated: true,
      ...overrides,
    },
    skippedOriginRows: 0,
  };
}

/** The `<dd>` beside the `<dt>` carrying `label` — the Row structure. */
function valueOf(label: string): string {
  const dt = screen.getByText(label);
  const dd = dt.nextElementSibling;
  expect(dd, `no <dd> after "${label}"`).not.toBeNull();
  return dd?.textContent ?? "";
}

describe("RecommendationCard — battery capacity and rating basis (EBATT-729)", () => {
  it("case 1: a priced pick renders its Ah and its stated rating basis", () => {
    render(
      <RecommendationCard
        heading="Cheapest"
        choice="cheapest"
        rec={mkPriced(1, {
          system: mkSystem(1, { batteryCapacityAmpHours: 640 }),
          ratingBasis: { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 },
        })}
      />,
    );
    expect(valueOf("Battery capacity")).toBe("640 Ah");
    expect(valueOf("Capacity rating basis")).toBe("8 h to 1.80 V per cell at 25 °C");
  });

  it("case 2a: a price-on-request pick with a null basis says it is not stated", () => {
    render(
      <RecommendationCard
        heading="Smallest"
        choice="smallest"
        rec={mkHidden(2, { ratingBasis: null })}
      />,
    );
    expect(valueOf("Capacity rating basis")).toBe(RATING_BASIS_NOT_STATED);
  });

  it("case 2b: a payload saved before the basis key existed says it is not stated", () => {
    const rec = mkPriced(3);
    expect("ratingBasis" in rec).toBe(false);
    render(<RecommendationCard heading="Cheapest" choice="cheapest" rec={rec} />);
    expect(valueOf("Capacity rating basis")).toBe(RATING_BASIS_NOT_STATED);
  });

  it("case 3: the two rows sit directly after Footprint", () => {
    render(<RecommendationCard heading="Cheapest" choice="cheapest" rec={mkPriced(1)} />);
    const labels = Array.from(document.querySelectorAll("dl dt")).map((dt) => dt.textContent);
    const start = labels.indexOf("Footprint");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(labels.slice(start, start + 4)).toEqual([
      "Footprint",
      "Battery capacity",
      "Capacity rating basis",
      "Charger enclosure",
    ]);
  });

  it("case 4: DcRecommendationCards still renders the card through the import", () => {
    render(
      <DcRecommendationCards
        result={mkResult({
          cheapest: mkPriced(12956, {
            system: mkSystem(12956, { batteryCapacityAmpHours: 640 }),
            ratingBasis: { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 },
          }),
          smallest: null,
        })}
      />,
    );
    expect(screen.getAllByText("Capacity rating basis")).toHaveLength(1);
    expect(screen.getByText("640 Ah")).toBeInTheDocument();
  });
});
