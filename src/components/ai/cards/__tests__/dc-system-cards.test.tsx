// @vitest-environment jsdom
/**
 * EBATT-307 Sprint 2 — DcSystemConfigurationCard + getToolCard routing.
 *
 * Acceptance (spec §5 Sprint 2):
 *  1. Distinct cheapest + smallest (both unreviewed) → two embedded cards,
 *     INDICATIVE · 2019-2020 pill, UNVERIFIED DATA badge, two send buttons.
 *  2. candidateCount 0, both null → NO MATCHING SYSTEM badge + no-match copy.
 *  3. EBATT-684: Send click calls escalateToStudio (form: null, result: data,
 *     the active project id) and on ok navigates to /design-studio?projectId=;
 *     signed_out renders ESCALATE_SIGNED_OUT_COPY in role="alert", no navigation.
 *  4. getToolCard("configureDcSystem", output) routes to the DC card (not
 *     GenericCard) and TOOL_DISPLAY_NAMES.configureDcSystem is defined.
 *  5. { error } output routes to ErrorCard (error branch precedes the switch).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const h = vi.hoisted(() => ({
  project: null as null | { id: string },
  escalate: vi.fn(),
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({ project: h.project }),
}));

vi.mock("@/lib/dc-systems/escalate-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dc-systems/escalate-client")>()),
  escalateToStudio: h.escalate,
}));

import { ESCALATE_SIGNED_OUT_COPY } from "@/lib/dc-systems/escalate-client";
import { DcSystemConfigurationCard } from "../dc-system-cards";
import type { DcSystemConfigurationOutput } from "../dc-system-cards";
import { getToolCard, TOOL_DISPLAY_NAMES } from "../../ToolResultCard";
import type { DcRecommendedSystemPayload } from "@/lib/dc-systems/types";
import type { DcPriceOnRequestOptionPayload } from "@/lib/dc-systems/types";
import type { DcSystemNumericOutputs } from "@/lib/calculations/shared/dc-system-types";

// Original descriptor captured before any test replaces window.location
// (plan D5 — the 5-file house Object.defineProperty precedent).
const originalLocation = Object.getOwnPropertyDescriptor(window, "location");

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  h.project = null;
  h.escalate.mockReset();
  if (originalLocation) Object.defineProperty(window, "location", originalLocation);
});

/** Type-complete DcRecommendedSystemPayload builder (plan D7 — distinct ids
 *  so two cards render; the merged-card branch is covered upstream). */
function makeRec(overrides: {
  id: number;
  estimatedLandedCost?: number;
  footprintSqMm?: number;
  reviewStatus?: DcRecommendedSystemPayload["reviewStatus"];
}): DcRecommendedSystemPayload {
  return {
    system: {
      id: overrides.id,
      batteryVoltage: 108,
      chargerAmps: 50,
      batteryCapacityAmpHours: 200,
      chargerEnclosureHeightMm: 1800,
      chargerEnclosureWidthMm: 600,
      chargerEnclosureDepthMm: 600,
      chargerEnclosureDescription: "Freestanding cubicle",
      batteryEnclosureHeightMm: 1200,
      batteryEnclosureWidthMm: 800,
      batteryEnclosureDepthMm: 600,
      batteryEnclosureDescription: "Battery cabinet",
      chargerInputSupply: 415,
      chargerInputMcbPolesCount: 3,
      chargerInputMcbPolesRating: 32,
      vendorDescription: `Vendor DC system ${overrides.id}`,
      countryOfOrigin: "Australia",
      originLatitudeDeg: -33.8,
      originLongitudeDeg: 151.2,
      totalPrice: 30000,
      currencyType: "USD",
    },
    surplusChargingCapacity: 0.2,
    surplusBatteryCapacity: 0.15,
    typicalHeatLoadW: 850,
    footprintSqMm: overrides.footprintSqMm ?? 1_080_000,
    genericSystemId: `DC-108V-${overrides.id}`,
    landedCostCurrencyConversion: 1,
    deliveryCostFactor: 1,
    estimatedLandedCost: overrides.estimatedLandedCost ?? 40425,
    landedCostCurrency: "USD",
    reviewStatus: overrides.reviewStatus ?? "unreviewed",
    dataVintage: "2019-2020",
    priceIndicative: true,
  };
}

/** A price-on-request option (OD-15): the same system without any price key. */
function makeHidden(
  id: number,
  reviewStatus: DcRecommendedSystemPayload["reviewStatus"] = "unreviewed",
): DcPriceOnRequestOptionPayload {
  const { totalPrice: _totalPrice, currencyType: _currencyType, ...system } = makeRec({ id }).system;
  return {
    system,
    surplusChargingCapacity: 0.2,
    surplusBatteryCapacity: 0.15,
    typicalHeatLoadW: 850,
    footprintSqMm: 1_080_000,
    genericSystemId: `DC-108V-${id}`,
    reviewStatus,
    dataVintage: "2019-2020",
    publisherOrgId: "org_ebatt",
    publisherName: "eBatt.ai",
    priceOnRequest: true,
  };
}

const requirement: DcSystemNumericOutputs = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.05,
  totalLoadWatts: 5000,
  totalEnergyDemandWh: 25000,
  designEnergyDemandWh: 30250,
  optimumBatteryCapacityAh: 280.1,
  continuousLoadCurrentA: 46.3,
  optimumChargerContinuousRatingA: 55.6,
};

const happyFixture: DcSystemConfigurationOutput = {
  requirement,
  recommendation: {
    cheapest: makeRec({ id: 12956 }),
    smallest: makeRec({ id: 12960, estimatedLandedCost: 45000, footprintSqMm: 900_000 }),
    candidateCount: 4,
    deliveryEstimated: false,
  },
  skippedOriginRows: 0,
};

const noMatchFixture: DcSystemConfigurationOutput = {
  requirement,
  recommendation: {
    cheapest: null,
    smallest: null,
    candidateCount: 0,
    deliveryEstimated: false,
  },
  skippedOriginRows: 0,
};

describe("DcSystemConfigurationCard (EBATT-307 Sprint 2)", () => {
  it("renders two recommendation cards with the INDICATIVE pill, UNVERIFIED badge, and send buttons", () => {
    render(<DcSystemConfigurationCard data={happyFixture} />);

    expect(screen.getByText("UNVERIFIED DATA")).toBeInTheDocument();
    expect(screen.queryByText("CATALOG VERIFIED")).not.toBeInTheDocument();
    expect(screen.getByText("Cheapest")).toBeInTheDocument();
    expect(screen.getByText("Smallest")).toBeInTheDocument();
    expect(screen.getAllByText("INDICATIVE · 2019-2020")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Send to Design Studio" })).toHaveLength(2);
  });

  it("renders the NO MATCHING SYSTEM badge and no-match copy when there are no candidates", () => {
    render(<DcSystemConfigurationCard data={noMatchFixture} />);

    expect(screen.getByText("NO MATCHING SYSTEM")).toBeInTheDocument();
    expect(screen.getByText(/No catalog system meets this requirement/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send to Design Studio" })).not.toBeInTheDocument();
  });

  it("shows PRICE ON REQUEST (not NO MATCHING SYSTEM) when systems fit but every price is withheld", () => {
    const hiddenFixture: DcSystemConfigurationOutput = {
      requirement,
      recommendation: {
        cheapest: null,
        smallest: null,
        candidateCount: 3,
        deliveryEstimated: false,
        options: [makeHidden(12001), makeHidden(12002)],
      },
      skippedOriginRows: 0,
    };

    render(<DcSystemConfigurationCard data={hiddenFixture} />);

    expect(screen.getByText("PRICE ON REQUEST")).toBeInTheDocument();
    expect(screen.queryByText("NO MATCHING SYSTEM")).not.toBeInTheDocument();
    expect(screen.queryByText("UNVERIFIED DATA")).not.toBeInTheDocument();
    // The options list is what the buyer sees, i.e. the card did not fall into
    // DcRecommendationCards' empty branch.
    expect(screen.getAllByTestId("dc-recommendation-option")).toHaveLength(2);
  });

  it("reads the review status over picks and options (an unreviewed option warns)", () => {
    const verifiedFixture: DcSystemConfigurationOutput = {
      requirement,
      recommendation: {
        cheapest: makeRec({ id: 12956, reviewStatus: "verified" }),
        smallest: makeRec({
          id: 12960, reviewStatus: "verified", estimatedLandedCost: 45000, footprintSqMm: 900_000,
        }),
        candidateCount: 4,
        deliveryEstimated: false,
        options: [makeHidden(12003, "unreviewed")],
      },
      skippedOriginRows: 0,
    };

    render(<DcSystemConfigurationCard data={verifiedFixture} />);

    expect(screen.getByText("UNVERIFIED DATA")).toBeInTheDocument();
    expect(screen.queryByText("PRICE ON REQUEST")).not.toBeInTheDocument();
    expect(screen.queryByText("CATALOG VERIFIED")).not.toBeInTheDocument();
  });

  it("send click escalates the cheapest pick with form null and navigates with ?projectId=", async () => {
    const assignSpy = vi.fn();
    Object.defineProperty(window, "location", {
      writable: true,
      configurable: true,
      value: { ...window.location, assign: assignSpy },
    });
    h.project = { id: "proj-7" };
    h.escalate.mockResolvedValue({ ok: true, projectId: "proj-7" });

    render(<DcSystemConfigurationCard data={happyFixture} />);
    // Cards render [cheapest, smallest] — first send button is the cheapest card's.
    fireEvent.click(screen.getAllByRole("button", { name: "Send to Design Studio" })[0]);

    await waitFor(() => expect(assignSpy).toHaveBeenCalledWith("/design-studio?projectId=proj-7"));
    expect(h.escalate).toHaveBeenCalledTimes(1);
    const args = h.escalate.mock.calls[0][0] as Record<string, unknown>;
    expect(args.projectId).toBe("proj-7");
    expect(args.form).toBeNull();
    expect(args.result).toBe(happyFixture);
    expect(args.choice).toBe("cheapest");
    expect((args.rec as DcRecommendedSystemPayload).system.id).toBe(12956);
    expect(sessionStorage.getItem("ebatt:dc-system-send")).toBeNull();
  });

  it("a signed_out outcome shows the sign-in copy in an alert and does not navigate", async () => {
    const assignSpy = vi.fn();
    Object.defineProperty(window, "location", {
      writable: true,
      configurable: true,
      value: { ...window.location, assign: assignSpy },
    });
    h.escalate.mockResolvedValue({ ok: false, reason: "signed_out" });

    render(<DcSystemConfigurationCard data={happyFixture} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Send to Design Studio" })[1]);

    expect(await screen.findByRole("alert")).toHaveTextContent(ESCALATE_SIGNED_OUT_COPY);
    expect((h.escalate.mock.calls[0][0] as { projectId: unknown; choice: unknown }).projectId).toBeNull();
    expect((h.escalate.mock.calls[0][0] as { choice: unknown }).choice).toBe("smallest");
    expect(assignSpy).not.toHaveBeenCalled();
  });

  it("getToolCard routes configureDcSystem output to the DC card, not GenericCard", () => {
    expect(TOOL_DISPLAY_NAMES.configureDcSystem).toBe("Configuring DC power system");

    const card = getToolCard("configureDcSystem", happyFixture);
    expect(card.type).toBe(DcSystemConfigurationCard);

    render(card);
    expect(screen.getByText("UNVERIFIED DATA")).toBeInTheDocument();
    expect(screen.queryByText(/"candidateCount"/)).not.toBeInTheDocument();
  });

  it("getToolCard routes an error result to the error card (error branch precedes the switch)", () => {
    const card = getToolCard("configureDcSystem", { error: "boom" });
    expect(card.type).not.toBe(DcSystemConfigurationCard);

    render(card);
    expect(screen.getByTestId("error-card-shell")).toBeInTheDocument();
    expect(screen.getByText("boom")).toBeInTheDocument();
    expect(screen.queryByText("NO MATCHING SYSTEM")).not.toBeInTheDocument();
    expect(screen.queryByText("UNVERIFIED DATA")).not.toBeInTheDocument();
  });

  it("EBATT-709: cheapest null with an unpriced Smallest reads PRICE ON REQUEST and renders the card", () => {
    const fixture = {
      requirement,
      recommendation: { cheapest: null, smallest: makeHidden(12960, "verified"), candidateCount: 3, deliveryEstimated: false },
      skippedOriginRows: 0,
    } as unknown as DcSystemConfigurationOutput;
    render(<DcSystemConfigurationCard data={fixture} />);
    expect(screen.getByText("PRICE ON REQUEST")).toBeInTheDocument();
    expect(screen.queryByText("NO MATCHING SYSTEM")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Smallest" })).toBeInTheDocument();
    expect(screen.getByText("Price on request · 2019-2020")).toBeInTheDocument();
    // status warn: the badge class is chosen by the same expression that sets the badge text
    expect(screen.getByText("PRICE ON REQUEST").className).toContain("--warn");
  });
});
