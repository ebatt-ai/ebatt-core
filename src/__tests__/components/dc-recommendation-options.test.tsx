// @vitest-environment jsdom
/**
 * EBATT-678 Sprint 3 §4.7 — the options list, the A4 in-market empty message
 * and the A5 "priced" headings. Fixtures are typed payload literals: the UI
 * renders what the server sends and performs no calculation.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { DcCatalogSystemInput } from "@/lib/calculations/shared/dc-system-types";
import type {
  DcPriceOnRequestOptionPayload,
  DcRecommendedSystemPayload,
} from "@/lib/dc-systems/types";
import type { DcRecommendApiResult } from "@/lib/dc-systems/configurator-form";
import {
  CUSTODIAN_BADGE,
  DcRecommendationOptions,
  NO_PRICED_OPTIONS_HEADING,
  OPTION_QUOTE_LABEL,
  OPTIONS_HEADING,
  PRICE_ON_REQUEST_NOTE,
} from "@/components/tools/DcRecommendationOptions";
import { DcRecommendationCards } from "@/components/tools/DcRecommendationCards";
import { RATING_BASIS_NOT_STATED } from "@/lib/dc-systems/basis-match";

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
  const { totalPrice: _totalPrice, currencyType: _currencyType, ...system } = mkSystem(id, {
    vendorDescription: "Vendor hidden system",
  });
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

describe("DcRecommendationOptions (EBATT-678 §4.7)", () => {
  it("case 5: renders one item per option, in the given order", () => {
    render(
      <DcRecommendationOptions
        options={[mkPriced(12956), mkPriced(12622)]}
        noPricedCandidate={false}
      />,
    );
    const items = screen.getAllByTestId("dc-recommendation-option");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("Vendor system 12956");
    expect(items[1].textContent).toContain("Vendor system 12622");
  });

  it("case 6: a priced option shows the formatted landed cost, currency and INDICATIVE pill", () => {
    render(<DcRecommendationOptions options={[mkPriced(12956)]} noPricedCandidate={false} />);
    const item = screen.getByTestId("dc-recommendation-option");
    expect(item.textContent).toContain("12,346");
    expect(item.textContent).toContain("USD");
    expect(item.textContent).toContain("INDICATIVE · 2026");
    expect(item.textContent).toContain("Review status: unreviewed");
  });

  it("case 7: a price-on-request option shows the note and no price or derived numbers", () => {
    render(
      <DcRecommendationOptions options={[mkHidden(12622), mkPriced(12956)]} noPricedCandidate />,
    );
    const item = screen.getAllByTestId("dc-recommendation-option")[0];
    // EBATT-729 adds a labelled catalogue-Ah/basis line to every option; strip it
    // from this price-and-derived-numbers check. Its own content is asserted by
    // case 3, so nothing about the price or sizing surface goes unchecked.
    const basisLine = screen.getAllByTestId("dc-recommendation-option-basis")[0];
    const text = (item.textContent ?? "").split(basisLine.textContent ?? "").join("");
    expect(text).toContain("Price on request · 2019-2020");
    expect(text).toContain(PRICE_ON_REQUEST_NOTE);
    expect(text).not.toContain("12,346");
    const stripped = text
      .split("2019-2020")
      .join("")
      .split("GS-12622")
      .join("");
    expect(stripped).not.toMatch(/\d{3,}/);
  });

  it("case 3: each option prints its catalogue Ah and rating basis (EBATT-729)", () => {
    render(
      <DcRecommendationOptions
        options={[
          mkPriced(1, {
            system: mkSystem(1, { batteryCapacityAmpHours: 640 }),
            ratingBasis: { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 },
          }),
          mkHidden(2, { ratingBasis: null }),
        ]}
        noPricedCandidate={false}
      />,
    );
    const lines = screen.getAllByTestId("dc-recommendation-option-basis");
    expect(lines).toHaveLength(2);
    expect(lines[0].textContent).toBe("Battery 640 Ah · 8 h to 1.80 V per cell at 25 °C");
    expect(lines[1].textContent).toBe(`Battery 750 Ah · ${RATING_BASIS_NOT_STATED}`);
  });

  it("case 3b: an option whose payload predates the basis key says it is not stated", () => {
    const opt = mkPriced(3);
    expect("ratingBasis" in opt).toBe(false);
    render(<DcRecommendationOptions options={[opt]} noPricedCandidate={false} />);
    expect(screen.getByTestId("dc-recommendation-option-basis").textContent).toBe(
      `Battery 750 Ah · ${RATING_BASIS_NOT_STATED}`,
    );
  });

  it("case 8: trust badge names the custodian, a publisher, or neither", () => {
    render(
      <DcRecommendationOptions
        options={[
          mkHidden(1, { publisherOrgId: "org_ebatt" }),
          mkPriced(2, { publisherOrgId: "org_kereru", publisherName: "Kereru Power" }),
          mkPriced(3, { publisherOrgId: undefined, publisherName: undefined }),
        ]}
        noPricedCandidate={false}
      />,
    );
    const items = screen.getAllByTestId("dc-recommendation-option");
    expect(items[0].textContent).toContain(CUSTODIAN_BADGE);
    expect(items[1].textContent).toContain("Published by Kereru Power");
    expect(items[2].textContent).not.toContain(CUSTODIAN_BADGE);
    expect(items[2].textContent).not.toContain("Published by");
  });

  it("case 9: an empty options list renders nothing", () => {
    const { container } = render(
      <DcRecommendationOptions options={[]} noPricedCandidate={false} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("case 10: the heading explains an all-price-on-request result", () => {
    const { unmount } = render(
      <DcRecommendationOptions options={[mkHidden(1)]} noPricedCandidate />,
    );
    expect(screen.getByText(NO_PRICED_OPTIONS_HEADING)).toBeInTheDocument();
    unmount();
    render(<DcRecommendationOptions options={[mkHidden(1)]} noPricedCandidate={false} />);
    expect(screen.getByText(OPTIONS_HEADING)).toBeInTheDocument();
  });

  // EBATT-679 Sprint 5 — the per-option request-quotes action.
  it("case 10b: no handler → no button", () => {
    render(<DcRecommendationOptions options={[mkPriced(1), mkHidden(2)]} noPricedCandidate={false} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("case 10c: a handler renders one button per option and a click passes the option and 'option'", () => {
    const handler = vi.fn();
    render(
      <DcRecommendationOptions
        options={[mkPriced(1), mkHidden(2)]}
        noPricedCandidate={false}
        onRequestQuotes={handler}
      />,
    );
    const buttons = screen.getAllByRole("button", { name: OPTION_QUOTE_LABEL });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].system.id).toBe(2);
    expect(handler.mock.calls[0][1]).toBe("option");
  });
});

describe("DcRecommendationCards — options, A4 and A5 (EBATT-678)", () => {
  it("case 11: no options field → no list, shipped headings byte-identical", () => {
    render(<DcRecommendationCards result={mkResult()} />);
    expect(screen.queryByTestId("dc-recommendation-options")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Cheapest" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Smallest" })).toBeInTheDocument();
  });

  it("case 12: a price-on-request option makes the headings say 'priced'", () => {
    const { container } = render(
      <DcRecommendationCards result={mkResult({ options: [mkPriced(12956), mkHidden(1)] })} />,
    );
    expect(screen.getByRole("heading", { level: 3, name: "Cheapest priced" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Smallest priced" })).toBeInTheDocument();
    const list = screen.getByTestId("dc-recommendation-options");
    const ordered = container.querySelectorAll("article, [data-testid='dc-recommendation-options']");
    expect(ordered[ordered.length - 1]).toBe(list);
  });

  it("case 12b: an identical cheapest/smallest merges into 'Cheapest & smallest priced'", () => {
    render(
      <DcRecommendationCards
        result={mkResult({
          cheapest: mkPriced(12956),
          smallest: mkPriced(12956),
          options: [mkHidden(1)],
        })}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 3, name: "Cheapest & smallest priced" }),
    ).toBeInTheDocument();
  });

  it("case 13: A4 — an in-market empty result names the delivery location", () => {
    const { unmount } = render(
      <DcRecommendationCards
        result={mkResult({ cheapest: null, smallest: null, candidateCount: 0, deliveryCountry: "NZ" })}
      />,
    );
    expect(
      screen.getByText(
        "No catalog system offered for this delivery location meets this requirement — reduce margins or growth, change voltage, or choose another delivery location",
      ),
    ).toBeInTheDocument();
    unmount();
    render(
      <DcRecommendationCards
        result={mkResult({ cheapest: null, smallest: null, candidateCount: 0, deliveryCountry: null })}
      />,
    );
    expect(
      screen.getByText(
        "No catalog system meets this requirement — reduce margins or growth, or change voltage",
      ),
    ).toBeInTheDocument();
  });

  it("case 14: every option price-on-request → no card, count line, explicit heading", () => {
    render(
      <DcRecommendationCards
        result={mkResult({
          cheapest: null,
          smallest: null,
          candidateCount: 3,
          options: [mkHidden(1), mkHidden(2)],
        })}
      />,
    );
    expect(screen.getByText("3 matching catalog systems")).toBeInTheDocument();
    expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(0);
    expect(screen.getByText(NO_PRICED_OPTIONS_HEADING)).toBeInTheDocument();
  });

  it("case 15: the cards pass onRequestQuotes through to the options list (EBATT-679)", () => {
    const handler = vi.fn();
    render(
      <DcRecommendationCards result={mkResult({ options: [mkPriced(1)] })} onRequestQuotes={handler} />,
    );
    fireEvent.click(screen.getByRole("button", { name: OPTION_QUOTE_LABEL }));
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].system.id).toBe(1);
    expect(handler.mock.calls[0][1]).toBe("option");
  });

  // EBATT-703 Sprint 3: the copy states the age rule, never the conditional market
  // rule, so it is true before and after the OD-37 flip.
  it("case 16: the price-on-request copy names the price age, never a market condition", () => {
    for (const copy of [PRICE_ON_REQUEST_NOTE, OPTIONS_HEADING, NO_PRICED_OPTIONS_HEADING]) {
      expect(copy).not.toContain("this market");
      expect(copy).not.toContain("publisher lists");
    }
    expect(PRICE_ON_REQUEST_NOTE).toContain("24 months old");
    expect(PRICE_ON_REQUEST_NOTE).toContain("not shown");
    expect(OPTIONS_HEADING).toContain("priced systems by indicative landed cost");
    expect(NO_PRICED_OPTIONS_HEADING).toContain("current price");
  });

  // EBATT-703 Sprint 4 (A4): with both picks null the footnote must not claim a comparison.
  const NO_CURRENT_PRICE_NOTE =
    "No current catalogue price — each system that fits is price on request.";
  const DELIVERY_NOTE =
    "Delivery cost factors are included in landed costs — estimate by region.";
  const LIST_PRICE_NOTE = "List-price comparison — no delivery estimate.";

  it("case 17: no priced pick prints the no-current-price note, even with a delivery estimate", () => {
    render(
      <DcRecommendationCards
        result={mkResult({
          cheapest: null,
          smallest: null,
          candidateCount: 3,
          options: [mkHidden(1), mkHidden(2)],
        })}
      />,
    );
    expect(screen.getByText(NO_CURRENT_PRICE_NOTE)).toBeInTheDocument();
    expect(screen.queryByText(LIST_PRICE_NOTE)).not.toBeInTheDocument();
    expect(screen.queryByText(DELIVERY_NOTE)).not.toBeInTheDocument();
  });

  it("case 18: a priced pick keeps the shipped two strings", () => {
    const { unmount } = render(<DcRecommendationCards result={mkResult()} />);
    expect(screen.getByText(DELIVERY_NOTE)).toBeInTheDocument();
    expect(screen.queryByText(NO_CURRENT_PRICE_NOTE)).not.toBeInTheDocument();
    unmount();
    render(<DcRecommendationCards result={mkResult({ deliveryEstimated: false })} />);
    expect(screen.getByText(LIST_PRICE_NOTE)).toBeInTheDocument();
    expect(screen.queryByText(NO_CURRENT_PRICE_NOTE)).not.toBeInTheDocument();
  });
});
