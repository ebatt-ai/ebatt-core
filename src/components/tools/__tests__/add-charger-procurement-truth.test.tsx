// @vitest-environment jsdom
/**
 * EBATT-486 Sprint 2 (#721) — the Add Charger drawer names the procurement figure.
 *
 * Covers SPEC §5 Sprint 2 acceptance cases 1–4 (case 5 is the sibling suite
 * add-charger.test.tsx staying green, asserted by running both files together):
 *   1. The drawer renders prefill.requiredCapacityAh AND PROCUREMENT_FIGURE_NOTE,
 *      both by symbol import — never a retyped literal.
 *   2. §0.4 re-point: the drawer does NOT render the retired phrase "the
 *      recommended battery Ah is the DCSC energy-method value". The assertion is
 *      aimed at the literal actually being removed, which is what makes it
 *      non-vacuous — it fails against the pre-edit component.
 *   3. After a mocked /recommend 2xx, the design-aid disclosure renders with
 *      DESIGN_AID_NOTE's text, asserted by symbol import.
 *   4. Before a recommendation exists, that disclosure is absent — it belongs to
 *      the recommendation, not to the empty drawer.
 *
 * Mount point (deviation from the spec's literal wording, recorded in the plan
 * §3): AddChargerPanel is mounted DIRECTLY rather than through
 * CosmicIEEE485SizingCalculator. The stub set below is copied from
 * add-charger.test.tsx:40-88 unchanged; only the mount point differs, because
 * these cases vary prefill.requiredCapacityAh directly and the parent-mount
 * integration path is already covered by that suite's five cases.
 *
 * Mocking rationale: the REAL AddChargerPanel + useDcConfiguratorState +
 * DcConfiguratorStack run; only leaf boundaries are stubbed — useAuthCheck
 * (authenticated, so the recommend gate opens), useSaveToProject (the
 * doc-register write), @react-pdf/renderer + DcSystemConfigReportPDF (react-pdf
 * does not render in jsdom), and a URL-aware global.fetch.
 *
 * Assertions on the procurement line use data-testid + toHaveTextContent, not
 * getByText: the sentence is interleaved with a <span>, so React splits it
 * across text nodes and a whole-sentence getByText would not match.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

// react-pdf does not render in jsdom — stub the lazy pipeline useDcSystemSave
// dynamically imports.
vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({
    toBlob: () =>
      Promise.resolve(new Blob(["%PDF-1.7 fake"], { type: "application/pdf" })),
  }),
}));
vi.mock("@/components/tools/DcSystemConfigReportPDF", () => ({
  default: () => null,
}));

// Drawer auth gate: authenticated so useDcConfiguratorState's recommend runs.
vi.mock("@/hooks/useAuthCheck", () => ({
  useAuthCheck: () => ({
    state: "authenticated",
    user: { id: "u1", email: "e@x", role: "user" },
    isAuthenticated: true,
  }),
}));

const saveToProjectMock = vi.hoisted(
  () =>
    ({
      save: (() => {}) as unknown,
      isSaving: false,
      error: null,
    }) as { save: ReturnType<typeof vi.fn>; isSaving: boolean; error: null },
);
vi.mock("@/hooks/useSaveToProject", () => ({
  useSaveToProject: () => saveToProjectMock,
}));

import { AddChargerPanel } from "@/components/tools/AddChargerPanel";
import type { DcChargerPrefill } from "@/lib/dc-systems/ieee485-charger-prefill";
import {
  DESIGN_AID_NOTE,
  PROCUREMENT_FIGURE_NOTE,
  PROCUREMENT_FLOOR_WARNING,
} from "@/lib/calculations/shared/reference-only-parameters";

/**
 * The phrase this sprint retires. Held as a local literal ON PURPOSE: it is the
 * one string in this suite that must NOT be imported by symbol, because the
 * symbol is being deleted. Case 2 is the §0.4 re-point assertion.
 */
const RETIRED_PHRASE =
  "the recommended battery Ah is the DCSC energy-method value";

// A DcSystemNumericOutputs requirement (shape from add-charger.test.tsx:287-297).
const requirementStub = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 2000,
  totalEnergyDemandWh: 2000,
  designEnergyDemandWh: 2400,
  optimumBatteryCapacityAh: 100,
  continuousLoadCurrentA: 41.67,
  optimumChargerContinuousRatingA: 42.4,
};

// candidateCount 0 → DcRecommendationCards renders its safe empty state, so no
// catalog payload need be forged (add-charger.test.tsx:299-311).
const recommendResultStub = {
  requirement: requirementStub,
  recommendation: {
    cheapest: null,
    smallest: null,
    candidateCount: 0,
    deliveryEstimated: false,
  },
  skippedOriginRows: 0,
};

/**
 * Case 10's fixture — the populated-cards state cases 1–9 cannot reach, because
 * `getRecommendations()` hard-waits on the empty state. Shape copied from
 * `src/__tests__/reports/dc-system-report-fixture.ts:34-77`.
 *
 * `batteryCapacityAmpHours` is 150, deliberately ABOVE the 120 Ah IEEE 485 floor
 * case 10 renders against, while `requirementStub.optimumBatteryCapacityAh` stays
 * at 100 — i.e. below it. That is not an arbitrary trio: `engine.ts:154` admits
 * candidates on `batteryCapacityAmpHours >= requirement.optimumBatteryCapacityAh`
 * and never compares them to the IEEE 485 figure, so this is a REACHABLE state in
 * which the warning fires beside a catalog system that comfortably clears the
 * floor. It is the state that proves the warning's subject must be the DCSC
 * requirement and not the recommended system.
 */
const SUB_FLOOR_CATALOG_SYSTEM = {
  id: 1,
  batteryVoltage: 48,
  chargerAmps: 30,
  batteryCapacityAmpHours: 150,
  chargerEnclosureHeightMm: 600,
  chargerEnclosureWidthMm: 400,
  chargerEnclosureDepthMm: 300,
  chargerEnclosureDescription: "Charger cabinet",
  batteryEnclosureHeightMm: 700,
  batteryEnclosureWidthMm: 500,
  batteryEnclosureDepthMm: 400,
  batteryEnclosureDescription: "Battery cabinet",
  chargerInputSupply: 230,
  chargerInputMcbPolesCount: 2,
  chargerInputMcbPolesRating: 16,
  vendorDescription: "Acme DC System 48V",
  countryOfOrigin: "Singapore",
  originLatitudeDeg: 1.34,
  originLongitudeDeg: 103.94,
  totalPrice: 12000,
  currencyType: "USD",
};

const populatedRecommendResult = {
  requirement: requirementStub,
  recommendation: {
    cheapest: {
      system: SUB_FLOOR_CATALOG_SYSTEM,
      surplusChargingCapacity: 0.05,
      surplusBatteryCapacity: 0.1,
      typicalHeatLoadW: 100,
      footprintSqMm: 200000,
      genericSystemId: "GEN-1",
      landedCostCurrencyConversion: 1,
      deliveryCostFactor: 1,
      estimatedLandedCost: 12500,
      landedCostCurrency: "USD",
      reviewStatus: "verified",
      dataVintage: "2019-2020",
      priceIndicative: true,
    },
    smallest: null,
    candidateCount: 1,
    deliveryEstimated: false,
  },
  skippedOriginRows: 0,
};

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: ok ? "OK" : "ERR",
    json: async () => body,
  } as unknown as Response;
}

function installFetch(result: unknown = recommendResultStub): void {
  const fetchMock = vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.includes("/api/v1/dc-systems/recommend")) {
      return jsonResponse({ success: true, result });
    }
    if (url.includes("/api/v1/dc-systems/calculate")) {
      return jsonResponse({ success: true, result: requirementStub });
    }
    return jsonResponse({ success: true });
  });
  global.fetch = fetchMock as unknown as typeof fetch;
}

/** Prop builder — Sprint 3 parameterises `over` against the sub-floor boundary. */
function renderDrawer(over: Partial<DcChargerPrefill> = {}): void {
  render(
    <AddChargerPanel
      open
      onClose={vi.fn()}
      prefill={{
        standingLoadWatts: 2000,
        backupMinutes: 60,
        nominalBatteryVoltage: 48,
        rawSystemVoltage: 48,
        voltageSnapped: false,
        requiredCapacityAh: 120,
        rechargeRatePercent: 10,
        ...over,
      }}
      projectId="p1"
      projectName="P"
      onAccepted={vi.fn()}
    />,
  );
}

/** Click through to the recommendation state and await the cards' empty state. */
async function getRecommendations(): Promise<void> {
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Get recommendations" }),
    );
  });
  await screen.findByText(/No catalog system meets this requirement/i);
}

/**
 * Case 10's counterpart to `getRecommendations()`: clicks through and waits on a
 * POPULATED card instead of the empty state. Separate helper rather than a flag,
 * because the two states have no common wait condition — waiting on the empty
 * state is precisely what made the populated state unreachable in cases 1–9.
 */
async function getPopulatedRecommendations(): Promise<void> {
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Get recommendations" }),
    );
  });
  await screen.findByText(SUB_FLOOR_CATALOG_SYSTEM.vendorDescription);
}

beforeEach(() => {
  saveToProjectMock.save = vi.fn();
  installFetch();
});

afterEach(cleanup);

describe("Add Charger drawer procurement truth — EBATT-486 Sprint 2", () => {
  it("names the IEEE 485 capacity as the procurement figure", () => {
    renderDrawer();
    const line = screen.getByTestId("add-charger-procurement-figure");
    expect(line).toHaveTextContent("120 Ah");
    expect(line).toHaveTextContent(PROCUREMENT_FIGURE_NOTE);
  });

  it("does not render the retired DCSC-energy-method phrase", () => {
    renderDrawer();
    // §0.4 re-point: aimed at the literal actually being removed. This fails
    // against the pre-edit component, which is what makes it non-vacuous.
    expect(document.body.textContent).not.toContain(RETIRED_PHRASE);
  });

  it("renders the design-aid disclosure beside the recommendation", async () => {
    renderDrawer();
    await getRecommendations();
    expect(screen.getByTestId("add-charger-design-aid")).toHaveTextContent(
      DESIGN_AID_NOTE,
    );
  });

  it("omits the design-aid disclosure before a recommendation exists", () => {
    renderDrawer();
    // An absent disclosure and a suppressed one must not look alike: the
    // disclosure belongs to the recommendation, not to the empty drawer.
    expect(screen.queryByTestId("add-charger-design-aid")).toBeNull();
  });
});

/**
 * EBATT-486 Sprint 3 (PRD §9.2 ruling (2)) — the sub-floor warning.
 *
 * Cases 6–9 hold the DCSC figure fixed at requirementStub's
 * optimumBatteryCapacityAh (100) and vary the IEEE 485 figure through
 * renderDrawer's `over`, which the Sprint 2 helper was left open for. Same three
 * relations the spec asks for — below the floor, above it, exactly at it —
 * without parametrising installFetch or requirementStub (plan deviation D1):
 *
 *   6. 100 < 120 (the default prefill) → the warning renders, by symbol.
 *   7. 100 ≥ 50                        → absent.
 *   8. 100 = 100                       → absent. The strict-`<` boundary;
 *      without it `<=` and `<` are indistinguishable to this suite.
 *   9. role="note" is absent in cases 7 and 8 — an absent warning and a
 *      suppressed one must not look alike. Singular queryByRole, the shipped
 *      idiom at dcsc-temperature-warning.test.tsx:88-93; viable here because
 *      DcRecommendationCards' own role="note" lives in DcRequirementPanel,
 *      which this drawer never mounts.
 */
describe("Add Charger drawer sub-floor warning — EBATT-486 Sprint 3", () => {
  it("warns when the DCSC requirement falls below the IEEE 485 floor", async () => {
    renderDrawer(); // 100 < 120
    await getRecommendations();
    expect(
      screen.getByTestId("add-charger-procurement-floor"),
    ).toHaveTextContent(PROCUREMENT_FLOOR_WARNING);
  });

  it("omits the warning when the DCSC requirement is above the floor", async () => {
    renderDrawer({ requiredCapacityAh: 50 }); // 100 >= 50
    await getRecommendations();
    expect(screen.queryByTestId("add-charger-procurement-floor")).toBeNull();
  });

  it("omits the warning when the DCSC requirement sits exactly at the floor", async () => {
    renderDrawer({ requiredCapacityAh: 100 }); // 100 === 100 — strict `<`
    await getRecommendations();
    expect(screen.queryByTestId("add-charger-procurement-floor")).toBeNull();
  });

  it("renders no note role at all when there is nothing to warn about", async () => {
    renderDrawer({ requiredCapacityAh: 50 });
    await getRecommendations();
    expect(screen.queryByRole("note")).toBeNull();
    cleanup();

    renderDrawer({ requiredCapacityAh: 100 });
    await getRecommendations();
    expect(screen.queryByRole("note")).toBeNull();
  });

  /**
   * Case 10 (re-review 2026-09-12) — the warning asserted BESIDE a real card.
   *
   * Cases 1–9 all run at `candidateCount: 0`, so until now the one state the
   * warning's sentence describes had zero coverage, and that gap is why a
   * claim-mismatch shipped green: the original §4.1 wording ("The DC system
   * recommended below is sized under the IEEE 485 required capacity") was false
   * here, because the system rendered below carries 150 Ah against a 120 Ah
   * floor. The retired clause is held as a local literal for the same reason
   * RETIRED_PHRASE is — asserting its ABSENCE is what makes this case
   * non-vacuous against the pre-amendment constant.
   */
  it("warns beside a populated recommendation without calling that system undersized", async () => {
    installFetch(populatedRecommendResult);
    renderDrawer(); // requirement 100 < floor 120, catalog system 150 Ah
    await getPopulatedRecommendations();

    // A real recommendation IS rendered below the warning — not the empty state.
    expect(
      screen.getByText(SUB_FLOOR_CATALOG_SYSTEM.vendorDescription),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/No catalog system meets this requirement/i),
    ).toBeNull();

    // The warning still fires: the DCSC REQUIREMENT is what sits below the floor.
    expect(
      screen.getByTestId("add-charger-procurement-floor"),
    ).toHaveTextContent(PROCUREMENT_FLOOR_WARNING);

    // ...and it must not assert anything about the 150 Ah system beside it.
    expect(document.body.textContent).not.toContain(
      "The DC system recommended below is sized under",
    );
  });
});
