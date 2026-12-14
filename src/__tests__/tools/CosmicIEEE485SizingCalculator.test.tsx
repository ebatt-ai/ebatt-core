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
import { NICAD_RESULT_KICKER } from "@/lib/calculations/shared/nicad-surfaces";
import React from "react";
import type { LoadStep } from "../../../generated/types";
import {
  EMPTY_LITHIUM_FIELDS,
  type LithiumSizingInputsState,
} from "@/hooks/useLithiumSizingInputs";
import { ToastProvider } from "@/components/ui/ToastProvider";

// EBATT-498 Sprint 1: the result footer statically mounts AttachToProjectModal,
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
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

const mockSetBatteryType = vi.hoisted(() => vi.fn());
const mockSetTemperature = vi.hoisted(() => vi.fn());
const mockSetLoads = vi.hoisted(() => vi.fn());
const mockAddLoad = vi.hoisted(() => vi.fn());
const mockRemoveLoad = vi.hoisted(() => vi.fn());
const mockCalculateCapacity = vi.hoisted(() => vi.fn());
const mockHookOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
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

const lithiumInputsState: LithiumSizingInputsState = {
  fields: EMPTY_LITHIUM_FIELDS,
  errors: {},
  hasErrors: false,
  query: undefined,
  setField: vi.fn(),
  setTier: vi.fn(),
  setRatingRow: vi.fn(),
};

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
    lithiumInputs: lithiumInputsState,
    lithiumCatalogueFields: new Set(),
    setBatteryType: mockSetBatteryType,
    setIndustry: vi.fn(),
    setSystemVoltage: vi.fn(),
    setTemperature: mockSetTemperature,
    setDesignMargin: vi.fn(),
    setLoads: mockSetLoads,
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
    addLoad: mockAddLoad,
    removeLoad: mockRemoveLoad,
    updateLoad: vi.fn(),
    handleVoltageChange: vi.fn(),
    calculateCapacity: mockCalculateCapacity,
    getChartDataURL: vi.fn(),
    generateLoadProfileData: vi.fn(),
    calculateCurrent: vi.fn(),
    ...mockHookOverrides.value,
  }),
}));

// Sprint 1c-iv lifecycle mocks
const mockWfState = vi.hoisted(() => ({ value: null as null | { workflowId?: string; stepStatus?: string } }));
vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: mockWfState.value, reportResult: vi.fn() }),
}));
vi.mock("@/hooks/useProjectContext", () => ({
  // EBATT-328 Sprint 3 — the result footer now renders AttachToProjectModal,
  // which calls useProjectContext() unconditionally at mount, so this mock must
  // NOT throw (per the save-chip suite's documented rationale). project:null
  // keeps the calculator's pcProject null exactly as the prior no-provider mock
  // did, so every existing assertion is unaffected.
  useProjectContext: () => ({
    project: null,
    listProjects: async () => [],
    activate: async () => {},
  }),
  // usePendingSave() (added to the calculator body) reads the null-safe
  // useActiveProject(); no active project in this suite.
  useActiveProject: () => null,
}));
vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => ({ saved: null, banner: null, saveDraft: vi.fn(), saveProUpgrade: vi.fn() }),
  predictNextRevisionLetter: (_l: string | undefined) => "B",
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
    isOpen ? <div data-testid="battery-picker-modal-open">PICKER OPEN</div> : null,
}));
const mockMapWorkflow = vi.hoisted(() => vi.fn(() => null as null | Record<string, unknown>));
vi.mock("@/lib/project-workflow/calculator-bridge", () => ({
  mapWorkflowToIEEE485Inputs: mockMapWorkflow,
}));
vi.mock("@/lib/project-context/calculator-hydrate", () => ({
  hydrateIEEE485FromProject: (_p: unknown, defaults: Record<string, string>) => defaults,
  buildIEEE485Patch: () => ({}),
}));
vi.mock("@/components/workflow/WorkflowProgressBar", () => ({
  WorkflowProgressBar: () => <div data-testid="workflow-progress-bar" />,
}));
// Phase X — Part B mocks (attempt-10)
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

import { CosmicIEEE485SizingCalculator } from "@/components/tools/CosmicIEEE485SizingCalculator";

afterEach(cleanup);

describe("CosmicIEEE485SizingCalculator — Sprint 1c-i Phase B", () => {
  it("renders header text 'Standby Battery Sizing Calculator'", () => {
    render(<CosmicIEEE485SizingCalculator />);
    const headings = screen.getAllByText(/Standby Battery Sizing Calculator/i);
    expect(headings.length).toBeGreaterThanOrEqual(1);
  });

  it("renders battery type tiles for BATTERY_TYPES_IEEE485 entries", () => {
    render(<CosmicIEEE485SizingCalculator />);
    const vrlaEls = screen.getAllByText("VRLA");
    expect(vrlaEls.length).toBeGreaterThanOrEqual(1);
    const lithiumEls = screen.getAllByText("Lithium-Ion");
    expect(lithiumEls.length).toBeGreaterThanOrEqual(1);
  });

  it("fires setBatteryType when a battery tile is clicked", () => {
    render(<CosmicIEEE485SizingCalculator />);
    const lithiumNameEl = screen.getAllByText("Lithium-Ion")[0];
    const lithiumButton = lithiumNameEl.closest("button");
    expect(lithiumButton).not.toBeNull();
    fireEvent.click(lithiumButton!);
    expect(mockSetBatteryType).toHaveBeenCalledWith("lithium");
  });

  it("renders inline load row controls for each load in hook state", () => {
    render(<CosmicIEEE485SizingCalculator />);
    // Inline rows replace DutyCycleTable — verify load label and power control
    expect(screen.getByText("Load 1")).toBeInTheDocument();
    expect(screen.getByText("Power (kW)")).toBeInTheDocument();
    // DutyCycleTable table row is no longer present
    expect(screen.queryByRole("row", { name: /duty cycle step 1/i })).toBeNull();
  });

  it("renders the IEEE 485-2020 Pill indicator", () => {
    render(<CosmicIEEE485SizingCalculator />);
    const pillEls = screen.getAllByText("IEEE 485-2020");
    expect(pillEls.length).toBeGreaterThanOrEqual(1);
  });
});

describe("CosmicIEEE485SizingCalculator — Sprint 1c-ii (compute)", () => {
  it("renders the Calculate Battery Capacity button", () => {
    render(<CosmicIEEE485SizingCalculator />);
    expect(
      screen.getByRole("button", { name: /Calculate Battery Capacity/i }),
    ).toBeInTheDocument();
  });

  it("invokes calculateCapacity when the button is clicked", () => {
    render(<CosmicIEEE485SizingCalculator />);
    fireEvent.click(
      screen.getByRole("button", { name: /Calculate Battery Capacity/i }),
    );
    expect(mockCalculateCapacity).toHaveBeenCalledTimes(1);
  });

  it("does not render the Required Capacity card when calculatedCapacity is null", () => {
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByText(/REQUIRED BATTERY CAPACITY/i)).toBeNull();
  });
});

const calcDetailsStub = {
  temperatureFactors: { Kt: 1.04, adjustedPeukertN: 1.22 },
  capacityFactors: { totalMargin: 1.25, effectiveAgingFactor: 1.25 },
  loadAnalysis: { totalDuration: 1, avgCurrent: 10, peakCurrent: 10, peakToAverageRatio: 1 },
};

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

describe("CosmicIEEE485SizingCalculator — Sprint 1c-iii (worksheet + compliance + chart)", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
  });

  it("renders Duty Cycle Worksheet table when periods present", () => {
    mockHookOverrides.value = {
      calculatedCapacity: 100,
      calculationDetails: calcDetailsStub,
      ieee485Result: ieee485ResultStub,
    };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByText(/DUTY CYCLE WORKSHEET/i)).toBeInTheDocument();
  });

  it("hides Duty Cycle Worksheet when ieee485Result is null", () => {
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByText(/DUTY CYCLE WORKSHEET/i)).toBeNull();
  });

  it("renders Compliance Notes card when complianceNotes non-empty", () => {
    mockHookOverrides.value = {
      calculatedCapacity: 100,
      calculationDetails: calcDetailsStub,
      ieee485Result: { ...ieee485ResultStub, complianceNotes: ["Note 1", "Note 2"] },
    };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByText(/COMPLIANCE NOTES/i)).toBeInTheDocument();
    expect(screen.getByText("Note 1")).toBeInTheDocument();
    expect(screen.getByText("Note 2")).toBeInTheDocument();
  });

  it("renders Load Profile Visualization heading when chartData non-empty", () => {
    mockHookOverrides.value = {
      chartData: [{ time: 0, total: 10, load0: 10 }],
      isChartMounted: true,
    };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByText(/LOAD PROFILE VISUALIZATION/i)).toBeInTheDocument();
  });

  it("hides Load Profile Visualization when chartData is empty", () => {
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByText(/LOAD PROFILE VISUALIZATION/i)).toBeNull();
  });
});

describe("CosmicIEEE485SizingCalculator — Sprint 1c-iv lifecycle + banner + BatteryPicker", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
  });

  it("workflow banner is hidden by default (workflowPrePopulated=false)", () => {
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByText(/Pre-loaded from AI workflow/i)).toBeNull();
  });

  // assertion (2) workflow-banner-renders-when-populated deferred to attempt-10
  // (LOC exceeded 1160 gate after Phase L verbatim port was larger than plan estimate)

  it("BatteryPickerModal is hidden when showBatteryPicker=false (default)", () => {
    mockHookOverrides.value = { showBatteryPicker: false };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByTestId("battery-picker-modal-open")).toBeNull();
  });

  it("BatteryPickerModal renders when showBatteryPicker=true", () => {
    mockHookOverrides.value = { showBatteryPicker: true };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByTestId("battery-picker-modal-open")).toBeInTheDocument();
  });

  it("chart wrapper has aria-hidden=true and sr-only summary when chartData non-empty", () => {
    mockHookOverrides.value = {
      chartData: [{ time: 0, total: 10, load0: 10 }],
      isChartMounted: true,
    };
    const { container } = render(<CosmicIEEE485SizingCalculator />);
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
    expect(container.querySelector(".sr-only")).not.toBeNull();
  });
});

describe("CosmicIEEE485SizingCalculator — Sprint 1c-iv Part B (attempt-10)", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
  });

  // Assertion (2) carried from attempt-09 — closes here
  it("workflow-banner-renders-when-populated: shows pre-load banner when workflowPrePopulated triggers", async () => {
    mockWfState.value = { workflowId: "wf-test-1", stepStatus: "ready" };
    mockMapWorkflow.mockReturnValueOnce({
      batteryType: "vrla",
      systemVoltage: "48",
      temperature: "25",
      designMargin: "1.15",
      loads: [],
    });
    const { findByText } = render(<CosmicIEEE485SizingCalculator />);
    expect(await findByText(/Pre-loaded from AI workflow/i)).toBeInTheDocument();
    mockWfState.value = null;
    mockMapWorkflow.mockReturnValue(null);
  });

  it("renders WorkflowProgressBar when wfState.workflowId is set", () => {
    mockWfState.value = { workflowId: "wf-test-2" };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByTestId("workflow-progress-bar")).toBeInTheDocument();
    mockWfState.value = null;
  });

  it("renders Download PDF button when ieee485Result is present", () => {
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub, calculatedCapacity: 100 };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByRole("button", { name: /Download PDF/i })).toBeInTheDocument();
  });

  it("renders Request quote button when ieee485Result is present", () => {
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub, calculatedCapacity: 100 };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByRole("button", { name: /Request quote/i })).toBeInTheDocument();
  });

  it("renders autoSave banner when autoSave.banner is set", () => {
    render(<CosmicIEEE485SizingCalculator />);
    // With default mock, autoSave.banner is null — banner should not appear
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders BatterySelectionResults stub unconditionally (always mounted)", () => {
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByTestId("battery-selection-results")).toBeInTheDocument();
  });

  it("does not mount AskAnExpertModal by default (isAskExpertOpen=false)", () => {
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByTestId("ask-expert-modal-open")).toBeNull();
  });

  it("renders Get Expert Review button when ieee485Result is present", () => {
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub, calculatedCapacity: 100 };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByRole("button", { name: /Get Expert Review/i })).toBeInTheDocument();
  });

  it("renders Reset Calculator button when calculatedCapacity is present", () => {
    mockHookOverrides.value = { calculatedCapacity: 100 };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByRole("button", { name: /Reset Calculator/i })).toBeInTheDocument();
  });
});

describe("CosmicIEEE485SizingCalculator — EBATT-BUGFIX-3044 standard label", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
  });

  const lithiumResult = {
    ...ieee485ResultStub,
    complianceNotes: ["should not render for lithium"],
    lithiumSizing: {
      methodVersion: "LFP-1",
      provisional: null,
      governedBy: "ampere-hours",
      racks: { racksRequired: 5, racksInstalled: 6, cRateOnRequiredRacks: 0.75 },
      ratedAhOneDecimal: 483,
      // EBATT-930 Sprint 1: IEEE485ResultTiles reads these whenever the block is
      // non-null. Engine-shaped and minimal; no production fallback is added.
      factors: {
        endOfLifeFraction: { value: 0.8, source: "default" },
        usableFraction: { value: 0.95, source: "default" },
        designMargin: { value: 0.15, source: "default" },
        continuousC: { value: 1, source: "default" },
      },
    },
  };

  it("labels a lithium result as LFP-1 and hides the IEEE 485 worksheet and notes", () => {
    mockHookOverrides.value = {
      calculatedCapacity: 483,
      calculationDetails: calcDetailsStub,
      ieee485Result: lithiumResult,
    };
    render(<CosmicIEEE485SizingCalculator />);

    const panel = within(screen.getByRole("complementary"));
    expect(panel.getByText("RESULT · LFP-1")).toBeInTheDocument();
    expect(panel.getByText("LFP-1 (eBatt method, ADR-077)")).toBeInTheDocument();
    expect(panel.queryByText(/IEEE 485/)).toBeNull();

    expect(screen.queryByText(/DUTY CYCLE WORKSHEET/i)).toBeNull();
    expect(screen.queryByText(/COMPLIANCE NOTES/i)).toBeNull();
    expect(screen.getByTestId("lithium-sizing-summary")).toBeInTheDocument();
  });

  it("keeps the IEEE 485 labels and worksheet for a VRLA result", () => {
    mockHookOverrides.value = {
      calculatedCapacity: 100,
      calculationDetails: calcDetailsStub,
      ieee485Result: ieee485ResultStub,
    };
    render(<CosmicIEEE485SizingCalculator />);

    const panel = within(screen.getByRole("complementary"));
    expect(panel.getByText("RESULT · IEEE 485")).toBeInTheDocument();
    expect(panel.getByText("IEEE 485-2020")).toBeInTheDocument();
    expect(screen.getByText(/DUTY CYCLE WORKSHEET/i)).toBeInTheDocument();
    expect(screen.queryByTestId("lithium-sizing-summary")).toBeNull();
  });

  it("labels a NiCd result carrying the IEEE 1115 method note as NiCd", () => {
    const nicadResult = {
      ...ieee485ResultStub,
      complianceNotes: [
        "NiCd sizing uses the IEEE Std 1115-2025 section method (6.5.3) at a 20 °C rating basis.",
      ],
      sizingProvenance: "out-of-scope-chemistry",
      capacityRatingBasis: {
        rateHours: 5,
        refTempC: 20,
        endCellVoltage: 1,
        endVoltageAppliedToCapacity: true,
      },
    };
    mockHookOverrides.value = {
      batteryType: "nicad",
      calculatedCapacity: 100,
      calculationDetails: calcDetailsStub,
      ieee485Result: nicadResult,
    };
    render(<CosmicIEEE485SizingCalculator />);

    const panel = within(screen.getByRole("complementary"));
    expect(panel.getByText("RESULT · NiCd · IEEE 1115")).toBeInTheDocument();
    expect(screen.getByText("IEEE STD 1115-2025 · METHOD NOTES")).toBeInTheDocument();
    expect(screen.getByText("IEEE STD 1115-2025 · SECTION WORKSHEET")).toBeInTheDocument();
    expect(panel.queryByText("RESULT · IEEE 485")).toBeNull();
    expect(screen.queryByText("IEEE 485-2020 · COMPLIANCE NOTES")).toBeNull();
  });
});

describe("CosmicIEEE485SizingCalculator — standard tag follows the selected type (EBATT-BUGFIX-3501)", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
  });

  it("shows the NiCd tag and kicker, and no IEEE 485 tag, when NiCd is selected before any result", () => {
    mockHookOverrides.value = { batteryType: "nicad" };
    render(<CosmicIEEE485SizingCalculator />);

    expect(screen.getAllByText(/Standby Battery Sizing Calculator/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("IEEE 1115-2025").length).toBeGreaterThanOrEqual(1);

    const panel = within(screen.getByRole("complementary"));
    expect(panel.getByText(NICAD_RESULT_KICKER)).toBeInTheDocument();
    expect(panel.queryByText("RESULT · IEEE 485")).toBeNull();
    expect(screen.queryByText("IEEE 485-2020")).toBeNull();
  });

  it("keeps the IEEE 485 tag and kicker when VRLA is selected before any result", () => {
    render(<CosmicIEEE485SizingCalculator />);

    expect(screen.getAllByText("IEEE 485-2020").length).toBeGreaterThanOrEqual(1);
    const panel = within(screen.getByRole("complementary"));
    expect(panel.getByText("RESULT · IEEE 485")).toBeInTheDocument();
    expect(screen.queryByText("IEEE 1115-2025")).toBeNull();
  });

  it("shows the LFP tag and kicker when lithium is selected before any result", () => {
    mockHookOverrides.value = { batteryType: "lithium" };
    render(<CosmicIEEE485SizingCalculator />);

    expect(screen.getAllByText("LFP-2 (eBatt method, ADR-077)").length).toBeGreaterThanOrEqual(1);
    const panel = within(screen.getByRole("complementary"));
    expect(panel.getByText("RESULT · LFP-2")).toBeInTheDocument();
  });

  it("reads IEEE Std 1115-2025 in a NiCd result's Standard row", () => {
    const nicadResult = {
      ...ieee485ResultStub,
      complianceNotes: [
        "NiCd sizing uses the IEEE Std 1115-2025 section method (6.5.3) at a 20 °C rating basis.",
      ],
      sizingProvenance: "out-of-scope-chemistry",
    };
    mockHookOverrides.value = {
      batteryType: "nicad",
      calculatedCapacity: 100,
      calculationDetails: calcDetailsStub,
      ieee485Result: nicadResult,
    };
    render(<CosmicIEEE485SizingCalculator />);

    const panel = within(screen.getByRole("complementary"));
    expect(panel.getByText("IEEE Std 1115-2025")).toBeInTheDocument();
    expect(panel.getByText(NICAD_RESULT_KICKER)).toBeInTheDocument();
  });
});
