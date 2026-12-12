// @vitest-environment jsdom
/**
 * EBATT-805 Sprint 1 — the buyer's response card renders the Incoterm and the country of origin,
 * with the OD-6 labels for a reply stored before migration 0108.
 *
 * The card is rendered without quoteId/quoteStatus/onAccepted, so QuoteAcceptanceActions never
 * mounts (QuoteResponseCard.tsx) and no hook needs mocking.
 */
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import QuoteResponseCard from "@/components/quotes/QuoteResponseCard";
import type { QuoteResponse } from "@/components/quotes/QuoteResponseList";

afterEach(cleanup);

function makeResponse(overrides: Partial<QuoteResponse> = {}): QuoteResponse {
  return {
    id: "resp-805",
    manufacturerName: "EverExceed",
    offeredModelName: "EX12-200",
    offeredChemistry: "VRLA",
    offeredCapacityAh: 200,
    offeredVoltage: 12,
    unitPriceAmount: 450,
    unitPriceCurrency: "USD",
    totalPriceAmount: 4500,
    quantityOffered: 10,
    leadTimeDays: 30,
    shippingCostAmount: null,
    shippingCostCurrency: null,
    shippingMethod: null,
    incoterm: null,
    originCountry: null,
    warrantyYears: 5,
    warrantyTerms: null,
    paymentTerms: null,
    validUntil: null,
    conditionsText: null,
    meetsSpec: true,
    complianceNotes: null,
    batterySnapshotJson: "{}",
    status: "submitted",
    submittedAt: 1_755_000_000,
    createdAt: 1_754_000_000,
    ...overrides,
  };
}

describe("QuoteResponseCard — incoterm and origin", () => {
  it("should render the stated Incoterm and origin country", () => {
    render(
      <QuoteResponseCard
        response={makeResponse({ incoterm: "CIF", originCountry: "CN" })}
        requestedChemistry="VRLA"
      />,
    );

    expect(screen.getByText("Incoterm")).toBeDefined();
    expect(screen.getByText("CIF")).toBeDefined();
    expect(screen.getByText("Origin")).toBeDefined();
    expect(screen.getByText("CN")).toBeDefined();
  });

  it("should render the OD-6 labels for a reply that stated neither", () => {
    render(<QuoteResponseCard response={makeResponse()} requestedChemistry="VRLA" />);

    expect(screen.getByText("FOB (assumed)")).toBeDefined();
    expect(screen.getByText("unknown")).toBeDefined();
  });

  it("should show both labels even when shippingMethod is null (they are outside the conditional)", () => {
    render(
      <QuoteResponseCard
        response={makeResponse({ shippingMethod: null, incoterm: null, originCountry: null })}
        requestedChemistry="VRLA"
      />,
    );

    expect(screen.queryByText("Shipping")).toBeNull();
    expect(screen.getByText("FOB (assumed)")).toBeDefined();
    expect(screen.getByText("unknown")).toBeDefined();
  });
});
