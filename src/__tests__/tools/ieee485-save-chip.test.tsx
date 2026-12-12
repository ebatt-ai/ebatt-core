// @vitest-environment jsdom
/**
 * EBATT-328 Sprint 3 — IEEE 485 (Cosmic) SaveChip + AttachToProjectModal wiring.
 *
 * Covers the four Sprint-3 acceptance cases (plan §3 Phase 4):
 *   1. No active project → chip reads "Save to project"; clicking opens the
 *      shared AttachToProjectModal.
 *   2. Saved state (autoSave.saved set) → chip reads "Saved to {name} ✓" with a
 *      /projects/{id} link.
 *   3. Active project → clicking the chip saves immediately (autoSave.saveDraft
 *      fires) WITHOUT opening the modal.
 *   4. (R1 guard) No project → click opens modal; clicking a real recent-project
 *      row drives the actual AttachToProjectModal.pick() → onAttached() →
 *      onClose() sequence, and the queued save fires against the RESOLVED project
 *      id — proving the no-project→attach→save path persists (and that onClose can
 *      no longer race/drop the save, the B1 defect this case now guards against).
 *
 * EBATT-540 Sprint 2 (#1127) — restore and Save write-back (spec §5 cases 4-7):
 *   4. The calculator-hydrate stub is controllable per case (mockHydrate); its
 *      default returns the caller's defaults, so the four cases above are unchanged.
 *   5. A saved result on the project is restored once, is not written back or
 *      stage-advanced again (D-6), and is labelled until the object changes (D-8).
 *   6. Aging factor and EODV are set only when hydration returns them (D-2).
 *   7. Save to project PATCHes { ieee485Result } for the active project (D-7);
 *      with no active project the click opens the modal and PATCHes nothing.
 *
 * EBATT-554 Sprint 4 (#1235) — load profile write-back (spec §5 cases 8-12):
 *   8. The Calculate-time write-back passes the rows to buildIEEE485Patch.
 *   9. Save re-files the profile captured at Calculate (D-4).
 *  10. A restored result is re-filed alone, with no profile (D-4).
 *  11. Rows with an idle period show the note (real mapper, not mocked) (D-3).
 *  12. A project backup time sets the default row's duration (#1235 b).
 *
 * Mocking rationale (plan §R2): AttachToProjectModal calls the *throwing*
 * useProjectContext() unconditionally as soon as it is mounted (even closed), so
 * the test mocks @/hooks/useProjectContext non-throwingly. useCalculatorAutoSave
 * is mocked to drive saved/isSaving and spy saveDraft; the @react-pdf/renderer +
 * IEEE485PDFReport dynamic imports are stubbed so generatePDFBlob resolves fast
 * and deterministically reaches autoSave.saveDraft.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { LoadStep } from "../../../generated/types";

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

// Fast, deterministic stand-ins for the lazy PDF pipeline generatePDFBlob pulls
// in — so the draft path reaches autoSave.saveDraft without loading @react-pdf.
vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({
    toBlob: () => Promise.resolve(new Blob(["%PDF-1.7 fake"], { type: "application/pdf" })),
  }),
}));
vi.mock("@/components/tools/IEEE485PDFReport", () => ({
  BatteryReport: () => null,
}));

// ── Calculator-state hook (copied shape from CosmicIEEE485SizingCalculator.test) ──
const mockCalculateCapacity = vi.hoisted(() => vi.fn());
const mockHookOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
// EBATT-540 case 4: per-case hydration result; the default echoes the defaults.
const mockHydrate = vi.hoisted(() => ({
  value: (_p: unknown, d: Record<string, unknown>): Record<string, unknown> => d,
}));
// EBATT-554 Sprint 4: per-case buildIEEE485Patch body; the default is the old {} stub.
const mockBuildPatch = vi.hoisted(() => ({
  value: (_input: Record<string, unknown>): Record<string, unknown> => ({}),
}));
const defaultLoads: LoadStep[] = [
  {
    id: 1,
    type: "dc",
    power: 0,
    current: 10,
    startTime: 0,
    endTime: 1,
    duration: 1,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "",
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
    loads: defaultLoads,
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
    calculateCapacity: mockCalculateCapacity,
    getChartDataURL: vi.fn(),
    generateLoadProfileData: vi.fn(),
    calculateCurrent: vi.fn(),
    ...mockHookOverrides.value,
  }),
}));

// ── Project context (non-throwing so AttachToProjectModal mounts safely) ──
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

// ── Auto-save hook (drives saved/isSaving; spies saveDraft) ──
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

// ── Remaining heavy dependencies stubbed (mirror the sibling full-render test) ──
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
  hydrateIEEE485FromProject: (p: unknown, d: Record<string, unknown>) => mockHydrate.value(p, d),
  buildIEEE485Patch: (input: Record<string, unknown>) => mockBuildPatch.value(input),
}));
vi.mock("@/components/workflow/WorkflowProgressBar", () => ({
  WorkflowProgressBar: () => <div data-testid="workflow-progress-bar" />,
}));
// Keep the create-project sub-modal inert — the create path is out of these cases.
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import { CosmicIEEE485SizingCalculator } from "@/components/tools/CosmicIEEE485SizingCalculator";

// Minimal truthy IEEE 485 result so the result footer (and the chip) render.
const ieee485ResultStub = {
  uncorrectedCellSize: 5.0,
  temperatureFactor: 1.04,
  designMargin: 1.15,
  agingFactor: 1.25,
  requiredCellCapacity: 100,
  cellsInSeries: 1,
  stringCapacity: 100,
  energyCapacity: 4.8,
  periods: [
    {
      periodNumber: 1,
      startTime: 0,
      endTime: 60,
      duration: 60,
      loadAtStart: 10,
      loadAtEnd: 10,
      loadChange: 0,
      timeToEnd: 60,
      Kt: 1.0,
      cellSizeContribution: 5.0,
      cumulativeCellSize: 5.0,
    },
  ],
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

function seedResult(): void {
  mockHookOverrides.value = {
    ieee485Result: ieee485ResultStub,
    calculatedCapacity: 100,
  };
}

beforeEach(() => {
  mockHookOverrides.value = {};
  activeProjectMock.value = null;
  projectCtxMock.value.project = null;
  projectCtxMock.value.listProjects = vi.fn(async () => [] as unknown[]);
  projectCtxMock.value.activate = vi.fn(async () => {});
  autoSaveMock.value.saved = null;
  autoSaveMock.value.isSaving = false;
  autoSaveMock.value.saveDraft = vi.fn();
  // EBATT-540: projectCtxMock.value is shared; keys added by one case must not
  // leak into the next (the EBATT-328 cases run with no patchContext).
  mockHydrate.value = (_p, d) => d;
  mockBuildPatch.value = () => ({});
  delete projectCtxMock.value.patchContext;
  delete projectCtxMock.value.advanceStage;
});

afterEach(cleanup);

describe("IEEE 485 SaveChip — EBATT-328 Sprint 3", () => {
  it("no active project: chip reads 'Save to project' and clicking opens the attach modal", async () => {
    seedResult();
    render(<CosmicIEEE485SizingCalculator />);

    const chip = screen.getByTestId("ieee485-save-chip");
    expect(chip).toHaveTextContent("Save to project");
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(async () => {
      fireEvent.click(chip);
    });

    // The shared AttachToProjectModal is now open (real Modal → portal dialog).
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Save to a project")).toBeInTheDocument();
    // No save fired — the modal was opened instead.
    expect(autoSaveMock.value.saveDraft).not.toHaveBeenCalled();
  });

  it("saved state: chip reads 'Saved to {name} ✓' and links to /projects/{id}", () => {
    seedResult();
    activeProjectMock.value = { id: "proj-1", name: "DC-ALPHA" };
    projectCtxMock.value.project = { id: "proj-1", name: "DC-ALPHA" };
    autoSaveMock.value.saved = { docNumber: "DC-ALPHA-IEEE485-001", revisionLetter: "A" };

    const { container } = render(<CosmicIEEE485SizingCalculator />);

    const chip = screen.getByTestId("ieee485-save-chip");
    expect(chip).toHaveTextContent("Saved to DC-ALPHA ✓");
    const link = container.querySelector('a[href="/projects/proj-1"]');
    expect(link).not.toBeNull();
    expect(link).toHaveTextContent("View in project");
  });

  it("active project: clicking the chip saves immediately without opening the modal", async () => {
    seedResult();
    activeProjectMock.value = { id: "proj-2", name: "DC-BETA" };
    projectCtxMock.value.project = { id: "proj-2", name: "DC-BETA" };

    render(<CosmicIEEE485SizingCalculator />);

    const chip = screen.getByTestId("ieee485-save-chip");
    await act(async () => {
      fireEvent.click(chip);
    });

    // Immediate branch: generatePDFBlob('draft') → autoSave.saveDraft fires.
    await waitFor(() => expect(autoSaveMock.value.saveDraft).toHaveBeenCalledTimes(1));
    // …and the attach modal was NOT opened (this is the active-project path).
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("R1 guard: save fires via the real pick() → onAttached() → onClose() sequence, against the resolved project id", async () => {
    seedResult();
    // One recent project to pick, and an activate() that mirrors the provider
    // flipping the active project — though, by design, the save no longer
    // depends on that re-render (it uses the id resolveAttach threads in).
    projectCtxMock.value.listProjects = vi.fn(async () => [
      { id: "proj-3", name: "DC-GAMMA", projectCode: null },
    ]);
    projectCtxMock.value.activate = vi.fn(async (id: string) => {
      activeProjectMock.value = { id, name: "DC-GAMMA" };
      projectCtxMock.value.project = { id, name: "DC-GAMMA" };
    });

    // No active project at click time.
    render(<CosmicIEEE485SizingCalculator />);

    const chip = screen.getByTestId("ieee485-save-chip");
    await act(async () => {
      fireEvent.click(chip);
    });

    // Modal opened; the save has NOT fired yet (project must be resolved first).
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(autoSaveMock.value.saveDraft).not.toHaveBeenCalled();

    // Drive the REAL attach: click a recent-project row. This runs
    // AttachToProjectModal.pick() → activate() → onAttached(=resolveAttach) →
    // onClose() — the exact sequence the previous effect-based wiring dropped
    // (onClose cleared the intent before the deferred post-attach effect ran).
    const row = await screen.findByTestId("attach-project-row");
    await act(async () => {
      fireEvent.click(row);
    });

    // The queued save fired against the RESOLVED project id (not the stale
    // useActiveProject=null closure) — the flagship no-project→attach→save path.
    await waitFor(() =>
      expect(autoSaveMock.value.saveDraft).toHaveBeenCalledWith(
        expect.anything(),
        "proj-3",
      ),
    );
    expect(autoSaveMock.value.saveDraft).toHaveBeenCalledTimes(1);
  });
});

describe("IEEE 485 restore and Save write-back — EBATT-540 Sprint 2", () => {
  function setActiveProject(id: string, name: string): void {
    activeProjectMock.value = { id, name };
    projectCtxMock.value.project = { id, name };
  }

  function callsWithResult(spy: ReturnType<typeof vi.fn>): unknown[][] {
    return spy.mock.calls.filter(
      ([patch]) => typeof patch === "object" && patch !== null && "ieee485Result" in patch,
    );
  }

  it("5. should restore a saved result once, skip write-back and stage advance, and label it (D-6, D-8)", () => {
    setActiveProject("proj-5", "DC-EPSILON");
    const patchContext = vi.fn(async () => {});
    const advanceStage = vi.fn(async () => {});
    projectCtxMock.value.patchContext = patchContext;
    projectCtxMock.value.advanceStage = advanceStage;
    mockHydrate.value = (_p, d) => ({ ...d, savedResult: ieee485ResultStub });
    const restoreSpy = vi.fn();
    mockHookOverrides.value = {
      ieee485Result: ieee485ResultStub,
      calculatedCapacity: 100,
      restoreResult: restoreSpy,
    };

    const { rerender } = render(<CosmicIEEE485SizingCalculator />);

    expect(restoreSpy).toHaveBeenCalledTimes(1);
    expect(restoreSpy).toHaveBeenCalledWith(ieee485ResultStub);
    expect(patchContext).not.toHaveBeenCalled();
    expect(advanceStage).not.toHaveBeenCalled();
    expect(screen.getByTestId("ieee485-restored-note")).toHaveTextContent(
      "Saved result from DC-EPSILON",
    );

    // 5b: a new result object (a recalculation) removes the label.
    mockHookOverrides.value = {
      ieee485Result: { ...ieee485ResultStub },
      calculatedCapacity: 100,
      restoreResult: restoreSpy,
    };
    rerender(<CosmicIEEE485SizingCalculator />);

    expect(screen.queryByTestId("ieee485-restored-note")).toBeNull();
  });

  it("6. should pre-fill aging factor and EODV only when hydration returns them (D-2)", () => {
    setActiveProject("proj-6", "DC-ZETA");
    const setAgingFactor = vi.fn();
    const setEndOfDischargeVoltage = vi.fn();
    mockHookOverrides.value = { setAgingFactor, setEndOfDischargeVoltage };
    mockHydrate.value = (_p, d) => ({
      ...d,
      agingFactor: "1.25",
      endOfDischargeVoltage: "1.85",
    });

    render(<CosmicIEEE485SizingCalculator />);

    expect(setAgingFactor).toHaveBeenCalledWith("1.25");
    expect(setEndOfDischargeVoltage).toHaveBeenCalledWith("1.85");

    cleanup();
    setAgingFactor.mockClear();
    setEndOfDischargeVoltage.mockClear();
    mockHydrate.value = (_p, d) => d;

    render(<CosmicIEEE485SizingCalculator />);

    expect(setAgingFactor).not.toHaveBeenCalled();
    expect(setEndOfDischargeVoltage).not.toHaveBeenCalled();
  });

  it("7. should PATCH the result onto the active project when Save to project is clicked (D-7)", async () => {
    seedResult();
    setActiveProject("proj-3", "DC-GAMMA");
    const patchContext = vi.fn(async (_patch: unknown) => {});
    projectCtxMock.value.patchContext = patchContext;

    render(<CosmicIEEE485SizingCalculator />);

    // The Calculate-time write-back also calls patchContext on mount (with the
    // stubbed buildIEEE485Patch body {}), so assert on the result-carrying call.
    expect(callsWithResult(patchContext)).toHaveLength(0);

    await act(async () => {
      fireEvent.click(screen.getByTestId("ieee485-save-chip"));
    });

    await waitFor(() =>
      expect(patchContext).toHaveBeenCalledWith({ ieee485Result: ieee485ResultStub }),
    );
    await waitFor(() => expect(autoSaveMock.value.saveDraft).toHaveBeenCalledTimes(1));
  });

  it("7b. should not PATCH the result when no project is active (the click opens the modal)", async () => {
    seedResult();
    const patchContext = vi.fn(async (_patch: unknown) => {});
    projectCtxMock.value.patchContext = patchContext;

    render(<CosmicIEEE485SizingCalculator />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("ieee485-save-chip"));
    });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(callsWithResult(patchContext)).toHaveLength(0);
  });
});

describe("IEEE 485 D8 write-back — EBATT-540 Sprint 3", () => {
  const REQUIREMENTS_BODY_OK = { success: true };
  const REQUIREMENTS_BODY_400 = { success: false, error: { message: "Invalid request body" } };
  let requirementsResponse: { ok: boolean; status: number; body: unknown };
  // Only the requirements route answers; any other request rejects, as a
  // relative-URL fetch does in this environment without the stub.
  const fetchSpy = vi.fn(async (url: string, _init?: RequestInit) => {
    if (!url.endsWith("/requirements")) throw new TypeError(`unexpected fetch ${url}`);
    const { ok, status, body } = requirementsResponse;
    return { ok, status, json: async () => body } as unknown as Response;
  });

  function setActiveProject(id: string, name: string): void {
    activeProjectMock.value = { id, name };
    projectCtxMock.value.project = { id, name };
  }

  function requirementsCalls(): [string, RequestInit][] {
    return (fetchSpy.mock.calls as [string, RequestInit][]).filter(([url]) =>
      url.endsWith("/requirements"),
    );
  }

  beforeEach(() => {
    requirementsResponse = { ok: true, status: 200, body: REQUIREMENTS_BODY_OK };
    fetchSpy.mockClear();
    vi.stubGlobal("fetch", fetchSpy);
    projectCtxMock.value.patchContext = vi.fn(async () => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("S3-7. should POST only the changed aging factor with calculator:ieee485 after a calculation", async () => {
    setActiveProject("proj-8", "DC-ETA");
    mockHookOverrides.value = { agingFactor: "" };
    const { rerender } = render(<CosmicIEEE485SizingCalculator />);

    mockHookOverrides.value = { ieee485Result: ieee485ResultStub, calculatedCapacity: 100, agingFactor: "1.3" };
    rerender(<CosmicIEEE485SizingCalculator />);

    await waitFor(() => expect(requirementsCalls()).toHaveLength(1));
    const [url, init] = requirementsCalls()[0];
    expect(url).toBe("/api/v1/projects/proj-8/requirements");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      values: { agingFactor: 1.3 },
      source: "calculator:ieee485",
    });
    expect(screen.queryByText(/Sizing inputs were not saved/)).toBeNull();
  });

  it("S3-8. should say the sizing inputs were not saved on a 400, and clear it once nothing differs", async () => {
    requirementsResponse = { ok: false, status: 400, body: REQUIREMENTS_BODY_400 };
    setActiveProject("proj-8", "DC-ETA");
    mockHookOverrides.value = { agingFactor: "" };
    const { rerender } = render(<CosmicIEEE485SizingCalculator />);

    mockHookOverrides.value = { ieee485Result: ieee485ResultStub, calculatedCapacity: 100, agingFactor: "1.3" };
    rerender(<CosmicIEEE485SizingCalculator />);

    const line = await screen.findByText(
      "Sizing inputs were not saved to the project: Invalid request body",
    );
    expect(line).toHaveAttribute("role", "alert");
    // The calculation result is still shown alongside the failure.
    expect(screen.getByTestId("ieee485-save-chip")).toBeInTheDocument();

    // A new result with the input reverted to the opened value sends nothing
    // and no longer claims an unsaved change.
    mockHookOverrides.value = { ieee485Result: { ...ieee485ResultStub }, calculatedCapacity: 100, agingFactor: "" };
    rerender(<CosmicIEEE485SizingCalculator />);

    await waitFor(() => expect(screen.queryByText(/Sizing inputs were not saved/)).toBeNull());
    expect(requirementsCalls()).toHaveLength(1);
  });

  it("S3-9. should send no requirements write when no D8 input changed", async () => {
    seedResult();
    setActiveProject("proj-9", "DC-THETA");
    const patchContext = vi.fn(async (_patch: unknown) => {});
    projectCtxMock.value.patchContext = patchContext;

    render(<CosmicIEEE485SizingCalculator />);

    // The calculate-time write-back ran, so the D8 code path was reached.
    await waitFor(() => expect(patchContext).toHaveBeenCalled());
    expect(requirementsCalls()).toHaveLength(0);
  });

  it("S3-10. should send no requirements write for a restored result (D-6)", async () => {
    setActiveProject("proj-10", "DC-IOTA");
    const patchContext = vi.fn(async (_patch: unknown) => {});
    projectCtxMock.value.patchContext = patchContext;
    // The project holds aging 1.25; the form reads 1.3, so a write-back that
    // ignored D-6 would POST agingFactor 1.3 here.
    mockHydrate.value = (_p, d) => ({ ...d, agingFactor: "1.25", savedResult: ieee485ResultStub });
    mockHookOverrides.value = {
      ieee485Result: ieee485ResultStub,
      calculatedCapacity: 100,
      restoreResult: vi.fn(),
      setAgingFactor: vi.fn(),
      agingFactor: "1.3",
    };

    render(<CosmicIEEE485SizingCalculator />);

    await act(async () => {});
    expect(patchContext).not.toHaveBeenCalled();
    expect(requirementsCalls()).toHaveLength(0);
  });
});

describe("IEEE 485 load profile write-back — EBATT-554 Sprint 4", () => {
  const PROFILE = { presetId: null, steps: [{ durationMinutes: 60, loadKw: 5, label: "Main" }] };

  function setActiveProject(id: string, name: string): void {
    activeProjectMock.value = { id, name };
    projectCtxMock.value.project = { id, name };
  }

  function row(id: number, power: number, startTime: number, endTime: number): LoadStep {
    return {
      id,
      type: "dc",
      power,
      current: 0,
      startTime,
      endTime,
      duration: endTime - startTime,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: `Load ${id}`,
    };
  }

  it("8. should pass the rows the result was sized from to buildIEEE485Patch", async () => {
    seedResult();
    setActiveProject("proj-554", "DC-LP");
    const patchContext = vi.fn(async (_patch: unknown) => {});
    projectCtxMock.value.patchContext = patchContext;
    const buildPatch = vi.fn((_input: Record<string, unknown>) => ({}));
    mockBuildPatch.value = buildPatch;

    render(<CosmicIEEE485SizingCalculator />);

    await waitFor(() => expect(patchContext).toHaveBeenCalled());
    expect(buildPatch).toHaveBeenCalledWith(expect.objectContaining({ loads: defaultLoads }));
  });

  it("9. should re-file the profile captured at Calculate when Save to project is clicked (D-4)", async () => {
    seedResult();
    setActiveProject("proj-554", "DC-LP");
    const patchContext = vi.fn(async (_patch: unknown) => {});
    projectCtxMock.value.patchContext = patchContext;
    mockBuildPatch.value = () => ({ loadProfile: PROFILE });

    render(<CosmicIEEE485SizingCalculator />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("ieee485-save-chip"));
    });

    await waitFor(() =>
      expect(patchContext).toHaveBeenCalledWith({ ieee485Result: ieee485ResultStub, loadProfile: PROFILE }),
    );
  });

  it("10. should re-file a restored result alone, without a load profile (D-4)", async () => {
    setActiveProject("proj-554", "DC-LP");
    const patchContext = vi.fn(async (_patch: unknown) => {});
    projectCtxMock.value.patchContext = patchContext;
    const buildPatch = vi.fn((_input: Record<string, unknown>) => ({ loadProfile: PROFILE }));
    mockBuildPatch.value = buildPatch;
    mockHydrate.value = (_p, d) => ({ ...d, savedResult: ieee485ResultStub });
    mockHookOverrides.value = {
      ieee485Result: ieee485ResultStub,
      calculatedCapacity: 100,
      restoreResult: vi.fn(),
    };

    render(<CosmicIEEE485SizingCalculator />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("ieee485-save-chip"));
    });

    await waitFor(() =>
      expect(patchContext).toHaveBeenCalledWith({ ieee485Result: ieee485ResultStub }),
    );
    expect(patchContext).toHaveBeenCalledTimes(1);
    expect(buildPatch).not.toHaveBeenCalled();
  });

  it("11. should say the load profile was not saved when the rows leave an idle period (D-3)", async () => {
    setActiveProject("proj-554", "DC-LP");
    projectCtxMock.value.patchContext = vi.fn(async () => {});
    mockHookOverrides.value = {
      ieee485Result: ieee485ResultStub,
      calculatedCapacity: 100,
      loads: [row(1, 5, 0, 60), row(2, 5, 120, 180)],
    };

    render(<CosmicIEEE485SizingCalculator />);

    const note = await screen.findByTestId("ieee485-load-profile-note");
    expect(note).toHaveTextContent("no load runs from 60 to 120 min");
    expect(note).not.toHaveAttribute("role", "alert");
  });

  it("11b. should show no load profile note when the rows map to project steps", async () => {
    setActiveProject("proj-554", "DC-LP");
    const patchContext = vi.fn(async (_patch: unknown) => {});
    projectCtxMock.value.patchContext = patchContext;
    mockHookOverrides.value = {
      ieee485Result: ieee485ResultStub,
      calculatedCapacity: 100,
      loads: [row(1, 5, 0, 60)],
    };

    render(<CosmicIEEE485SizingCalculator />);

    await waitFor(() => expect(patchContext).toHaveBeenCalled());
    expect(screen.queryByTestId("ieee485-load-profile-note")).toBeNull();
  });

  it("12. should run the default row for the project's backup time when it holds no steps (#1235 b)", () => {
    setActiveProject("proj-554", "DC-LP");
    const setLoads = vi.fn();
    mockHookOverrides.value = { setLoads };
    mockHydrate.value = (_p, d) => ({ ...d, defaultLoadMinutes: 480 });

    render(<CosmicIEEE485SizingCalculator />);

    const updaters = setLoads.mock.calls.map(([arg]) => arg).filter((arg) => typeof arg === "function");
    expect(updaters).toHaveLength(1);
    const updater = updaters[0] as (prev: LoadStep[]) => LoadStep[];
    expect(updater(defaultLoads)).toEqual([{ ...defaultLoads[0], endTime: 480, duration: 480 }]);
    const twoRows = [row(1, 5, 0, 60), row(2, 5, 60, 120)];
    expect(updater(twoRows)).toBe(twoRows);
  });

  it("12b. should leave the default row alone when hydration returns no backup time", () => {
    setActiveProject("proj-554", "DC-LP");
    const setLoads = vi.fn();
    mockHookOverrides.value = { setLoads };

    render(<CosmicIEEE485SizingCalculator />);

    expect(setLoads.mock.calls.some(([arg]) => typeof arg === "function")).toBe(false);
  });
});
