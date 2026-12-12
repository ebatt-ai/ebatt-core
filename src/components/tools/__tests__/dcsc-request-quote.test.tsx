// @vitest-environment jsdom
/**
 * EBATT-336 Sprint 3 (FINAL) — DC System Configurator → RFQ wiring (plan §4,
 * Phase 4). Proves the "Request quotes for this DC system" card action creates
 * a `dcsc_configurator` draft quote and redirects. Covers the four Sprint-3
 * acceptance cases (spec §8 / §5):
 *
 *   1. Button present — a ready recommendation renders one "Request quotes for
 *      this DC system" button per recommendation card.
 *   2. POST body correct — click → POST /api/v1/quotes with
 *      { sourceType:"dcsc_configurator", sourceDataJson:<the clicked card>,
 *        title:"DC System — …", projectId:<active id> }.
 *   3. Redirect on success — after { result:{ id } }, router.push lands on
 *      /quotes/new?draftId=<id>.
 *   4. No active project — project:null → click still POSTs (projectId:null,
 *      the server schema is z.string().uuid().nullable().optional()) and
 *      redirects; it does not throw.
 *
 * Mocking rationale: the REAL DcRecommendationCards renders (its button is the
 * unit under test). useDcConfiguratorState is driven to a ready recommendation
 * with a non-null s.requirement (plan R4 — the handler no-ops without one).
 * useProjectContext is mocked non-throwingly (usePendingSave/SaveChip read it);
 * useSaveToProject + the lazy PDF pipeline are stubbed so the save chip stays
 * inert. global.fetch is spied for the /api/v1/quotes POST; router.push is
 * captured for the redirect assertion.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type {
  DcPriceOnRequestOptionPayload,
  DcRecommendedSystemPayload,
} from "@/lib/dc-systems/types";

const pushMock = vi.hoisted(() => ({ value: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock.value,
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

// The module wraps its default export in next/dynamic; stub it so the
// module-level dynamic() call is inert (we import the NAMED export here).
vi.mock("next/dynamic", () => ({
  default: () => {
    function MockedDynamic(): React.ReactElement {
      return <div data-testid="mocked-dynamic" />;
    }
    return MockedDynamic;
  },
}));

// The SaveChip save path lazy-imports these; stub them so nothing real loads.
vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({
    toBlob: () =>
      Promise.resolve(new Blob(["%PDF-1.7 fake"], { type: "application/pdf" })),
  }),
}));
vi.mock("@/components/tools/DcSystemConfigReportPDF", () => ({ default: () => null }));

// ── DcRecommendedSystemPayload fixtures (two distinct cards) ──
function makePayload(
  systemId: number,
  genericSystemId: string,
  estimatedLandedCost: number,
): DcRecommendedSystemPayload {
  return {
    system: {
      id: systemId,
      batteryVoltage: 48,
      chargerAmps: 30,
      batteryCapacityAmpHours: 200,
      chargerEnclosureHeightMm: 600,
      chargerEnclosureWidthMm: 400,
      chargerEnclosureDepthMm: 300,
      chargerEnclosureDescription: "Charger cabinet",
      batteryEnclosureHeightMm: 800,
      batteryEnclosureWidthMm: 500,
      batteryEnclosureDepthMm: 400,
      batteryEnclosureDescription: "Battery cabinet",
      chargerInputSupply: 230,
      chargerInputMcbPolesCount: 2,
      chargerInputMcbPolesRating: 16,
      vendorDescription: `Vendor system ${genericSystemId}`,
      countryOfOrigin: "SG",
      originLatitudeDeg: 1.34,
      originLongitudeDeg: 103.94,
      totalPrice: estimatedLandedCost,
      currencyType: "USD",
    },
    surplusChargingCapacity: 0.2,
    surplusBatteryCapacity: 0.15,
    typicalHeatLoadW: 120,
    footprintSqMm: 200_000,
    genericSystemId,
    landedCostCurrencyConversion: 1,
    deliveryCostFactor: 1,
    estimatedLandedCost,
    landedCostCurrency: "USD",
    reviewStatus: "verified",
    dataVintage: "2026",
    priceIndicative: true,
    publisherName: "Kereru Power", // EBATT-679: display copies forwarded to sourceDataJson
    systemVersion: 2,
  };
}

// EBATT-679 Sprint 5: a price-on-request option (OD-15) — no price key at either level.
function makeHiddenOption(systemId: number, genericSystemId: string): DcPriceOnRequestOptionPayload {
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
    ...rest,
    system,
    priceOnRequest: true,
    dataVintage: "2019-2020",
    publisherName: "Kereru Power",
    systemVersion: 2,
  };
}

// Non-null requirement (plan R4) — drives buildDcscQuoteTitle + the serializer.
const REQUIREMENT = vi.hoisted(() => ({
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 1000,
  totalEnergyDemandWh: 8000,
  designEnergyDemandWh: 9000,
  optimumBatteryCapacityAh: 200,
  continuousLoadCurrentA: 20,
  optimumChargerContinuousRatingA: 30,
}));

const dcStateOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock("@/hooks/useDcConfiguratorState", () => ({
  useDcConfiguratorState: () => ({
    form: {
      loads: [{ id: 1, isContinuous: true, powerWatts: 100, durationMinutes: 60 }],
      nominalBatteryVoltage: 48,
      depthOfDischargePercent: 85,
      batteryTemperatureDegreesC: 25,
      futureGrowthContingencyPercent: 10,
      designMarginPercent: 10,
      rechargeRatePercent: 10,
      deliveryLocationId: "",
    },
    patchForm: vi.fn(),
    setLoads: vi.fn(),
    addLoadRow: vi.fn(),
    removeLoadRow: vi.fn(),
    markContinuous: vi.fn(),
    validation: { valid: true, loadErrors: {}, envErrors: {}, formError: null },
    auth: "authenticated",
    requirement: REQUIREMENT,
    requirementStatus: "ready",
    recommendation: {
      requirement: REQUIREMENT,
      recommendation: {
        cheapest: makePayload(1, "gen-cheapest", 10_000),
        smallest: makePayload(2, "gen-smallest", 12_000),
        candidateCount: 3,
        deliveryEstimated: false,
      },
      skippedOriginRows: 0,
    },
    recommendStatus: "ready",
    errorMessage: null,
    runRecommend: vi.fn(),
    ...dcStateOverrides.value,
  }),
}));

// ── Project context (non-throwing so usePendingSave/SaveChip mount safely) ──
const activeProjectMock = vi.hoisted(
  () => ({ value: null as null | { id: string; name: string } }),
);
const projectCtxMock = vi.hoisted(() => ({
  value: {
    project: null as null | { id: string; name: string },
    listProjects: vi.fn(async () => [] as unknown[]),
    activate: vi.fn(async () => {}),
    createProject: vi.fn(),
  } as Record<string, unknown>,
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => projectCtxMock.value,
  useActiveProject: () => activeProjectMock.value,
}));

vi.mock("@/hooks/useSaveToProject", () => ({
  useSaveToProject: () => ({ save: vi.fn(async () => ({ docRegisterId: "reg" })), isSaving: false, error: null }),
}));

// Sibling sections' inputs are never rendered on the "recommendation" section,
// but stub them lean to keep the tree provider-free.
vi.mock("@/components/tools/DcLoadProfileTable", () => ({
  DcLoadProfileTable: () => <div data-testid="dc-load-profile-table" />,
}));
vi.mock("@/components/tools/DcEnvironmentForm", () => ({
  DcEnvironmentForm: () => <div data-testid="dc-environment-form" />,
}));
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import { CosmicDcSystemConfigurator } from "@/components/tools/CosmicDcSystemConfigurator";

const fetchMock = vi.hoisted(() =>
  vi.fn(async (_url: string, _opts?: RequestInit) => ({
    ok: true,
    status: 200,
    json: async () => ({ result: { id: "q-1" } }),
  })),
);

const BUTTON_NAME = "Request quotes for this DC system";

function quotePostBody(): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(
    ([url, opts]) => url === "/api/v1/quotes" && opts?.method === "POST",
  );
  expect(call, "no POST fetch to /api/v1/quotes").toBeTruthy();
  return JSON.parse(String(call![1]?.body)) as Record<string, unknown>;
}

beforeEach(() => {
  dcStateOverrides.value = {};
  activeProjectMock.value = { id: "proj-active", name: "DC-ALPHA" };
  projectCtxMock.value.project = { id: "proj-active", name: "DC-ALPHA" };
  pushMock.value = vi.fn();
  fetchMock.mockClear();
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(cleanup);

describe("DC System Configurator → RFQ — EBATT-336 Sprint 3", () => {
  it("renders a 'Request quotes for this DC system' button on each recommendation card", () => {
    render(<CosmicDcSystemConfigurator />);
    // Two distinct cards (cheapest + smallest) → two buttons.
    expect(screen.getAllByRole("button", { name: BUTTON_NAME })).toHaveLength(2);
  });

  it("clicking posts a dcsc_configurator draft to /api/v1/quotes with the clicked card's payload + active projectId", async () => {
    render(<CosmicDcSystemConfigurator />);
    const buttons = screen.getAllByRole("button", { name: BUTTON_NAME });
    await act(async () => {
      fireEvent.click(buttons[0]); // the "Cheapest" card
    });

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, opts]) => url === "/api/v1/quotes" && opts?.method === "POST",
        ),
      ).toBe(true),
    );

    const body = quotePostBody();
    expect(body.sourceType).toBe("dcsc_configurator");
    expect(body.projectId).toBe("proj-active");
    expect(String(body.title)).toContain("DC System —");

    const sourceData = JSON.parse(String(body.sourceDataJson)) as Record<string, unknown>;
    expect(sourceData.calculationType).toBe("dcsc_configurator");
    expect(sourceData.choice).toBe("cheapest");
    expect(sourceData.selectedSystemId).toBe("gen-cheapest");
    expect(sourceData.estimatedLandedCost).toBe(10_000);
    expect(sourceData.optimumBatteryCapacityAh).toBe(200);
    // EBATT-645 (OD-15): the call site passes the clicked card's own vintage
    // and review status, not a literal or a sibling card's values.
    expect(sourceData.dataVintage).toBe("2026");
    expect(sourceData.reviewStatus).toBe("verified");
    // EBATT-679 Sprint 5: the dc_systems row id, never the catalogue code.
    expect(body.standardSystemId).toBe(1);
    expect(body.standardSystemId).not.toBe(sourceData.selectedSystemId);
    expect(sourceData.publisherName).toBe("Kereru Power");
    expect(sourceData.systemVersion).toBe(2);
  });

  it("clicking a price-on-request option posts its dc_systems id with no price keys (EBATT-679)", async () => {
    dcStateOverrides.value = {
      recommendation: {
        requirement: REQUIREMENT,
        skippedOriginRows: 0,
        recommendation: {
          cheapest: makePayload(1, "gen-cheapest", 10_000),
          smallest: null,
          candidateCount: 2,
          deliveryEstimated: false,
          options: [makeHiddenOption(3, "gen-hidden")],
        },
      },
    };

    render(<CosmicDcSystemConfigurator />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Request a quote for this option" }));
    });

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, opts]) => url === "/api/v1/quotes" && opts?.method === "POST",
        ),
      ).toBe(true),
    );

    const body = quotePostBody();
    expect(body.standardSystemId).toBe(3);
    const sourceData = JSON.parse(String(body.sourceDataJson)) as Record<string, unknown>;
    expect(sourceData.choice).toBe("option");
    expect(sourceData.priceOnRequest).toBe(true);
    expect(sourceData.selectedSystemId).toBe("gen-hidden");
    expect(sourceData.dataVintage).toBe("2019-2020");
    expect("estimatedLandedCost" in sourceData).toBe(false);
    expect("landedCostCurrency" in sourceData).toBe(false);
  });

  it("EBATT-709: an unpriced Smallest card posts priceOnRequest, choice smallest and no price keys", async () => {
    dcStateOverrides.value = {
      recommendation: {
        requirement: REQUIREMENT,
        skippedOriginRows: 0,
        recommendation: {
          cheapest: null, smallest: makeHiddenOption(4, "gen-hidden-smallest"),
          candidateCount: 2, deliveryEstimated: false,
        },
      },
    };
    render(<CosmicDcSystemConfigurator />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: BUTTON_NAME })); });
    await waitFor(() => expect(fetchMock.mock.calls.some(
      ([url, opts]) => url === "/api/v1/quotes" && opts?.method === "POST")).toBe(true));
    const body = quotePostBody();
    expect(body.standardSystemId).toBe(4);
    const sourceData = JSON.parse(String(body.sourceDataJson)) as Record<string, unknown>;
    expect(sourceData.choice).toBe("smallest");
    expect(sourceData.priceOnRequest).toBe(true);
    expect(sourceData.dataVintage).toBe("2019-2020");
    expect("estimatedLandedCost" in sourceData).toBe(false);
    expect("landedCostCurrency" in sourceData).toBe(false);
  });

  it("redirects to /quotes/new?draftId=<id> after the draft is created", async () => {
    render(<CosmicDcSystemConfigurator />);
    const buttons = screen.getAllByRole("button", { name: BUTTON_NAME });
    await act(async () => {
      fireEvent.click(buttons[0]);
    });

    await waitFor(() =>
      expect(pushMock.value).toHaveBeenCalledWith("/quotes/new?draftId=q-1"),
    );
  });

  it("with no active project still posts (projectId:null) and redirects without throwing", async () => {
    activeProjectMock.value = null;
    projectCtxMock.value.project = null;

    render(<CosmicDcSystemConfigurator />);
    const buttons = screen.getAllByRole("button", { name: BUTTON_NAME });
    await act(async () => {
      fireEvent.click(buttons[1]); // the "Smallest" card
    });

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, opts]) => url === "/api/v1/quotes" && opts?.method === "POST",
        ),
      ).toBe(true),
    );

    const body = quotePostBody();
    expect(body.projectId).toBeNull();
    const sourceData = JSON.parse(String(body.sourceDataJson)) as Record<string, unknown>;
    expect(sourceData.choice).toBe("smallest");
    expect(sourceData.selectedSystemId).toBe("gen-smallest");

    await waitFor(() =>
      expect(pushMock.value).toHaveBeenCalledWith("/quotes/new?draftId=q-1"),
    );
  });

  // EBATT-357 Sprint 1 (row 23) — the guard branch, made visible. The real-hook
  // fix (runRecommend adopting the recommend response's requirement) makes this
  // branch unreachable through the cards, so the mocked-hook harness is the only
  // place it can still be driven: requirement:null with a ready recommendation.
  it("with a null requirement issues no POST and shows a visible reason instead of failing silently", async () => {
    dcStateOverrides.value = { requirement: null };

    render(<CosmicDcSystemConfigurator />);
    const buttons = screen.getAllByRole("button", { name: BUTTON_NAME });
    await act(async () => {
      fireEvent.click(buttons[0]);
    });

    expect(
      screen.getByText(
        "The sizing requirement is still calculating — try again in a moment.",
      ),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([url, opts]) => url === "/api/v1/quotes" && opts?.method === "POST",
      ),
    ).toBe(false);
    expect(pushMock.value).not.toHaveBeenCalled();
  });

  // EBATT-357 Sprint 2 — attempt-01 review finding C1. setQuoteGuardError(null)
  // runs only on the success path, so nothing clears the message when the
  // requirement later arrives on its own (the debounced /calculate resolving).
  // The render gate (quoteGuardError !== null && dcRequirement === null) makes
  // the message's lifetime exactly the lifetime of the condition it asserts.
  it("stops showing the guard message once the requirement arrives, without another click", async () => {
    dcStateOverrides.value = { requirement: null };

    const { rerender } = render(<CosmicDcSystemConfigurator />);
    const buttons = screen.getAllByRole("button", { name: BUTTON_NAME });
    await act(async () => {
      fireEvent.click(buttons[0]);
    });

    const GUARD_TEXT =
      "The sizing requirement is still calculating — try again in a moment.";
    expect(screen.getByText(GUARD_TEXT)).toBeInTheDocument();

    // The debounced calculate resolves: the hook now reports a requirement.
    // Same component instance, so quoteGuardError state is untouched — only
    // the render gate closes.
    dcStateOverrides.value = {};
    await act(async () => {
      rerender(<CosmicDcSystemConfigurator />);
    });

    expect(screen.queryByText(GUARD_TEXT)).toBeNull();
  });
});

describe("DCSC → RFQ stores the rating basis the card showed (EBATT-729 Sprint 4)", () => {
  const BASIS = { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 };

  it("posts the clicked cheapest card's ratingBasis verbatim", async () => {
    dcStateOverrides.value = {
      recommendation: {
        requirement: REQUIREMENT,
        skippedOriginRows: 0,
        recommendation: {
          cheapest: { ...makePayload(1, "gen-cheapest", 10_000), ratingBasis: BASIS },
          smallest: null,
          candidateCount: 2,
          deliveryEstimated: false,
        },
      },
    };

    render(<CosmicDcSystemConfigurator />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: BUTTON_NAME }));
    });
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, opts]) => url === "/api/v1/quotes" && opts?.method === "POST",
        ),
      ).toBe(true),
    );

    const sourceData = JSON.parse(String(quotePostBody().sourceDataJson)) as Record<string, unknown>;
    expect(sourceData.ratingBasis).toEqual(BASIS);
  });

  it("posts a price-on-request option's ratingBasis null verbatim", async () => {
    dcStateOverrides.value = {
      recommendation: {
        requirement: REQUIREMENT,
        skippedOriginRows: 0,
        recommendation: {
          cheapest: makePayload(1, "gen-cheapest", 10_000),
          smallest: null,
          candidateCount: 2,
          deliveryEstimated: false,
          options: [{ ...makeHiddenOption(3, "gen-hidden"), ratingBasis: null }],
        },
      },
    };

    render(<CosmicDcSystemConfigurator />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Request a quote for this option" }));
    });
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, opts]) => url === "/api/v1/quotes" && opts?.method === "POST",
        ),
      ).toBe(true),
    );

    const sourceData = JSON.parse(String(quotePostBody().sourceDataJson)) as Record<string, unknown>;
    expect(sourceData.ratingBasis).toBeNull();
  });
});

// EBATT-766 Sprint 2: the RFQ carries the DCSC sizing premises read from the form, and a form
// that cannot supply them shows a reason and sends nothing.
describe("DCSC → RFQ carries the sizing premises (EBATT-766 Sprint 2)", () => {
  const BASE_FORM = {
    loads: [{ id: 1, isContinuous: true, powerWatts: 100, durationMinutes: 60 }],
    nominalBatteryVoltage: 48,
    depthOfDischargePercent: 85,
    batteryTemperatureDegreesC: 25,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    rechargeRatePercent: 10,
    deliveryLocationId: "",
  };
  const INCOMPLETE_TEXT = "Complete the load profile and environment before requesting quotes.";

  it("should post the form's load rows (without id), backup duration, temperature and DoD", async () => {
    render(<CosmicDcSystemConfigurator />);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: BUTTON_NAME })[0]);
    });
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, opts]) => url === "/api/v1/quotes" && opts?.method === "POST",
        ),
      ).toBe(true),
    );

    const sourceData = JSON.parse(String(quotePostBody().sourceDataJson)) as Record<string, unknown>;
    expect(sourceData.loadProfile).toEqual([
      { isContinuous: true, powerWatts: 100, durationMinutes: 60 },
    ]);
    expect(sourceData.durationMinutes).toBe(60);
    expect(sourceData.temperatureC).toBe(25);
    expect(sourceData.depthOfDischargePercent).toBe(85);
    expect(screen.queryByText(INCOMPLETE_TEXT)).toBeNull();
  });

  it("should show the incomplete-form reason and post nothing when a load's power is blank", async () => {
    // A stale requirement with a form gone incomplete (useDcConfiguratorState keeps the
    // requirement when the form stops building a calculation input).
    dcStateOverrides.value = {
      form: { ...BASE_FORM, loads: [{ id: 1, isContinuous: true, powerWatts: "", durationMinutes: 60 }] },
    };

    render(<CosmicDcSystemConfigurator />);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: BUTTON_NAME })[0]);
    });

    expect(screen.getByText(INCOMPLETE_TEXT)).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([url, opts]) => url === "/api/v1/quotes" && opts?.method === "POST",
      ),
    ).toBe(false);
    expect(pushMock.value).not.toHaveBeenCalled();
  });
});
