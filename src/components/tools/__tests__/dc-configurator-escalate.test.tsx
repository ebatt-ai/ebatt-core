// @vitest-environment jsdom
/**
 * EBATT-684 Sprint 3 — the DC System Configurator's "Send to Design Studio"
 * persists an escalation (spec §4.7, §5 Sprint 3 case 9 + R-t1).
 *
 *   9. click Send → escalateToStudio({ projectId: <active id>, rec, choice,
 *      result: s.recommendation, form: s.form }); ok → location.assign
 *      /design-studio?projectId=<id> (A5); not_published →
 *      ESCALATE_NOT_PUBLISHED_COPY in role="alert", no navigation.
 *   R-t1. auth "unauthenticated" → no Send button; the existing sign-in anchor renders.
 *
 * Harness mirrors dcsc-request-quote.test.tsx: the REAL DcRecommendationCards
 * renders; useDcConfiguratorState, the provider and the save path are mocked;
 * escalateToStudio is mocked (its own fetch contract is covered by
 * src/lib/dc-systems/__tests__/escalate-client.test.ts).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type {
  DcPriceOnRequestOptionPayload,
  DcRecommendedSystemPayload,
} from "@/lib/dc-systems/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("next/dynamic", () => ({
  default: () => {
    function MockedDynamic(): React.ReactElement {
      return <div data-testid="mocked-dynamic" />;
    }
    return MockedDynamic;
  },
}));
vi.mock("@/components/tools/DcSystemConfigReportPDF", () => ({ default: () => null }));

function makePayload(systemId: number, genericSystemId: string, estimatedLandedCost: number): DcRecommendedSystemPayload {
  return {
    system: {
      id: systemId, batteryVoltage: 48, chargerAmps: 30, batteryCapacityAmpHours: 200,
      chargerEnclosureHeightMm: 600, chargerEnclosureWidthMm: 400, chargerEnclosureDepthMm: 300,
      chargerEnclosureDescription: "Charger cabinet",
      batteryEnclosureHeightMm: 800, batteryEnclosureWidthMm: 500, batteryEnclosureDepthMm: 400,
      batteryEnclosureDescription: "Battery cabinet",
      chargerInputSupply: 230, chargerInputMcbPolesCount: 2, chargerInputMcbPolesRating: 16,
      vendorDescription: `Vendor system ${genericSystemId}`, countryOfOrigin: "SG",
      originLatitudeDeg: 1.34, originLongitudeDeg: 103.94,
      totalPrice: estimatedLandedCost, currencyType: "USD",
    },
    surplusChargingCapacity: 0.2, surplusBatteryCapacity: 0.15, typicalHeatLoadW: 120,
    footprintSqMm: 200_000, genericSystemId, landedCostCurrencyConversion: 1, deliveryCostFactor: 1,
    estimatedLandedCost, landedCostCurrency: "USD", reviewStatus: "verified", dataVintage: "2026",
    priceIndicative: true, systemVersion: 2,
  };
}

// EBATT-709: a price-on-request pick — no price key at either level (OD-15/OD-37).
function makeUnpriced(systemId: number, genericSystemId: string): DcPriceOnRequestOptionPayload {
  const {
    system: { totalPrice: _totalPrice, currencyType: _currencyType, ...system },
    estimatedLandedCost: _estimatedLandedCost,
    landedCostCurrency: _landedCostCurrency,
    landedCostCurrencyConversion: _landedCostCurrencyConversion,
    deliveryCostFactor: _deliveryCostFactor,
    priceIndicative: _priceIndicative,
    ...rest
  } = makePayload(systemId, genericSystemId, 0);
  return {
    ...rest, system, priceOnRequest: true, dataVintage: "2019-2020", systemVersion: 2,
  };
}

const h = vi.hoisted(() => ({
  overrides: {} as Record<string, unknown>,
  project: null as null | { id: string; name: string },
  escalate: vi.fn(),
  requirement: {
    batteryAgingFactor: 1.25, capacityRatingFactor: 1.1, batteryTemperatureCorrectionFactor: 1.0,
    totalLoadWatts: 1000, totalEnergyDemandWh: 8000, designEnergyDemandWh: 9000,
    optimumBatteryCapacityAh: 200, continuousLoadCurrentA: 20, optimumChargerContinuousRatingA: 30,
  },
  form: {
    loads: [{ id: 1, isContinuous: true, powerWatts: 100, durationMinutes: 60 }],
    nominalBatteryVoltage: 48, depthOfDischargePercent: 85, batteryTemperatureDegreesC: 25,
    futureGrowthContingencyPercent: 10, designMarginPercent: 10, rechargeRatePercent: 10,
    deliveryLocationId: "",
  },
  recommendation: null as unknown,
}));

function pricedRecommendation(): unknown {
  return {
    requirement: h.requirement,
    recommendation: {
      cheapest: makePayload(1, "gen-cheapest", 10_000),
      smallest: makePayload(2, "gen-smallest", 12_000),
      candidateCount: 3,
      deliveryEstimated: false,
    },
    skippedOriginRows: 0,
  };
}

vi.mock("@/hooks/useDcConfiguratorState", () => ({
  useDcConfiguratorState: () => ({
    form: h.form,
    patchForm: vi.fn(), setLoads: vi.fn(), addLoadRow: vi.fn(), removeLoadRow: vi.fn(), markContinuous: vi.fn(),
    validation: { valid: true, loadErrors: {}, envErrors: {}, formError: null },
    auth: "authenticated",
    requirement: h.requirement,
    requirementStatus: "ready",
    recommendation: h.recommendation,
    recommendStatus: "ready",
    errorMessage: null,
    runRecommend: vi.fn(),
    ...h.overrides,
  }),
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: h.project,
    listProjects: vi.fn(async () => [] as unknown[]),
    activate: vi.fn(async () => {}),
    createProject: vi.fn(),
  }),
  useActiveProject: () => h.project,
}));
vi.mock("@/hooks/useSaveToProject", () => ({
  useSaveToProject: () => ({ save: vi.fn(async () => ({ docRegisterId: "reg" })), isSaving: false, error: null }),
}));
vi.mock("@/components/tools/DcLoadProfileTable", () => ({
  DcLoadProfileTable: () => <div data-testid="dc-load-profile-table" />,
}));
vi.mock("@/components/tools/DcEnvironmentForm", () => ({
  DcEnvironmentForm: () => <div data-testid="dc-environment-form" />,
}));
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) => (open ? <div data-testid="project-create-modal" /> : null),
}));
vi.mock("@/lib/dc-systems/escalate-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dc-systems/escalate-client")>()),
  escalateToStudio: h.escalate,
}));

import { CosmicDcSystemConfigurator } from "@/components/tools/CosmicDcSystemConfigurator";
import { ESCALATE_NOT_PUBLISHED_COPY } from "@/lib/dc-systems/escalate-client";

const SEND = "Send to Design Studio";
const originalLocation = Object.getOwnPropertyDescriptor(window, "location");
let assignSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  h.overrides = {};
  h.recommendation = pricedRecommendation();
  h.project = { id: "proj-active", name: "DC-ALPHA" };
  h.escalate.mockReset();
  assignSpy = vi.fn();
  Object.defineProperty(window, "location", {
    writable: true, configurable: true, value: { ...window.location, assign: assignSpy },
  });
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })) as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  if (originalLocation) Object.defineProperty(window, "location", originalLocation);
});

describe("DC System Configurator → Design Studio escalation — EBATT-684 Sprint 3", () => {
  it("should POST the escalation with the active project, form and result, then navigate with ?projectId=", async () => {
    h.escalate.mockResolvedValue({ ok: true, projectId: "proj-active" });
    render(<CosmicDcSystemConfigurator />);
    fireEvent.click(screen.getAllByRole("button", { name: SEND })[0]);

    await waitFor(() => expect(assignSpy).toHaveBeenCalledWith("/design-studio?projectId=proj-active"));
    expect(h.escalate).toHaveBeenCalledTimes(1);
    const args = h.escalate.mock.calls[0][0] as Record<string, unknown>;
    expect(args.projectId).toBe("proj-active");
    expect(args.choice).toBe("cheapest");
    expect(args.form).toBe(h.form);
    expect(args.result).toBe(h.recommendation);
    expect((args.rec as DcRecommendedSystemPayload).system.id).toBe(1);
  });

  it("should show the not-published copy in an alert and not navigate", async () => {
    h.escalate.mockResolvedValue({ ok: false, reason: "not_published" });
    render(<CosmicDcSystemConfigurator />);
    fireEvent.click(screen.getAllByRole("button", { name: SEND })[1]);

    expect(await screen.findByRole("alert")).toHaveTextContent(ESCALATE_NOT_PUBLISHED_COPY);
    expect((h.escalate.mock.calls[0][0] as { choice: unknown }).choice).toBe("smallest");
    expect(assignSpy).not.toHaveBeenCalled();
  });

  it("should pass a null project id when no project is active (escalateToStudio ensures the default)", async () => {
    h.project = null;
    h.escalate.mockResolvedValue({ ok: true, projectId: "proj-default" });
    render(<CosmicDcSystemConfigurator />);
    fireEvent.click(screen.getAllByRole("button", { name: SEND })[0]);

    await waitFor(() => expect(assignSpy).toHaveBeenCalledWith("/design-studio?projectId=proj-default"));
    expect((h.escalate.mock.calls[0][0] as { projectId: unknown }).projectId).toBeNull();
  });

  it("EBATT-709: should send the unpriced Smallest pick to the escalation", async () => {
    h.recommendation = {
      requirement: h.requirement,
      recommendation: {
        cheapest: null,
        smallest: makeUnpriced(2, "gen-hidden-smallest"),
        candidateCount: 3,
        deliveryEstimated: false,
      },
      skippedOriginRows: 0,
    };
    h.escalate.mockResolvedValue({ ok: true, projectId: "proj-active" });
    render(<CosmicDcSystemConfigurator />);
    fireEvent.click(screen.getByRole("button", { name: SEND }));

    await waitFor(() => expect(h.escalate).toHaveBeenCalledTimes(1));
    const args = h.escalate.mock.calls[0][0] as Record<string, unknown>;
    expect(args.choice).toBe("smallest");
    expect((args.rec as DcPriceOnRequestOptionPayload).priceOnRequest).toBe(true);
    expect("estimatedLandedCost" in (args.rec as object)).toBe(false);
    expect(args.projectId).toBe("proj-active");
  });

  it("R-t1: should render no Send button and keep the sign-in anchor when signed out", () => {
    h.overrides = { auth: "unauthenticated" };
    render(<CosmicDcSystemConfigurator />);

    expect(screen.queryByRole("button", { name: SEND })).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in to run the sizing calculation" }))
      .toHaveAttribute("href", "/auth/login?returnTo=/tools/dc-system-configurator");
    expect(h.escalate).not.toHaveBeenCalled();
  });
});
