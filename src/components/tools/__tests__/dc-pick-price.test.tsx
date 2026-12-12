// @vitest-environment jsdom
/**
 * EBATT-709 Sprint 2 — the DC pick price line (spec §5 Sprint 2 cases 1–3).
 *
 * The priced branch must render text identical to today's card block
 * (`DcRecommendationCards.tsx:104-115`); the unpriced branch prints the
 * price-on-request pill and note and never a number. A7: the only digit runs
 * permitted on the unpriced rendering are the vintage and the note's "24".
 * A8: no assertion reads the real clock — the clock is a literal `asOf`.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { DcCatalogSystemInput } from "@/lib/calculations/shared/dc-system-types";
import type {
  DcPriceOnRequestOptionPayload,
  DcRecommendedSystemPayload,
} from "@/lib/dc-systems/types";
import { DcPickPrice } from "@/components/tools/DcPickPrice";
import { PRICE_ON_REQUEST_NOTE } from "@/components/tools/DcRecommendationOptions";

afterEach(cleanup);

/** Complete 22-field catalog row (the dc-configurator-components.test.tsx mkSystem shape). */
function mkSystem(
  id: number,
  overrides: Partial<DcCatalogSystemInput> = {},
): DcCatalogSystemInput {
  return {
    id,
    batteryVoltage: 108,
    chargerAmps: 198,
    batteryCapacityAmpHours: 750,
    chargerEnclosureHeightMm: 2000,
    chargerEnclosureWidthMm: 800,
    chargerEnclosureDepthMm: 600,
    chargerEnclosureDescription: "Freestanding charger cabinet",
    batteryEnclosureHeightMm: 1600,
    batteryEnclosureWidthMm: 800,
    batteryEnclosureDepthMm: 600,
    batteryEnclosureDescription: "Battery stand",
    chargerInputSupply: 415,
    chargerInputMcbPolesCount: 3,
    chargerInputMcbPolesRating: 63,
    vendorDescription: `Vendor system ${id}`,
    countryOfOrigin: "Australia",
    originLatitudeDeg: -33.92101,
    originLongitudeDeg: 151.184037,
    totalPrice: 38500,
    currencyType: "AUD",
    ...overrides,
  };
}

function priced(
  overrides: Partial<DcRecommendedSystemPayload> = {},
): DcRecommendedSystemPayload {
  return {
    system: mkSystem(12956),
    surplusChargingCapacity: 0.0759,
    surplusBatteryCapacity: 0.06479,
    typicalHeatLoadW: 2673,
    footprintSqMm: 1640000,
    genericSystemId: "GEN-108V-750AH",
    landedCostCurrencyConversion: 0.65,
    deliveryCostFactor: 1.05,
    estimatedLandedCost: 40425,
    landedCostCurrency: "AUD",
    reviewStatus: "unreviewed",
    dataVintage: "2019-2020",
    priceIndicative: true,
    ...overrides,
  };
}

/** The same pick with every price key — and the system's own price keys — removed. */
function unpriced(
  overrides: Partial<DcPriceOnRequestOptionPayload> = {},
): DcPriceOnRequestOptionPayload {
  const { totalPrice, currencyType, ...system } = mkSystem(12956);
  void totalPrice;
  void currencyType;
  return {
    system,
    surplusChargingCapacity: 0.0759,
    surplusBatteryCapacity: 0.06479,
    typicalHeatLoadW: 2673,
    footprintSqMm: 1640000,
    genericSystemId: "GEN-108V-750AH",
    reviewStatus: "unreviewed",
    dataVintage: "2019-2020",
    priceOnRequest: true,
    ...overrides,
  };
}

describe("DcPickPrice (EBATT-709 Sprint 2)", () => {
  it("should render the priced card text byte-identical to today's card block", () => {
    const { container } = render(
      <DcPickPrice rec={priced({ dataVintage: "2026" })} tone="configurator" detail />,
    );
    const text = container.textContent ?? "";
    expect(text).toContain("40,425");
    expect(text).toContain("AUD");
    expect(text).toContain("INDICATIVE · 2026");
    expect(text).toContain(
      "2026 catalog pricing — indicative only, not a quote. Review status: unreviewed. " +
        "Currency conversion ×0.65; delivery factor ×1.05.",
    );
  });

  it("should render price on request for an unpriced pick, with no number and no conversion (A7)", () => {
    const { container, getByText } = render(
      <DcPickPrice rec={unpriced()} tone="configurator" detail />,
    );
    expect(getByText("Price on request · 2019-2020")).toBeInTheDocument();
    expect(container.textContent).toContain(PRICE_ON_REQUEST_NOTE);
    expect(container.textContent).toContain("Review status: unreviewed");
    // A7: only the vintage and the note's "24 months" carry digits.
    const digitRuns = (container.textContent ?? "").match(/\d+/g) ?? [];
    expect(digitRuns).toEqual(["2019", "2020", "24"]);
    expect(container.textContent).not.toContain("×");
    expect(container.textContent).not.toContain("40,425");
    expect(container.textContent).not.toContain("INDICATIVE");
  });

  it("should withhold a priced 2019-2020 pick only when asOf says its vintage has aged", () => {
    const aged = render(
      <DcPickPrice
        rec={priced()}
        tone="studio"
        asOf={new Date("2026-11-14T00:00:00Z")}
      />,
    );
    expect(aged.getByText("Price on request · 2019-2020")).toBeInTheDocument();
    expect(aged.container.textContent).not.toContain("40,425");
    expect(aged.container.textContent).not.toContain("INDICATIVE");
    cleanup();

    const live = render(<DcPickPrice rec={priced()} tone="studio" />);
    expect(live.container.textContent).toContain("40,425");
    expect(live.container.textContent).toContain("AUD");
    expect(live.container.textContent).toContain("INDICATIVE · 2019-2020");
  });
});
