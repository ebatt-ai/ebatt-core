// @vitest-environment jsdom
/**
 * EBATT-765 Operator amendment 2 — the saved `momentaryLoadPresent` flag describes
 * the loads the on-screen recommendation was computed with, not the form at save
 * time (amendment 1). useDcConfiguratorState keeps a recommendation on screen
 * across later form edits, so the two can differ.
 *
 *   A. Recommend with the continuous row only, then add a momentary row, then
 *      save: the PATCH body's dcSystemResult.momentaryLoadPresent is false.
 *   B. Recommend with a momentary row, then remove it, then save: true.
 *
 * Together the two cases fail against `buildDcSystemResult(s.form, …)`, the
 * pre-amendment wiring, which reads the form at save time.
 *
 * Harness copied from dcsc-save-chip.test.tsx (that suite is on spec §8's
 * no-edit list). One difference: the "Get recommendations" button is the REAL
 * DcConfiguratorStack's, so the click goes through the configurator's wrapped
 * runRecommend. A mocked hook's new return value does not re-render by itself,
 * so each form edit is followed by an explicit rerender.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, waitFor } from "@testing-library/react";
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

vi.mock("next/dynamic", () => ({
  default: () => {
    function MockedDynamic(): React.ReactElement {
      return <div data-testid="mocked-dynamic" />;
    }
    return MockedDynamic;
  },
}));

vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({
    toBlob: () => Promise.resolve(new Blob(["%PDF-1.7 fake"], { type: "application/pdf" })),
  }),
}));
vi.mock("@/components/tools/DcSystemConfigReportPDF", () => ({
  default: () => null,
}));

// ── DC configurator state hook (controlled via hoisted overrides) ──
const dcStateOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const runRecommendSpy = vi.hoisted(() => ({ value: vi.fn(async (): Promise<void> => {}) }));
const recommendationFixture = vi.hoisted(() => ({
  requirement: {
    batteryAgingFactor: 1.25,
    capacityRatingFactor: 1.1,
    batteryTemperatureCorrectionFactor: 1.0,
    totalLoadWatts: 1000,
    totalEnergyDemandWh: 8000,
    designEnergyDemandWh: 9000,
    optimumBatteryCapacityAh: 200,
    continuousLoadCurrentA: 20,
    optimumChargerContinuousRatingA: 30,
  },
  recommendation: {
    cheapest: null,
    smallest: null,
    candidateCount: 3,
    deliveryEstimated: false,
  },
  skippedOriginRows: 0,
}));
const formFixture = vi.hoisted(() => ({
  loads: [{ id: 1, isContinuous: true, powerWatts: 100, durationMinutes: 60 }],
  nominalBatteryVoltage: 48,
  depthOfDischargePercent: 85,
  batteryTemperatureDegreesC: 25,
  futureGrowthContingencyPercent: 10,
  designMarginPercent: 10,
  rechargeRatePercent: 10,
  deliveryLocationId: "",
}));

vi.mock("@/hooks/useDcConfiguratorState", () => ({
  useDcConfiguratorState: () => ({
    form: formFixture,
    patchForm: vi.fn(),
    setLoads: vi.fn(),
    addLoadRow: vi.fn(),
    removeLoadRow: vi.fn(),
    markContinuous: vi.fn(),
    validation: { valid: true, loadErrors: {}, envErrors: {}, formError: null },
    auth: "authenticated",
    requirement: null,
    requirementStatus: "idle",
    recommendation: recommendationFixture,
    recommendStatus: "ready",
    errorMessage: null,
    runRecommend: runRecommendSpy.value,
    ...dcStateOverrides.value,
  }),
}));

// ── Project context: an active project, so the save runs without the modal ──
const projectCtxMock = vi.hoisted(() => ({
  value: {
    project: { id: "proj-active", name: "DC-ALPHA" },
    listProjects: vi.fn(async () => [] as unknown[]),
    activate: vi.fn(async () => {}),
    createProject: vi.fn(),
  } as Record<string, unknown>,
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => projectCtxMock.value,
  useActiveProject: () => ({ id: "proj-active", name: "DC-ALPHA" }),
}));

const saveMock = vi.hoisted(() => ({ value: vi.fn(async () => ({ docRegisterId: "reg" })) }));
vi.mock("@/hooks/useSaveToProject", () => ({
  useSaveToProject: () => ({ save: saveMock.value, isSaving: false, error: null }),
}));

// ── Child render dependencies stubbed; DcConfiguratorStack itself stays REAL ──
vi.mock("@/components/tools/DcRecommendationCards", () => ({
  DcRecommendationCards: () => <div data-testid="dc-recommendation-cards" />,
  DcRequirementPanel: () => <div data-testid="dc-requirement-panel" />,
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

import { CosmicDcSystemConfigurator } from "@/components/tools/CosmicDcSystemConfigurator";

const fetchMock = vi.hoisted(() =>
  vi.fn(async (_url: string, _opts?: RequestInit) => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, result: { project: {} } }),
  })),
);

const CONTINUOUS_ROW = { id: 1, isContinuous: true, powerWatts: 100, durationMinutes: 60 };
const MOMENTARY_ROW = { id: 2, isContinuous: false, powerWatts: 2000, durationMinutes: 1 };

function setLoads(loads: (typeof CONTINUOUS_ROW)[]): void {
  dcStateOverrides.value = { form: { ...formFixture, loads } };
}

function patchBodyFor(idFragment: string): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(([url, opts]) => url.includes(idFragment) && opts?.method === "PATCH");
  expect(call, `no PATCH fetch to a URL containing ${idFragment}`).toBeTruthy();
  return JSON.parse(String(call![1]?.body)) as Record<string, unknown>;
}

/** Click the real stack's "Get recommendations", edit the loads, rerender, save. */
async function recommendEditSave(
  loadsAtRecommend: (typeof CONTINUOUS_ROW)[],
  loadsAtSave: (typeof CONTINUOUS_ROW)[],
): Promise<Record<string, unknown>> {
  setLoads(loadsAtRecommend);
  const { rerender } = render(<CosmicDcSystemConfigurator />);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Get recommendations" }));
  });
  // Non-vacuity: the click reached the hook through the configurator's wrapper.
  expect(runRecommendSpy.value).toHaveBeenCalledTimes(1);

  setLoads(loadsAtSave);
  rerender(<CosmicDcSystemConfigurator />);
  await act(async () => {
    fireEvent.click(screen.getByTestId("dcsc-save-chip"));
  });
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([url, opts]) => url.includes("/api/v1/projects/proj-active") && opts?.method === "PATCH")).toBe(true),
  );
  return patchBodyFor("/api/v1/projects/proj-active").dcSystemResult as Record<string, unknown>;
}

beforeEach(() => {
  dcStateOverrides.value = {};
  runRecommendSpy.value = vi.fn(async (): Promise<void> => {});
  saveMock.value = vi.fn(async () => ({ docRegisterId: "reg" }));
  fetchMock.mockClear();
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(cleanup);

describe("EBATT-765 amendment 2 — the saved momentary flag follows the recommended loads", () => {
  it("case A: should save false when a momentary row is added after recommending without one", async () => {
    const snapshot = await recommendEditSave([CONTINUOUS_ROW], [CONTINUOUS_ROW, MOMENTARY_ROW]);

    expect(snapshot.momentaryLoadPresent).toBe(false);
  });

  it("case B: should save true when the momentary row is removed after recommending with it", async () => {
    const snapshot = await recommendEditSave([CONTINUOUS_ROW, MOMENTARY_ROW], [CONTINUOUS_ROW]);

    expect(snapshot.momentaryLoadPresent).toBe(true);
  });
});
