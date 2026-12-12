// @vitest-environment jsdom
/**
 * EBATT-335 Sprint 3 — Add Charger (DCSC) wiring on the IEEE 485 results footer.
 *
 * Covers the five Sprint-3 acceptance cases (spec §5 Sprint 3 / plan Phase 3):
 *   1. ieee485Result === null → the Add Charger button is absent; with a result
 *      it renders.
 *   2. Clicking Add Charger mounts the drawer (role="dialog") prefilled with a
 *      continuous load row at the derived standing-load watts + backup minutes.
 *   3. In the drawer, Get recommendations (mocked /recommend 2xx) reaches the
 *      recommendation state; Accept & save charger calls useSaveToProject.save
 *      with docType 'DCSC_REPORT'/status 'S0' and issues a PATCH
 *      /api/v1/projects/{id} whose body has stage 3 and no stageStatuses.
 *   4. After accept the drawer closes and the results chip shows the charger
 *      rating (Math.ceil of optimumChargerContinuousRatingA).
 *   5. With pcProject === null the drawer shows the "Set an active project"
 *      note and save is NOT called (negative-effect assertion).
 *
 * Mocking rationale (plan R3): the REAL useDcSystemSave + AddChargerPanel +
 * useDcConfiguratorState run end-to-end; only the leaf boundaries are stubbed —
 * useAuthCheck (authenticated, so the drawer's recommend gate opens),
 * useSaveToProject (the doc-register write), @react-pdf/renderer +
 * DcSystemConfigReportPDF (react-pdf does not render in jsdom), and a
 * URL-aware global.fetch for /recommend, /calculate, and the project PATCH.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  act,
  waitFor,
  within,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { LoadStep } from "../../../../generated/types";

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
// dynamically imports so the accept path reaches useSaveToProject.save.
vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({
    toBlob: () =>
      Promise.resolve(new Blob(["%PDF-1.7 fake"], { type: "application/pdf" })),
  }),
}));
vi.mock("@/components/tools/IEEE485PDFReport", () => ({
  BatteryReport: () => null,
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

// ── Save-to-project boundary (shared by the parent H2Vent path AND the drawer's
//    useDcSystemSave). Stable object identity so useDcSystemSave's useCallback
//    dep [save] is stable within a test. ──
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

// ── Calculator-state hook (shape copied from ieee485-save-chip.test) ──
const mockHookOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
// One full-duty-cycle-span load step at 2 kW → standing load 2000 W, 60 min span.
const fullSpanLoads: LoadStep[] = [
  {
    id: 1,
    type: "dc",
    power: 2,
    current: 41.67,
    startTime: 0,
    endTime: 60,
    duration: 60,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "Main DC Load",
  },
];

vi.mock("@/hooks/useIEEE485CalculatorState", () => ({
  useIEEE485CalculatorState: () => ({
    batteryType: "vrla",
    industry: "dataCenter",
    systemVoltage: "48",
    temperature: "25",
    designMargin: "1.15",
    selectedBattery: null,
    selectedBatteryDischargeRates: null,
    showBatteryPicker: false,
    showDischargeRates: false,
    selectionResult: null,
    selectionLoading: false,
    selectionError: null,
    loads: fullSpanLoads,
    calculatedCapacity: null,
    calculationDetails: null,
    warnings: [],
    ieee485Result: null,
    isCalculating: false,
    expandedSections: new Set<string>(),
    chartDataUrl: null,
    isClient: true,
    isChartMounted: false,
    setBatteryType: vi.fn(),
    setIndustry: vi.fn(),
    setSystemVoltage: vi.fn(),
    setTemperature: vi.fn(),
    setDesignMargin: vi.fn(),
    setLoads: vi.fn(),
    setShowBatteryPicker: vi.fn(),
    setShowDischargeRates: vi.fn(),
    isAuthenticatedRef: { current: false },
    designMarginError: null,
    availableVoltages: [48, 110, 220],
    chartData: [],
    toggleSection: vi.fn(),
    handleBatterySelected: vi.fn(),
    handleCatalogBatterySelected: vi.fn(),
    handleClearBattery: vi.fn(),
    handleFindBestBattery: vi.fn(),
    addLoad: vi.fn(),
    removeLoad: vi.fn(),
    updateLoad: vi.fn(),
    handleVoltageChange: vi.fn(),
    calculateCapacity: vi.fn(),
    getChartDataURL: vi.fn(),
    generateLoadProfileData: vi.fn(),
    calculateCurrent: vi.fn(),
    ...mockHookOverrides.value,
  }),
}));

// ── Project context (non-throwing so AttachToProjectModal mounts safely) ──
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
  useActiveProject: () => (projectCtxMock.value.project as unknown) ?? null,
}));

// ── Auto-save hook (drives the parent SaveChip) ──
const autoSaveMock = vi.hoisted(() => ({
  value: {
    saved: null as null | { docNumber: string; revisionLetter: string },
    isSaving: false,
    banner: null as unknown,
    saveDraft: vi.fn(),
    saveProUpgrade: vi.fn(),
  },
}));
vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => autoSaveMock.value,
  predictNextRevisionLetter: () => "B",
}));

// ── Remaining heavy parent dependencies stubbed (mirror the sibling test) ──
vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));
vi.mock("@/hooks/useAuthenticatedPDFDownload", () => ({
  useAuthenticatedPDFDownload: () => ({
    authentication: { isAuthenticated: false, user: null },
    credits: { balance: 0, loading: false, error: null },
    isGenerating: false,
    error: null,
    showTierSelection: false,
    availableTiers: [],
    selectedTier: null,
    initiateDownload: vi.fn(),
    selectTier: vi.fn(),
    confirmDownload: vi.fn(),
    handleAuthenticationRequired: vi.fn(),
    closeTierSelection: vi.fn(),
  }),
}));
vi.mock("@/hooks/useRequestQuote", () => ({
  useRequestQuote: () => ({ requestQuote: vi.fn(), isLoading: false, error: null }),
  buildIEEE485QuoteTitle: () => "Quote",
  serializeIEEE485SourceData: () => "{}",
}));
vi.mock("@/components/batteries/BatteryPickerModal", () => ({
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="battery-picker-modal-open" /> : null,
}));
vi.mock("@/components/batteries/BatterySelectionResults", () => ({
  default: () => <div data-testid="battery-selection-results" />,
}));
vi.mock("@/components/expert/AskAnExpertModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="ask-expert-modal-open" /> : null,
}));
vi.mock("@/components/tools/LeadCaptureForm", () => ({
  LeadCaptureForm: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="lead-capture-form-open" /> : null,
}));
vi.mock("@/components/tools/TierSelectionModal", () => ({
  TierSelectionModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="tier-selection-modal" /> : null,
}));
vi.mock("@/components/wizard/NextStepCard", () => ({
  default: () => <div data-testid="next-step-card" />,
}));
vi.mock("@/lib/wizard/recommendations", () => ({
  getNextStepFor: () => ({
    recommendedNext: { label: "Next Step", href: "/next", icon: null, intent: null },
    alsoOption: undefined,
  }),
}));
vi.mock("@/lib/project-workflow/calculator-bridge", () => ({
  mapWorkflowToIEEE485Inputs: () => null,
}));
vi.mock("@/lib/project-context/calculator-hydrate", () => ({
  hydrateIEEE485FromProject: (_p: unknown, defaults: Record<string, string>) => defaults,
  buildIEEE485Patch: () => ({}),
}));
vi.mock("@/components/workflow/WorkflowProgressBar", () => ({
  WorkflowProgressBar: () => <div data-testid="workflow-progress-bar" />,
}));
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import { CosmicIEEE485SizingCalculator } from "@/components/tools/CosmicIEEE485SizingCalculator";

// Minimal truthy IEEE 485 result so the results footer renders; requiredCellCapacity
// is the only field the prefill reads.
const ieee485ResultStub = {
  uncorrectedCellSize: 5.0,
  temperatureFactor: 1.04,
  designMargin: 1.15,
  agingFactor: 1.25,
  requiredCellCapacity: 100,
  cellsInSeries: 1,
  stringCapacity: 100,
  energyCapacity: 4.8,
  periods: [],
  worstCasePeriod: 1,
  maxCumulativeCellSize: 5.0,
  warnings: [],
  complianceNotes: [],
  totalDurationHours: 1,
  peakCurrent: 10,
  avgCurrent: 10,
  peakToAverageRatio: 1.0,
  worstCaseKt: 1.0,
  effectiveEfficiency: 0.95,
  tempMarginAdjustment: 1.0,
};

// A DcSystemNumericOutputs requirement; optimumChargerContinuousRatingA drives
// the chip (Math.ceil(42.4) === 43).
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

// candidateCount 0 → DcRecommendationCards renders its safe empty state; the
// accept path only reads requirement + the (null) cheapest/smallest, so this
// avoids forging a full catalog payload (matches the ebatt-330 harness idiom).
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

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: ok ? "OK" : "ERR",
    json: async () => body,
  } as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;

function installFetch(): void {
  fetchMock = vi.fn(async (input: unknown, init?: { method?: string }) => {
    const url = String(input);
    if (url.includes("/api/v1/dc-systems/recommend")) {
      return jsonResponse({ success: true, result: recommendResultStub });
    }
    if (url.includes("/api/v1/dc-systems/calculate")) {
      return jsonResponse({ success: true, result: requirementStub });
    }
    if (url.includes("/api/v1/projects/") && init?.method === "PATCH") {
      return jsonResponse({ success: true, result: {} });
    }
    return jsonResponse({ success: true });
  });
  global.fetch = fetchMock as unknown as typeof fetch;
}

function seedResult(): void {
  mockHookOverrides.value = {
    ieee485Result: ieee485ResultStub,
    calculatedCapacity: 100,
  };
}

beforeEach(() => {
  mockHookOverrides.value = {};
  projectCtxMock.value.project = null;
  projectCtxMock.value.listProjects = vi.fn(async () => [] as unknown[]);
  projectCtxMock.value.activate = vi.fn(async () => {});
  autoSaveMock.value.saved = null;
  autoSaveMock.value.isSaving = false;
  autoSaveMock.value.saveDraft = vi.fn();
  saveToProjectMock.save = vi.fn().mockResolvedValue({
    docRegisterId: "reg-1",
    docVersionId: "v1",
    revisionLetter: "A",
    docNumber: "DOC-1",
    sha256: "abc",
    createdAt: "2026-01-01T00:00:00Z",
  });
  installFetch();
});

afterEach(cleanup);

/** Open the drawer after a sizing result has rendered. Returns the dialog. */
async function openDrawer(): Promise<HTMLElement> {
  const addBtn = screen.getByRole("button", { name: "Add Charger" });
  await act(async () => {
    fireEvent.click(addBtn);
  });
  return screen.findByRole("dialog");
}

describe("Add Charger wiring — EBATT-335 Sprint 3", () => {
  it("gates the Add Charger button on a sizing result", () => {
    // No result → the whole results footer (and the button) is absent.
    render(<CosmicIEEE485SizingCalculator />);
    expect(
      screen.queryByRole("button", { name: "Add Charger" }),
    ).toBeNull();
    cleanup();

    // With a result → the button renders.
    seedResult();
    render(<CosmicIEEE485SizingCalculator />);
    expect(
      screen.getByRole("button", { name: "Add Charger" }),
    ).toBeInTheDocument();
  });

  it("recharge toggles have a 24×24 minimum hit area (#239 D3)", () => {
    seedResult();
    render(<CosmicIEEE485SizingCalculator />);
    const tokens = (el: HTMLElement): string[] =>
      (el.className ?? "").split(/\s+/).filter(Boolean);
    const c10 = screen.getByRole("button", { name: "C/10" });
    const c5 = screen.getByRole("button", { name: "C/5" });
    for (const toggle of [c10, c5]) {
      const t = tokens(toggle);
      expect(t).toContain("min-w-6");
      expect(t).toContain("min-h-6");
      expect(t).toContain("-my-1");
    }
    // The selected-state styling survives the extra classes.
    expect(tokens(c10)).toContain("font-semibold");
    expect(tokens(c5)).not.toContain("font-semibold");
  });

  it("opens the drawer prefilled with the derived continuous load row", async () => {
    seedResult();
    projectCtxMock.value.project = { id: "proj-1", name: "DC-ALPHA" };
    render(<CosmicIEEE485SizingCalculator />);

    const dialog = await openDrawer();
    // The prefilled continuous row carries the derived standing-load watts
    // (2 kW → 2000 W) and the backup-span minutes (60) — asserts the prefill
    // reached the DOM, not a blank drawer.
    expect(
      within(dialog).getByRole("row", { name: /continuous, 2000 watts, 60 minutes/i }),
    ).toBeInTheDocument();
    // IEEE 485 required capacity reference line is shown (100 Ah).
    expect(within(dialog).getByText(/100 Ah/)).toBeInTheDocument();
  });

  it("accept path: save(DCSC_REPORT/S0) + stage-3 PATCH", async () => {
    seedResult();
    projectCtxMock.value.project = { id: "proj-2", name: "DC-BETA" };
    render(<CosmicIEEE485SizingCalculator />);

    const dialog = await openDrawer();

    // Get recommendations → the recommend flow resolves and the cards region
    // renders (candidateCount 0 → the safe empty state).
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Get recommendations" }));
    });
    await within(dialog).findByText(/No catalog system meets this requirement/i);

    // Accept & save charger → real useDcSystemSave runs.
    const acceptBtn = await within(dialog).findByRole("button", {
      name: "Accept & save charger",
    });
    await act(async () => {
      fireEvent.click(acceptBtn);
    });

    await waitFor(() =>
      expect(saveToProjectMock.save).toHaveBeenCalledTimes(1),
    );
    expect(saveToProjectMock.save).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "proj-2",
        docType: "DCSC_REPORT",
        status: "S0",
      }),
    );

    // The stage-3 PATCH fired without stageStatuses.
    const patchCall = fetchMock.mock.calls.find(
      (call) =>
        String(call[0]).includes("/api/v1/projects/") &&
        (call[1] as { method?: string } | undefined)?.method === "PATCH",
    );
    expect(patchCall).toBeDefined();
    const patchBody = JSON.parse((patchCall![1] as { body: string }).body);
    expect(patchBody.stage).toBe(3);
    expect(patchBody).not.toHaveProperty("stageStatuses");
    expect(patchBody.dcSystemResult).toBeDefined();
  });

  it("after accept the drawer closes and the results chip shows the charger rating", async () => {
    seedResult();
    projectCtxMock.value.project = { id: "proj-3", name: "DC-GAMMA" };
    render(<CosmicIEEE485SizingCalculator />);

    const dialog = await openDrawer();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Get recommendations" }));
    });
    const acceptBtn = await within(dialog).findByRole("button", {
      name: "Accept & save charger",
    });
    await act(async () => {
      fireEvent.click(acceptBtn);
    });

    // Drawer closed, chip shows Math.ceil(42.4) = 43 A.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText(/Charger sized: 43 A/)).toBeInTheDocument();
  });

  it("no active project: the drawer shows the set-project note and save is not called", async () => {
    seedResult();
    projectCtxMock.value.project = null; // no active project
    render(<CosmicIEEE485SizingCalculator />);

    const dialog = await openDrawer();
    expect(
      within(dialog).getByText("Set an active project to save this charger."),
    ).toBeInTheDocument();
    // No accept button is rendered on the no-project branch.
    expect(
      within(dialog).queryByRole("button", { name: "Accept & save charger" }),
    ).toBeNull();
    expect(saveToProjectMock.save).not.toHaveBeenCalled();
  });
});
