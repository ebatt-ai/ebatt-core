// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  render as rtlRender,
  screen,
  fireEvent,
  cleanup,
  within,
  type RenderOptions,
  type RenderResult,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { LoadStep } from "../../../generated/types";
import { ToastProvider } from "@/components/ui/ToastProvider";

// EBATT-498 Sprint 1: the result branch statically mounts AttachToProjectModal,
// which statically mounts ProjectCreateModal — and that modal now calls
// useToast(), which throws outside a provider (ToastProvider.tsx:54). Production
// always has one: src/app/layout.tsx:123 wraps the whole app in
// ToastProviderClient. So the suite wraps its renders the same way production
// composes them, rather than stubbing the hook. Same reasoning as the
// useProjectContext mock below.
function render(ui: React.ReactElement, options?: RenderOptions): RenderResult {
  return rtlRender(<ToastProvider>{ui}</ToastProvider>, options);
}

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(), replace: vi.fn(), refresh: vi.fn(),
    back: vi.fn(), forward: vi.fn(), prefetch: vi.fn(),
  }),
}));

const mockUpdateLoad = vi.hoisted(() => vi.fn());
const mockAddLoad = vi.hoisted(() => vi.fn());
const mockRemoveLoad = vi.hoisted(() => vi.fn());
const mockHookOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
// EBATT-411 Sprint 1: unlike the acload suite this auth mock is overridable —
// Sprint 2's "Find Best Battery" button is gated on
// `authentication.isAuthenticated`, so the hook here has to be steerable.
const mockAuthOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

const defaultLoad: LoadStep = {
  id: 1, type: "dc", power: 0, current: 0,
  startTime: 0, endTime: 1, duration: 1,
  powerFactor: 1, inverterEfficiency: 1, description: "",
};

vi.mock("@/hooks/useIEEE485CalculatorState", () => ({
  useIEEE485CalculatorState: () => ({
    batteryType: "vrla", industry: "dataCenter",
    systemVoltage: "48", temperature: "25", designMargin: "1.15",
    selectedBattery: null, selectedBatteryDischargeRates: null,
    showBatteryPicker: false, showDischargeRates: false,
    selectionResult: null, selectionLoading: false, selectionError: null,
    loads: [defaultLoad],
    calculatedCapacity: null, calculationDetails: null,
    warnings: [], ieee485Result: null, isCalculating: false,
    expandedSections: new Set<string>(),
    chartDataUrl: null, isClient: true, isChartMounted: false,
    setBatteryType: vi.fn(), setIndustry: vi.fn(), setSystemVoltage: vi.fn(),
    setTemperature: vi.fn(), setDesignMargin: vi.fn(), setLoads: vi.fn(),
    setShowBatteryPicker: vi.fn(), setShowDischargeRates: vi.fn(),
    isAuthenticatedRef: { current: false },
    designMarginError: null, availableVoltages: [48, 110, 220], chartData: [],
    toggleSection: vi.fn(), handleBatterySelected: vi.fn(),
    handleCatalogBatterySelected: vi.fn(), handleClearBattery: vi.fn(),
    handleFindBestBattery: vi.fn(),
    addLoad: mockAddLoad, removeLoad: mockRemoveLoad, updateLoad: mockUpdateLoad,
    handleVoltageChange: vi.fn(), calculateCapacity: vi.fn(),
    getChartDataURL: vi.fn(), generateLoadProfileData: vi.fn(),
    calculateCurrent: vi.fn(),
    ...mockHookOverrides.value,
  }),
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));
// EBATT-411 Sprint 2: Sprint 1 inherited the acload suite's throwing stub, which was
// safe only because every Sprint 1 case rendered with `ieee485Result: null`. Sprint 2's
// cases enter the result branch, which statically mounts `AttachToProjectModal`
// (CosmicIEEE485SizingCalculator.tsx:941); that component calls `useProjectContext()`
// unconditionally (AttachToProjectModal.tsx:46), so a throwing stub crashes the render.
// Shape copied from the sibling suite that already renders this branch,
// cosmic-ieee485-deliverables.test.tsx:95-102. `useActiveProject` still returns null,
// so the project-gated SLD-save mount stays unrendered as before.
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: null,
    patchContext: vi.fn(),
    advanceStage: vi.fn(),
    listProjects: async () => [],
    activate: async () => {},
  }),
  useActiveProject: () => null,
}));
vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => ({ saved: null, banner: null, saveDraft: vi.fn(), saveProUpgrade: vi.fn() }),
  predictNextRevisionLetter: () => "B",
}));
vi.mock("@/hooks/useAuthenticatedPDFDownload", () => ({
  useAuthenticatedPDFDownload: () => ({
    authentication: { isAuthenticated: false, user: null, ...mockAuthOverrides.value },
    credits: { balance: 0, loading: false, error: null },
    isGenerating: false, error: null, showTierSelection: false,
    availableTiers: [], selectedTier: null,
    initiateDownload: vi.fn(), selectTier: vi.fn(), confirmDownload: vi.fn(),
    handleAuthenticationRequired: vi.fn(), closeTierSelection: vi.fn(),
  }),
}));
vi.mock("@/hooks/useRequestQuote", () => ({
  useRequestQuote: () => ({ requestQuote: vi.fn(), isLoading: false, error: null }),
  buildIEEE485QuoteTitle: () => "Quote",
  serializeIEEE485SourceData: () => "{}",
}));
vi.mock("@/components/batteries/BatteryPickerModal", () => ({
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="battery-picker-modal-open">PICKER OPEN</div> : null,
}));
vi.mock("@/lib/project-workflow/calculator-bridge", () => ({
  mapWorkflowToIEEE485Inputs: vi.fn(() => null),
}));
vi.mock("@/lib/project-context/calculator-hydrate", () => ({
  hydrateIEEE485FromProject: (_p: unknown, defaults: Record<string, string>) => defaults,
  buildIEEE485Patch: () => ({}),
}));
vi.mock("@/components/workflow/WorkflowProgressBar", () => ({
  WorkflowProgressBar: () => <div data-testid="workflow-progress-bar" />,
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
  default: ({ projectId }: { projectId: string }) =>
    <div data-testid="next-step-card" data-project-id={projectId} />,
}));
vi.mock("@/lib/wizard/recommendations", () => ({
  getNextStepFor: () => ({
    recommendedNext: { label: "Next Step", href: "/next", icon: null, intent: null },
    alsoOption: undefined,
  }),
}));

// EBATT-411 Sprint 2: Sprint 1's cases all ran with `ieee485Result: null`, so this
// file had never entered the result branch. Sprint 2's cases set it non-null, which
// mounts EBATT-410's deliverables — each of those modules imports @react-pdf/renderer
// at module scope. Stubbed here for the same reason as
// cosmic-ieee485-deliverables.test.tsx:142-153: the gate, not the PDF, is under test.
vi.mock("@/components/tools/IEEE485ComplianceCertDownload", () => ({
  // EBATT-424 Sprint 2: kept byte-identical to the sibling stub in
  // cosmic-ieee485-deliverables.test.tsx — one stub of one component should not
  // answer to two names. Nothing queries this id; it exists so the mount is
  // observable.
  default: () => <div data-testid="ieee485-calculation-record-button" />,
}));
vi.mock("@/components/tools/SingleLineDiagramDownload", () => ({
  default: () => <div data-testid="ieee485-sld-download-button" />,
}));
// Named export, matching the `.then((m) => m.SLDSaveButton)` form the mount uses.
vi.mock("@/components/tools/SLDSaveButton", () => ({
  SLDSaveButton: () => <div data-testid="ieee485-sld-save-button" />,
}));

import { CosmicIEEE485SizingCalculator } from "@/components/tools/CosmicIEEE485SizingCalculator";

// Copied verbatim from cosmic-ieee485-deliverables.test.tsx:157-172 rather than
// hand-rolled: the component reads `requiredCellCapacity` in an effect and renders
// period tables from `periods[]`, so a partial stub crashes the result branch.
const ieee485ResultStub = {
  uncorrectedCellSize: 5.0,
  temperatureFactor: 1.04,
  designMargin: 1.15,
  agingFactor: 1.25,
  requiredCellCapacity: 100,
  cellsInSeries: 1,
  stringCapacity: 100,
  energyCapacity: 4.8,
  periods: [{ periodNumber: 1, startTime: 0, endTime: 60, duration: 60, loadAtStart: 10, loadAtEnd: 10, loadChange: 0, timeToEnd: 60, Kt: 1.0, cellSizeContribution: 5.0, cumulativeCellSize: 5.0 }],
  worstCasePeriod: 1,
  maxCumulativeCellSize: 5.0,
  warnings: [], complianceNotes: [],
  totalDurationHours: 1, peakCurrent: 10, avgCurrent: 10,
  peakToAverageRatio: 1.0, worstCaseKt: 1.0, effectiveEfficiency: 0.95,
  tempMarginAdjustment: 1.0,
};

const AUTHED = { isAuthenticated: true, user: { id: "u1", email: "a@b.c" } };
const FIND_BEST_BATTERY_LABEL = "Find Best Battery for This Requirement";

afterEach(cleanup);

describe("CosmicIEEE485SizingCalculator — P04 restorations (EBATT-411 Sprint 1)", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
    mockAuthOverrides.value = {};
    mockUpdateLoad.mockClear();
    mockAddLoad.mockClear();
    mockRemoveLoad.mockClear();
  });

  it("renders a per-load Description input seeded from load state", () => {
    // The copied `defaultLoad` uses description: "" (unlike the hook's real seed
    // at useIEEE485CalculatorState.ts:156), so set it explicitly here.
    mockHookOverrides.value = {
      loads: [{ ...defaultLoad, description: "Main DC Load" }],
    };
    render(<CosmicIEEE485SizingCalculator />);

    expect(screen.getByLabelText("Description")).toHaveValue("Main DC Load");
  });

  it("writes typed descriptions back through updateLoad", () => {
    render(<CosmicIEEE485SizingCalculator />);

    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Rectifier bank A" },
    });

    expect(mockUpdateLoad).toHaveBeenCalledWith(1, "description", "Rectifier bank A");
  });

  it("renders the duration / current / energy readout for a load", () => {
    mockHookOverrides.value = {
      loads: [{ ...defaultLoad, power: 10, current: 208.33, duration: 60 }],
    };
    render(<CosmicIEEE485SizingCalculator />);

    const readout = within(screen.getByTestId("load-readout-1"));
    expect(readout.getByText("Duration: 60 min")).toBeInTheDocument();
    expect(readout.getByText("Current: 208.3 A")).toBeInTheDocument();
    expect(readout.getByText("Energy: 10.00 kWh")).toBeInTheDocument();
  });

  it("derives the readout from load state rather than rendering fixed text", () => {
    mockHookOverrides.value = {
      loads: [{ ...defaultLoad, power: 2.4, current: 50, duration: 480 }],
    };
    render(<CosmicIEEE485SizingCalculator />);

    const readout = within(screen.getByTestId("load-readout-1"));
    expect(readout.getByText("Duration: 480 min")).toBeInTheDocument();
    expect(readout.getByText("Current: 50.0 A")).toBeInTheDocument();
    expect(readout.getByText("Energy: 19.20 kWh")).toBeInTheDocument();
  });

  it("renders one Description input and one readout per load row", () => {
    mockHookOverrides.value = {
      loads: [
        { ...defaultLoad, id: 1 },
        { ...defaultLoad, id: 2 },
      ],
    };
    render(<CosmicIEEE485SizingCalculator />);

    expect(screen.getAllByTestId(/^load-readout-/)).toHaveLength(2);
    expect(screen.getAllByLabelText("Description")).toHaveLength(2);
  });
});

describe("CosmicIEEE485SizingCalculator — Find Best Battery action (EBATT-411 Sprint 2)", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
    mockAuthOverrides.value = {};
    mockUpdateLoad.mockClear();
  });

  const findButton = () =>
    screen.queryByRole("button", { name: /Find Best Battery/i });

  it("does not render the button before a calculation (default state)", () => {
    render(<CosmicIEEE485SizingCalculator />);

    // `handleFindBestBattery` early-returns on !ieee485Result
    // (useIEEE485CalculatorState.ts:486), so a button here would do nothing.
    expect(findButton()).toBeNull();
  });

  it("does not render the button for an anonymous user with a result", () => {
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub };
    mockAuthOverrides.value = { isAuthenticated: false };
    render(<CosmicIEEE485SizingCalculator />);

    // POST /api/v1/batteries/select 401s when anonymous (route.ts:34-40).
    expect(findButton()).toBeNull();
  });

  it("renders the button with Legacy's exact label once authenticated with a result", () => {
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub };
    mockAuthOverrides.value = AUTHED;
    render(<CosmicIEEE485SizingCalculator />);

    const button = findButton();
    expect(button).toBeInTheDocument();
    // Byte-identical to LegacyIEEE485SizingCalculator.tsx:1387 — P06's parity
    // guard compares the two variants on this string.
    expect(button).toHaveTextContent(FIND_BEST_BATTERY_LABEL);
  });

  it("calls handleFindBestBattery exactly once when clicked", () => {
    const handleFindBestBattery = vi.fn();
    mockHookOverrides.value = {
      ieee485Result: ieee485ResultStub,
      handleFindBestBattery,
    };
    mockAuthOverrides.value = AUTHED;
    render(<CosmicIEEE485SizingCalculator />);

    fireEvent.click(findButton() as HTMLElement);

    expect(handleFindBestBattery).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a selection result is present", { selectionResult: {} }],
    ["a selection is in flight", { selectionLoading: true }],
    ["the selection errored", { selectionError: "boom" }],
  ])("hides the button once %s", (_label, selectionState) => {
    mockHookOverrides.value = {
      ieee485Result: ieee485ResultStub,
      ...selectionState,
    };
    mockAuthOverrides.value = AUTHED;
    render(<CosmicIEEE485SizingCalculator />);

    // Pins the whole five-condition gate, not just !selectionResult — parity with
    // Legacy :1380, which hides the action once the engine has answered.
    expect(findButton()).toBeNull();
  });

  it.each([
    ["no result, anonymous", null, {}],
    ["result, anonymous", ieee485ResultStub, { isAuthenticated: false }],
    ["result, authenticated", ieee485ResultStub, AUTHED],
  ])(
    "keeps BatterySelectionResults mounted unconditionally (%s)",
    (_label, ieee485Result, auth) => {
      mockHookOverrides.value = { ieee485Result };
      mockAuthOverrides.value = auth as Record<string, unknown>;
      render(<CosmicIEEE485SizingCalculator />);

      // Spec §2.7: the mount stays ungated. The real component self-nulls
      // (BatterySelectionResults.tsx:250), so gating it would break
      // CosmicIEEE485SizingCalculator.test.tsx:419-422 and buy nothing.
      expect(screen.getByTestId("battery-selection-results")).toBeInTheDocument();
    },
  );
});
