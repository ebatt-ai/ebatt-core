// @vitest-environment jsdom
/**
 * EBATT-305 Sprint 6 — the deferred Sprint-3 component contract
 * (spec §5-Sprint-3 cases 1–5; "Sprint 6 cannot merge without them").
 *
 *  1. Phase-gate flags: both cards render the INDICATIVE pill (middot,
 *     U+00B7) and the review-status notice.
 *  2. 0×0×0 battery enclosure renders "No battery cabinet", never
 *     "0 × 0 × 0"; the charger enclosure row still renders dims.
 *  3. cheapest.system.id === smallest.system.id → one merged card.
 *  4. candidateCount 0 → verbatim empty state, zero cards.
 *  5. Env-form vocabularies: temperature offers exactly 9 options;
 *     delivery defaults to the no-estimate option (value "", 13 options).
 *
 * Fixture factories are local to this file (plan D1 — the spec pins exactly
 * 3 NEW files for Sprint 6; duplication with the Playwright fixture is
 * accepted and disclosed).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { DcCatalogSystemInput } from "@/lib/calculations/shared/dc-system-types";
import type {
  DcPriceOnRequestOptionPayload,
  DcRecommendOptionPayload,
  DcRecommendedSystemPayload,
} from "@/lib/dc-systems/types";
import type { DcRecommendApiResult } from "@/lib/dc-systems/configurator-form";
import { defaultFormState } from "@/lib/dc-systems/configurator-form";
import {
  CHEAPEST_NEEDS_PRICE_NOTE,
  DcRecommendationCards,
} from "@/components/tools/DcRecommendationCards";
import { PRICE_ON_REQUEST_NOTE } from "@/components/tools/DcRecommendationOptions";
import { DcEnvironmentForm } from "@/components/tools/DcEnvironmentForm";

afterEach(cleanup);

/** Complete 22-field catalog row — strict TS requires every field. */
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

function mkPayload(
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
    estimatedLandedCost: 26280,
    landedCostCurrency: "USD",
    reviewStatus: "unreviewed",
    dataVintage: "2019-2020",
    priceIndicative: true,
    ...overrides,
  };
}

function mkResult(
  overrides: Partial<DcRecommendApiResult["recommendation"]> = {},
): DcRecommendApiResult {
  return {
    requirement: {
      batteryAgingFactor: 1.25,
      capacityRatingFactor: 1.1,
      batteryTemperatureCorrectionFactor: 1.37,
      totalLoadWatts: 13000,
      totalEnergyDemandWh: 25133.3,
      designEnergyDemandWh: 30160,
      optimumBatteryCapacityAh: 701.4,
      continuousLoadCurrentA: 46.3,
      optimumChargerContinuousRatingA: 116.4,
    },
    recommendation: {
      cheapest: mkPayload(12956),
      smallest: mkPayload(12622, { deliveryCostFactor: 1.3, estimatedLandedCost: 34550 }),
      candidateCount: 676,
      deliveryEstimated: true,
      ...overrides,
    },
    skippedOriginRows: 0,
  };
}

/** EBATT-709: a price-on-request pick — no price key at either level (OD-15/OD-37). */
function mkHidden(
  id: number,
  overrides: Partial<DcPriceOnRequestOptionPayload> = {},
): DcPriceOnRequestOptionPayload {
  const { totalPrice: _totalPrice, currencyType: _currencyType, ...system } = mkSystem(id);
  return {
    system, surplusChargingCapacity: 0.0759, surplusBatteryCapacity: 0.06479, typicalHeatLoadW: 2673,
    footprintSqMm: 1640000, genericSystemId: `GS-${id}`, reviewStatus: "unreviewed",
    dataVintage: "2019-2020", publisherOrgId: "org_ebatt", publisherName: "eBatt",
    priceOnRequest: true, ...overrides,
  };
}

/** EBATT-709 A1: `DcRecommendApiResult.recommendation.smallest` is widened in sprint 5, so an
 *  unpriced fixture is cast at THIS boundary only. Production code never casts (A1). */
function mkUnpricedResult(
  smallest: DcPriceOnRequestOptionPayload,
  options: DcRecommendOptionPayload[],
): DcRecommendApiResult {
  const base = mkResult({ cheapest: null, candidateCount: 3, deliveryEstimated: true });
  return {
    ...base,
    recommendation: { ...base.recommendation, smallest, options } as unknown as DcRecommendApiResult["recommendation"],
  };
}

describe("DcRecommendationCards + DcEnvironmentForm (EBATT-305 Sprint 6 — deferred Sprint-3 contract)", () => {
  it("renders the INDICATIVE pill and review-status notice on both cards (phase-gate flags)", () => {
    render(<DcRecommendationCards result={mkResult()} />);
    // Middot U+00B7 — the Pill label (DcRecommendationCards.tsx L69), NOT the
    // hyphen/en-dash strings pinned elsewhere (plan D2).
    expect(screen.getAllByText("INDICATIVE · 2019-2020")).toHaveLength(2);
    const articles = Array.from(document.querySelectorAll("article"));
    expect(articles).toHaveLength(2);
    for (const article of articles) {
      expect(article.textContent).toContain("indicative only, not a quote");
      expect(article.textContent).toContain("Review status: unreviewed");
    }
  });

  it('renders "No battery cabinet" for a 0×0×0 battery enclosure, never "0 × 0 × 0"', () => {
    const zeroBattery = mkPayload(12956, {
      system: mkSystem(12956, {
        batteryEnclosureHeightMm: 0,
        batteryEnclosureWidthMm: 0,
        batteryEnclosureDepthMm: 0,
      }),
    });
    render(
      <DcRecommendationCards
        result={mkResult({ cheapest: zeroBattery, smallest: null })}
      />,
    );
    expect(screen.getByText("No battery cabinet")).toBeInTheDocument();
    expect(screen.queryByText(/0 × 0 × 0/)).not.toBeInTheDocument();
    // The charger enclosure row still renders real dims.
    expect(screen.getByText("2000 × 800 × 600 mm")).toBeInTheDocument();
  });

  it("merges into a single card when cheapest and smallest share a system id", () => {
    render(
      <DcRecommendationCards
        result={mkResult({ cheapest: mkPayload(12956), smallest: mkPayload(12956) })}
      />,
    );
    expect(document.querySelectorAll("article")).toHaveLength(1);
    expect(
      screen.getByRole("heading", { level: 3, name: "Cheapest & smallest" }),
    ).toBeInTheDocument();
  });

  it("renders the verbatim empty state and zero cards when candidateCount is 0", () => {
    render(
      <DcRecommendationCards
        result={mkResult({ cheapest: null, smallest: null, candidateCount: 0 })}
      />,
    );
    expect(
      screen.getByText(
        "No catalog system meets this requirement — reduce margins or growth, or change voltage",
      ),
    ).toBeInTheDocument();
    expect(document.querySelectorAll("article")).toHaveLength(0);
  });

  it("offers exactly 9 temperature options and defaults delivery to the no-estimate option", () => {
    render(
      <DcEnvironmentForm
        state={defaultFormState()}
        onChange={vi.fn()}
        envErrors={{}}
      />,
    );
    const temperature = document.getElementById("dc-env-temperature");
    if (!(temperature instanceof HTMLSelectElement)) {
      throw new Error("temperature select not found");
    }
    expect(temperature.options).toHaveLength(9);
    const delivery = document.getElementById("dc-env-delivery");
    if (!(delivery instanceof HTMLSelectElement)) {
      throw new Error("delivery select not found");
    }
    expect(delivery.value).toBe("");
    expect(delivery.options).toHaveLength(13);
    expect(delivery.options[0]?.value).toBe("");
    expect(delivery.options[0]?.textContent).toBe(
      "No delivery estimate — list-price comparison",
    );
  });
});

/** EBATT-306 Sprint 1 — spec §5-Sprint-1 case 5 (plan D1: lands here because
 *  it needs jsdom and this file already carries the fixture factories). */
describe("DcRecommendationCards — send action (EBATT-306)", () => {
  it("renders no send button when onSend is absent (P03 parity)", () => {
    render(<DcRecommendationCards result={mkResult()} />);
    expect(
      screen.queryByRole("button", { name: "Send to Design Studio" }),
    ).not.toBeInTheDocument();
  });

  it('fires onSend exactly once with the merged rec and "cheapest" from the merged card', () => {
    const onSend = vi.fn();
    render(
      <DcRecommendationCards
        result={mkResult({ cheapest: mkPayload(12956), smallest: mkPayload(12956) })}
        onSend={onSend}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Send to Design Studio" }));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith(mkPayload(12956), "cheapest");
  });

  it("fires each distinct card's own rec with its own choice", () => {
    const onSend = vi.fn();
    render(<DcRecommendationCards result={mkResult()} onSend={onSend} />);
    const buttons = screen.getAllByRole("button", { name: "Send to Design Studio" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0]!);
    fireEvent.click(buttons[1]!);
    expect(onSend).toHaveBeenNthCalledWith(1, mkPayload(12956), "cheapest");
    expect(onSend).toHaveBeenNthCalledWith(
      2,
      mkPayload(12622, { deliveryCostFactor: 1.3, estimatedLandedCost: 34550 }),
      "smallest",
    );
  });
});

/* ─── EBATT-496 — the input-supply row is a phase count, not a voltage ─── */

describe("EBATT-496 — DcRecommendationCards input supply", () => {
  /** Render one card and return its article text. */
  function renderOne(chargerInputSupply: number): string {
    render(
      <DcRecommendationCards
        result={mkResult({
          cheapest: mkPayload(12956, {
            system: mkSystem(12956, { chargerInputSupply }),
          }),
          smallest: null,
        })}
      />,
    );
    return document.querySelector("article")!.textContent ?? "";
  }

  it('renders "Three-phase" for chargerInputSupply 3', () => {
    expect(renderOne(3)).toContain("Three-phase");
  });

  it('renders "Single-phase" for chargerInputSupply 2', () => {
    expect(renderOne(2)).toContain("Single-phase");
  });

  // The column's semantics are under review (spec §9 deferred finding 1) and
  // three fixtures disagree — this file's own mkSystem default is 415. The
  // fallback must not assert a phase the data cannot support, and must not throw.
  it("falls back to N-wire for a value outside {2, 3} rather than throwing", () => {
    expect(renderOne(415)).toContain("415-wire");
  });

  it("never renders a phase count as a voltage on any card", () => {
    render(<DcRecommendationCards result={mkResult()} />);
    expect(document.body.textContent ?? "").not.toMatch(/\d+ V supply/);
  });
});

/* ─── EBATT-709 — the configurator cards take an unpriced pick ─── */

describe("EBATT-709 — unpriced Smallest card", () => {
  it("renders an unpriced Smallest card and both actions carry it as \"smallest\"", () => {
    const send = vi.fn();
    const quote = vi.fn();
    render(
      <DcRecommendationCards
        result={mkUnpricedResult(mkHidden(2), [mkHidden(3), mkHidden(4)])}
        onSend={send}
        onRequestQuotes={quote}
      />,
    );
    // The options list below the card prints the same price-on-request strings.
    const articles = Array.from(document.querySelectorAll("article"));
    expect(articles).toHaveLength(1);
    const card = articles[0]!.textContent ?? "";
    expect(screen.getByRole("heading", { level: 3, name: "Smallest" })).toBeInTheDocument();
    expect(card).toContain("Price on request · 2019-2020");
    expect(card).toContain(PRICE_ON_REQUEST_NOTE);
    expect(card).toContain("Review status: unreviewed");
    expect(card).not.toContain("INDICATIVE");
    expect(card).not.toContain("Currency conversion");
    expect(card).not.toContain("delivery factor");
    expect(card).not.toContain("40,425");
    expect(document.body.textContent).toContain(CHEAPEST_NEEDS_PRICE_NOTE);
    expect(screen.getAllByRole("button", { name: "Send to Design Studio" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Request quotes for this DC system" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Request quotes for this DC system" }));
    expect(quote).toHaveBeenCalledTimes(1);
    expect(quote).toHaveBeenCalledWith(mkHidden(2), "smallest");
    fireEvent.click(screen.getByRole("button", { name: "Send to Design Studio" }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(mkHidden(2), "smallest");
  });

  it("A5: says \"Smallest priced\" only when the pick is priced and an unpriced option is listed", () => {
    render(<DcRecommendationCards result={mkResult({ options: [mkPayload(12956), mkHidden(1)] })} />);
    expect(screen.getByRole("heading", { level: 3, name: "Smallest priced" })).toBeInTheDocument();
    cleanup();
    render(<DcRecommendationCards result={mkResult({ options: [mkPayload(12956)] })} />);
    expect(screen.getByRole("heading", { level: 3, name: "Smallest" })).toBeInTheDocument();
  });
});
