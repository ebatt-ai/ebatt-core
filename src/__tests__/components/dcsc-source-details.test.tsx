// @vitest-environment jsdom
/**
 * EBATT-679 Sprint 4 — the DCSC branch extracted from QuoteSourceCard into DcscSourceDetails, with
 * the Publisher, Catalogue version and price-on-request rows.
 *
 * Cases 1-7 render the extracted component directly; cases 8-9 render QuoteSourceCard fed by the
 * REAL serializer, so they prove the extraction is wired and the key names agree end to end.
 *
 * LIMIT: component-level only. The rows are display copies of client-written source_data_json;
 * the routing facts are the quote_requests columns and are not exercised here.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { serializeDcscSourceData } from "@/hooks/useRequestQuote";
import type { DcSystemNumericOutputs } from "@/lib/calculations/shared/dc-system-types";
import type { DcscSizingPremises } from "@/lib/quotes/sizing-premises";
import { DESIGN_AID_NOTE } from "@/lib/calculations/shared/reference-only-parameters";
import { DCSC_PUBLISHER_UNKNOWN, DcscSourceDetails, type SourceDataDcsc } from "@/components/quotes/DcscSourceDetails";
import { RATING_BASIS_NOT_STATED } from "@/lib/dc-systems/basis-match";
import QuoteSourceCard from "@/components/quotes/QuoteSourceCard";

afterEach(() => cleanup());

const BASE: SourceDataDcsc = {
  calculationType: "dcsc_configurator",
  nominalBatteryVoltage: 110,
  optimumBatteryCapacityAh: 200.4,
  optimumChargerContinuousRatingA: 60.7,
  continuousLoadCurrentA: 21.8,
  totalLoadWatts: 2400,
  choice: "cheapest",
};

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

/** The value cell of the row whose label is `label`. */
function rowValue(label: string): HTMLElement {
  const row = screen.getByText(label).closest("div");
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

describe("EBATT-679 Sprint 4 — DcscSourceDetails", () => {
  it("1: a ranked option is labelled 'Ranked option', not 'Smallest footprint'", () => {
    render(<DcscSourceDetails data={{ ...BASE, choice: "option" }} />);

    expect(within(rowValue("Recommendation")).getByText("Ranked option")).toBeInTheDocument();
    expect(screen.queryByText("Smallest footprint")).toBeNull();
  });

  it("2: renders the publisher and the catalogue version", () => {
    render(<DcscSourceDetails data={{ ...BASE, publisherName: "Kereru Power", systemVersion: 2 }} />);

    expect(within(rowValue("Publisher")).getByText("Kereru Power")).toBeInTheDocument();
    expect(within(rowValue("Catalogue version")).getByText("v2")).toBeInTheDocument();
  });

  it("3: with no publisher the row reads 'not recorded' and no catalogue version row renders", () => {
    render(<DcscSourceDetails data={BASE} />);

    expect(within(rowValue("Publisher")).getByText("not recorded")).toBeInTheDocument();
    expect(screen.queryByText("Catalogue version")).toBeNull();
  });

  it("4: a price-on-request option says so with its vintage and review status, and no price", () => {
    const { container } = render(
      <DcscSourceDetails
        data={{ ...BASE, priceOnRequest: true, dataVintage: "2019-2020", reviewStatus: "flagged" }}
      />,
    );

    expect(within(rowValue("Estimated Cost")).getByText("Price on request · 2019-2020")).toBeInTheDocument();
    expect(within(rowValue("Review Status")).getByText("flagged")).toBeInTheDocument();
    expect(screen.queryByTestId("dc-price-vintage-quote")).toBeNull();
    // The whole row is the label plus the sentence: no currency, no number beside it.
    expect(rowValue("Estimated Cost").textContent).toBe("Estimated CostPrice on request · 2019-2020");
    expect(container.textContent ?? "").not.toContain("INDICATIVE");
  });

  it("5: a priced payload renders the cost, the INDICATIVE pill and the review status as before", () => {
    render(
      <DcscSourceDetails
        data={{
          ...BASE,
          estimatedLandedCost: 12345,
          landedCostCurrency: "USD",
          dataVintage: "2019-2020",
          reviewStatus: "unreviewed",
        }}
      />,
    );

    expect(screen.getByText("USD 12345")).toBeInTheDocument();
    expect(screen.getByTestId("dc-price-vintage-quote")).toHaveTextContent("INDICATIVE · 2019-2020");
    expect(within(rowValue("Review Status")).getByText("unreviewed")).toBeInTheDocument();
  });

  it("6: a legacy payload with no cost and no priceOnRequest renders no price rows", () => {
    render(<DcscSourceDetails data={BASE} />);

    expect(screen.queryByText("Estimated Cost")).toBeNull();
    expect(screen.queryByText("Review Status")).toBeNull();
    expect(screen.getByText("Charger Rating")).toBeInTheDocument();
    expect(screen.getByText("60.7 A")).toBeInTheDocument();
  });

  it("7: the EBATT-466 design-aid note still renders", () => {
    render(<DcscSourceDetails data={BASE} />);

    expect(screen.getByTestId("dc-capacity-design-aid-quote")).toHaveTextContent(DESIGN_AID_NOTE);
  });

  it("8: QuoteSourceCard renders the publisher and version rows from the real serializer", () => {
    const json = serializeDcscSourceData({
      nominalBatteryVoltage: 110,
      requirement,
      choice: "option",
      dataVintage: "2019-2020",
      reviewStatus: "unreviewed",
      publisherName: "Kereru Power",
      systemVersion: 2,
      premises,
    });
    render(<QuoteSourceCard sourceType="dcsc_configurator" sourceDataJson={json} />);

    expect(within(rowValue("Recommendation")).getByText("Ranked option")).toBeInTheDocument();
    expect(within(rowValue("Publisher")).getByText("Kereru Power")).toBeInTheDocument();
    expect(within(rowValue("Catalogue version")).getByText("v2")).toBeInTheDocument();
  });

  it("9: QuoteSourceCard renders price on request from the real serializer", () => {
    const json = serializeDcscSourceData({
      nominalBatteryVoltage: 110,
      requirement,
      choice: "option",
      dataVintage: "2019-2020",
      reviewStatus: "unreviewed",
      priceOnRequest: true,
      premises,
    });
    render(<QuoteSourceCard sourceType="dcsc_configurator" sourceDataJson={json} />);

    expect(screen.getByText("Price on request · 2019-2020")).toBeInTheDocument();
    expect(screen.queryByTestId("dc-price-vintage-quote")).toBeNull();
  });
});

describe("EBATT-729 Sprint 4 — the system rating basis row", () => {
  const BASIS = { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 };

  it("renders the stated basis beside the system", () => {
    render(<DcscSourceDetails data={{ ...BASE, ratingBasis: BASIS }} />);

    expect(within(rowValue("System rating basis")).getByText("8 h to 1.80 V per cell at 25 °C")).toBeInTheDocument();
  });

  it("renders 'Rating basis not stated' for a stored null", () => {
    render(<DcscSourceDetails data={{ ...BASE, ratingBasis: null }} />);

    expect(within(rowValue("System rating basis")).getByText(RATING_BASIS_NOT_STATED)).toBeInTheDocument();
  });

  it("renders 'not recorded' for a payload stored before this spec", () => {
    render(<DcscSourceDetails data={BASE} />);

    expect(within(rowValue("System rating basis")).getByText(DCSC_PUBLISHER_UNKNOWN)).toBeInTheDocument();
  });

  it("renders 'not recorded' for a malformed stored value", () => {
    render(<DcscSourceDetails data={{ ...BASE, ratingBasis: { rateHours: "8" } as unknown as typeof BASIS }} />);

    expect(within(rowValue("System rating basis")).getByText(DCSC_PUBLISHER_UNKNOWN)).toBeInTheDocument();
  });

  it("shows the basis through QuoteSourceCard from the real serializer", () => {
    const json = serializeDcscSourceData({
      nominalBatteryVoltage: 110,
      requirement,
      choice: "option",
      dataVintage: "2019-2020",
      reviewStatus: "unreviewed",
      ratingBasis: BASIS,
      premises,
    });
    render(<QuoteSourceCard sourceType="dcsc_configurator" sourceDataJson={json} />);

    expect(within(rowValue("System rating basis")).getByText("8 h to 1.80 V per cell at 25 °C")).toBeInTheDocument();
  });
});
