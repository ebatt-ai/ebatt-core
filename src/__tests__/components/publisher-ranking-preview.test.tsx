// @vitest-environment jsdom
/**
 * EBATT-680 Sprint 6: the ranking-preview panel.
 *
 * `fetch` is stubbed per URL. Proves the panel is closed on mount (no table,
 * no fetch), opens to the sample requirement, sends exactly the screen's
 * ranking request, renders the requirement panel and the two cards with no
 * send/quote buttons, states the own-row line, shows a refusal in an alert,
 * drops a superseded response, and clears a held result on the next edit.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import PublisherRankingPreview from "@/components/publisher/PublisherRankingPreview";
import {
  buildRecommendBody,
  defaultFormState,
  type DcConfiguratorFormState,
} from "@/lib/dc-systems/configurator-form";
import type { DcCatalogSystemInput } from "@/lib/calculations/shared/dc-system-types";
import type { DcRecommendedSystemPayload } from "@/lib/dc-systems/types";
import type { PublisherRankingView } from "@/lib/dc-systems/publisher-console-client";

const RANKING_PATH = "/api/v1/publisher/standard-systems/ranking-preview";

function mkSystem(id: number): DcCatalogSystemInput {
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
  };
}

function mkPriced(id: number): DcRecommendedSystemPayload {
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
  };
}

function makeView(overrides: Partial<PublisherRankingView> = {}): PublisherRankingView {
  const cheapest = mkPriced(101);
  const smallest = mkPriced(102);
  return {
    requirement: {
      batteryAgingFactor: 1.25,
      capacityRatingFactor: 1.16,
      batteryTemperatureCorrectionFactor: 1.3,
      totalLoadWatts: 2000,
      totalEnergyDemandWh: 8000,
      designEnergyDemandWh: 9600,
      optimumBatteryCapacityAh: 200,
      continuousLoadCurrentA: 41.7,
      optimumChargerContinuousRatingA: 50,
    },
    recommendation: {
      cheapest,
      smallest,
      candidateCount: 676,
      deliveryEstimated: false,
      options: [cheapest, smallest],
    },
    skippedOriginRows: 0,
    ownRowIds: [101],
    ownPicks: { cheapest: false, smallest: false },
    ...overrides,
  };
}

const okRanking = (result: PublisherRankingView) => ({
  ok: true,
  status: 200,
  json: async () => ({ success: true, result }),
});

const errorJson = (status: number, message: string) => ({
  ok: false,
  status,
  json: async () => ({ success: false, error: { message } }),
});

let mockFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openPanel(): void {
  fireEvent.click(screen.getByRole("button", { name: "Open ranking preview" }));
}

function fillLoad(power = "2000", duration = "240"): void {
  fireEvent.change(document.querySelector("#dc-load-power-1") as HTMLInputElement, {
    target: { value: power },
  });
  fireEvent.change(document.querySelector("#dc-load-duration-1") as HTMLInputElement, {
    target: { value: duration },
  });
}

const filledForm = (): DcConfiguratorFormState => ({
  ...defaultFormState(),
  loads: [{ id: 1, isContinuous: true, powerWatts: 2000, durationMinutes: 240 }],
});

async function preview(): Promise<void> {
  openPanel();
  fillLoad();
  fireEvent.click(screen.getByRole("button", { name: "Preview ranking" }));
  await waitFor(() => expect(mockFetch).toHaveBeenCalled());
}

describe("PublisherRankingPreview (EBATT-680 Sprint 6)", () => {
  it("T6.0 is closed on mount and opens/closes to the sample requirement", () => {
    render(<PublisherRankingPreview />);

    expect(screen.getByRole("heading", { name: "Ranking preview" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open ranking preview" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();

    openPanel();
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview ranking" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close ranking preview" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Preview ranking" })).not.toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("T6.1 enables Preview ranking only once the form validates", () => {
    render(<PublisherRankingPreview />);
    openPanel();

    expect(screen.getByRole("button", { name: "Preview ranking" })).toBeDisabled();
    fillLoad();
    expect(screen.getByRole("button", { name: "Preview ranking" })).toBeEnabled();
  });

  it("T6.2 posts exactly the screen's ranking request", async () => {
    mockFetch.mockResolvedValue(okRanking(makeView()));
    render(<PublisherRankingPreview />);
    await preview();

    expect(mockFetch.mock.calls[0][0]).toBe(RANKING_PATH);
    expect(mockFetch.mock.calls[0][1]).toMatchObject({
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      cache: "no-store",
    });
    expect(JSON.parse(String(mockFetch.mock.calls[0][1].body))).toStrictEqual(
      buildRecommendBody(filledForm()),
    );
  });

  it("T6.3 renders the requirement panel and cards with no send or quote button", async () => {
    mockFetch.mockResolvedValue(okRanking(makeView()));
    render(<PublisherRankingPreview />);
    await preview();

    expect(await screen.findByTestId("dc-capacity-design-aid")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Cheapest" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Smallest" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send to Design Studio" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Request quotes for this DC system" }),
    ).not.toBeInTheDocument();
  });

  it("T6.4 names the picks the organisation holds", async () => {
    mockFetch.mockResolvedValue(
      okRanking(makeView({ ownRowIds: [101], ownPicks: { cheapest: true, smallest: false } })),
    );
    render(<PublisherRankingPreview />);
    await preview();

    const line = await screen.findByTestId("publisher-ranking-own");
    expect(line).toHaveTextContent("yours: the cheapest priced pick");
    expect(line).not.toHaveTextContent("the smallest pick");
  });

  it("T6.4b holds no 'yours' clause when neither pick is the organisation's", async () => {
    mockFetch.mockResolvedValue(okRanking(makeView()));
    render(<PublisherRankingPreview />);
    await preview();

    expect(await screen.findByTestId("publisher-ranking-own")).not.toHaveTextContent("yours");
  });

  it("T6.5b states how many own options are price on request (EBATT-703 A6)", async () => {
    const own = mkPriced(101);
    const withheld = { ...mkPriced(103), priceOnRequest: true } as unknown as DcRecommendedSystemPayload;
    const view = makeView({ ownRowIds: [101, 103] });
    mockFetch.mockResolvedValue(
      okRanking({
        ...view,
        recommendation: { ...view.recommendation, cheapest: null, smallest: null, options: [own, withheld] },
      }),
    );
    render(<PublisherRankingPreview />);
    await preview();

    expect(await screen.findByTestId("publisher-ranking-own")).toHaveTextContent(
      "1 of them are shown as price on request because their data vintage ended more than 24 months ago",
    );
  });

  it("T6.6 shows the route's message in an alert with no cards and no own line", async () => {
    mockFetch.mockResolvedValue(errorJson(400, "Invalid DC system recommendation input"));
    render(<PublisherRankingPreview />);
    await preview();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Invalid DC system recommendation input",
    );
    expect(screen.queryByRole("heading", { name: "Cheapest" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("publisher-ranking-own")).not.toBeInTheDocument();
  });

  it("T6.6b drops a response that an edit superseded", async () => {
    let resolveFetch: (value: unknown) => void = () => {};
    mockFetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    render(<PublisherRankingPreview />);
    openPanel();
    fillLoad();
    fireEvent.click(screen.getByRole("button", { name: "Preview ranking" }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());

    fireEvent.change(document.querySelector("#dc-load-power-1") as HTMLInputElement, {
      target: { value: "2100" },
    });
    await act(async () => {
      resolveFetch(okRanking(makeView()));
    });

    expect(screen.queryByTestId("publisher-ranking-own")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("T6.6c clears a held result when a field changes", async () => {
    mockFetch.mockResolvedValue(okRanking(makeView()));
    render(<PublisherRankingPreview />);
    await preview();
    expect(await screen.findByTestId("publisher-ranking-own")).toBeInTheDocument();

    fireEvent.change(document.querySelector("#dc-load-power-1") as HTMLInputElement, {
      target: { value: "2100" },
    });

    expect(screen.queryByTestId("publisher-ranking-own")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Cheapest" })).not.toBeInTheDocument();
  });
});
