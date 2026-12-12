// @vitest-environment jsdom
/**
 * EBATT-766 Sprint 2 — the source card shows a sizing RFQ's premises when they are stored and
 * "Sizing premises not recorded" when they are not (spec §5 Sprint 2, cases 4-7).
 *
 * The DCSC premise-complete payload is built with the REAL serializer, so a drift between the
 * serializer's key names and DcscSourceDetails fails here. Payloads stored before EBATT-766 are
 * literals: they are the stored shapes this spec must keep rendering.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import QuoteSourceCard from "@/components/quotes/QuoteSourceCard";
import { dcscSizingPremises, serializeDcscSourceData } from "@/lib/quotes/dcsc-source-data";
import { PREMISES_NOT_RECORDED } from "@/lib/quotes/sizing-premises";
import type { DcSystemNumericOutputs } from "@/lib/calculations/shared/dc-system-types";

afterEach(() => cleanup());

const NOT_RECORDED_ID = "rfq-premises-not-recorded";
const MANUAL_TEXT = "Manually entered quote request.";

/** The value cell of the DetailRow whose label is exactly `label`. */
function rowValue(label: string): HTMLElement {
  const row = screen.getByText(label, { exact: true }).closest("div");
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

/** An IEEE 485 payload as the calculator serializer writes it since EBATT-766 Sprint 1. */
const IEEE485_WITH_PREMISES = JSON.stringify({
  calculationType: "ieee485",
  systemVoltage: 125,
  chemistry: "vrla",
  durationMinutes: 240,
  endVoltagePerCell: 1.85,
  temperatureC: 25,
  loadProfile: [
    { id: 1, type: "dc", power: 5, startTime: 0, endTime: 240, duration: 240 },
  ],
});

/** A BUG-FIX-48-era IEEE 485 payload: no endVoltagePerCell, no loadProfile. */
const IEEE485_BUG_FIX_48 = JSON.stringify({
  calculationType: "ieee485",
  systemVoltage: 125,
  chemistry: "vrla",
  durationMinutes: 240,
  temperatureC: 25,
});

/** An EBATT-729-era DCSC payload: the sizing figures and the pick, no premises. */
const DCSC_EBATT_729 = JSON.stringify({
  calculationType: "dcsc_configurator",
  nominalBatteryVoltage: 110,
  optimumBatteryCapacityAh: 200.4,
  optimumChargerContinuousRatingA: 60.7,
  continuousLoadCurrentA: 21.8,
  totalLoadWatts: 2400,
  choice: "cheapest",
  dataVintage: "2019-2020",
  reviewStatus: "unreviewed",
  ratingBasis: null,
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

const DCSC_WITH_PREMISES = serializeDcscSourceData({
  nominalBatteryVoltage: 110,
  requirement,
  choice: "cheapest",
  dataVintage: "2019-2020",
  reviewStatus: "unreviewed",
  premises: dcscSizingPremises({
    nominalBatteryVoltage: 110,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    batteryTemperatureDegreesC: 25,
    depthOfDischargePercent: 85,
    rechargeRatePercent: 10,
    loads: [{ isContinuous: true, powerWatts: 2400, durationMinutes: 240 }],
  }),
});

describe("QuoteSourceCard sizing premises (EBATT-766 Sprint 2)", () => {
  it("case 4: should render an ieee485 RFQ's premises and no not-recorded line", () => {
    render(<QuoteSourceCard sourceType="ieee485_calculator" sourceDataJson={IEEE485_WITH_PREMISES} />);

    expect(within(rowValue("Backup Duration")).getByText("240 min")).toBeInTheDocument();
    expect(within(rowValue("End Voltage / Cell")).getByText("1.85 V/cell")).toBeInTheDocument();
    expect(within(rowValue("Design Temperature")).getByText("25°C")).toBeInTheDocument();
    expect(within(rowValue("Load Profile")).getByText("1 step(s)")).toBeInTheDocument();
    expect(screen.queryByTestId(NOT_RECORDED_ID)).toBeNull();
  });

  it("case 5: should say premises are not recorded for a BUG-FIX-48-era ieee485 payload and keep its rows", () => {
    render(<QuoteSourceCard sourceType="ieee485_calculator" sourceDataJson={IEEE485_BUG_FIX_48} />);

    expect(screen.getByTestId(NOT_RECORDED_ID)).toHaveTextContent(PREMISES_NOT_RECORDED);
    expect(screen.getByTestId(NOT_RECORDED_ID)).toHaveTextContent("Sizing premises not recorded");
    expect(within(rowValue("System Voltage")).getByText("125V")).toBeInTheDocument();
    expect(within(rowValue("Chemistry")).getByText("vrla")).toBeInTheDocument();
  });

  it("case 6: should say premises are not recorded, not 'manually entered', for a sizing RFQ with no source data", () => {
    render(<QuoteSourceCard sourceType="ieee485_calculator" sourceDataJson={null} />);

    expect(screen.getByTestId(NOT_RECORDED_ID)).toHaveTextContent(PREMISES_NOT_RECORDED);
    expect(screen.queryByText(MANUAL_TEXT)).toBeNull();
  });

  it("case 6: should keep 'Manually entered quote request.' for a manual RFQ with no source data", () => {
    render(<QuoteSourceCard sourceType="manual" sourceDataJson={null} />);

    expect(screen.getByText(MANUAL_TEXT)).toBeInTheDocument();
    expect(screen.queryByTestId(NOT_RECORDED_ID)).toBeNull();
  });

  it("case 7: should say premises are not recorded for an EBATT-729-era DCSC payload and keep its rows", () => {
    render(<QuoteSourceCard sourceType="dcsc_configurator" sourceDataJson={DCSC_EBATT_729} />);

    expect(screen.getByTestId(NOT_RECORDED_ID)).toHaveTextContent(PREMISES_NOT_RECORDED);
    expect(within(rowValue("Total Load")).getByText("2400 W")).toBeInTheDocument();
    expect(within(rowValue("Battery Capacity")).getByText("200.4 Ah")).toBeInTheDocument();
    expect(screen.queryByText("Depth of Discharge")).toBeNull();
  });

  it("case 7: should render the four DCSC premise rows and no not-recorded line when stored", () => {
    render(<QuoteSourceCard sourceType="dcsc_configurator" sourceDataJson={DCSC_WITH_PREMISES} />);

    expect(within(rowValue("Load Profile")).getByText("1 load(s)")).toBeInTheDocument();
    expect(within(rowValue("Backup Duration")).getByText("240 min")).toBeInTheDocument();
    expect(within(rowValue("Battery Temperature")).getByText("25°C")).toBeInTheDocument();
    expect(within(rowValue("Depth of Discharge")).getByText("85%")).toBeInTheDocument();
    expect(screen.queryByTestId(NOT_RECORDED_ID)).toBeNull();
  });
});
