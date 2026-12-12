// @vitest-environment jsdom
/**
 * EBATT-914 Sprint 2 — the chemistry branches that mount the LFP-1 field group
 * and hide the Aging Factor control. The hook is mocked, so this proves the
 * render branch only; the field group's own behaviour lives in
 * lithium-sizing-fields.test.tsx.
 *
 * The state-hook mock and the satellite mocks below are copied VERBATIM from
 * CosmicIEEE485SizingCalculator.test.tsx (via ieee485-aging-factor-input.test.tsx).
 * Do not prune entries that look unused — a missing one surfaces as an unrelated
 * child component throwing during render, not as a clear "missing mock" error.
 */
import {
  describe,
  it,
  expect,
  vi,
  afterEach,
  beforeAll,
  beforeEach,
} from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { LoadStep } from "../../../generated/types";
import {
  EMPTY_LITHIUM_FIELDS,
  type LithiumSizingInputsState,
} from "@/hooks/useLithiumSizingInputs";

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

const mockSetAgingFactor = vi.hoisted(() => vi.fn());
const mockHookOverrides = vi.hoisted(
  () => ({ value: {} as Record<string, unknown> }),
);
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
    agingFactor: "",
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
    setBatteryType: vi.fn(),
    setIndustry: vi.fn(),
    setSystemVoltage: vi.fn(),
    setTemperature: vi.fn(),
    setDesignMargin: vi.fn(),
    setAgingFactor: mockSetAgingFactor,
    setLoads: vi.fn(),
    setShowBatteryPicker: vi.fn(),
    setShowDischargeRates: vi.fn(),
    isAuthenticatedRef: { current: false },
    designMarginError: null,
    agingFactorError: null,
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

const mockWfState = vi.hoisted(
  () => ({ value: null as null | { workflowId?: string; stepStatus?: string } }),
);
vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: mockWfState.value, reportResult: vi.fn() }),
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: null,
    listProjects: async () => [],
    activate: async () => {},
  }),
  useActiveProject: () => null,
}));
vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => ({
    saved: null,
    banner: null,
    saveDraft: vi.fn(),
    saveProUpgrade: vi.fn(),
  }),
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
vi.mock("@/lib/project-workflow/calculator-bridge", () => ({
  mapWorkflowToIEEE485Inputs: vi.fn(() => null as null | Record<string, unknown>),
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
  default: ({ projectId }: { projectId: string }) => (
    <div data-testid="next-step-card" data-project-id={projectId} />
  ),
}));
vi.mock("@/lib/wizard/recommendations", () => ({
  getNextStepFor: () => ({
    recommendedNext: { label: "Next Step", href: "/next", icon: null, intent: null },
    alsoOption: undefined,
  }),
}));

import { CosmicIEEE485SizingCalculator } from "@/components/tools/CosmicIEEE485SizingCalculator";

// floating-ui's autoUpdate (used by MethodHint) constructs a ResizeObserver;
// jsdom does not provide one.
beforeAll(() => {
  if (typeof window.ResizeObserver === "undefined") {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

afterEach(cleanup);

const lithiumInputsState: LithiumSizingInputsState = {
  fields: EMPTY_LITHIUM_FIELDS,
  errors: {},
  hasErrors: false,
  query: undefined,
  setField: vi.fn(),
  setTier: vi.fn(),
  setRatingRow: vi.fn(),
};

/** The #3076 sized recharge block; the card and report tests pin its messages too. */
const SIZED_MESSAGE =
  "Charger current 31.2 A = continuous load 10.4 A + recharge current 20.8 A at 4 h; within the entered charge current limit 300.0 A (100.0 A per module x 3 installed modules).";
const FACTOR_MESSAGE =
  "Charge efficiency factor not entered: 1.00 used, so the recharge current restores only the Ah removed, with no allowance for charge losses.";

function rechargeBlock(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ahToRestore: 83.2,
    continuousLoadA: 10.4,
    rechargeTimeHours: 4,
    requiredRechargeCurrentA: 20.8,
    chargeCurrentLimitPerModuleA: 100,
    chargeCurrentLimitTotalA: 300,
    chargerCurrentA: 31.2,
    status: "sized",
    messages: [SIZED_MESSAGE, FACTOR_MESSAGE],
    chargeTemperature: {
      minC: null,
      maxC: null,
      status: "not-checked",
      message: "Charge temperature: not checked — charge temperature limit not entered.",
    },
    chargeEfficiencyFactor: 1,
    chargeEfficiencyFactorEntered: false,
    ...overrides,
  };
}

function lithiumResult(recharge: Record<string, unknown> | null) {
  return {
    requiredCellCapacity: 121,
    periods: [],
    warnings: [],
    complianceNotes: [],
    lithiumSizing: {
      methodVersion: "LFP-1",
      provisional: null,
      governedBy: "ampere-hours",
      racks: {
        rackAh: 100,
        racksRequired: 3,
        racksInstalled: 3,
        cRateOnRequiredRacks: 0.5,
      },
      ratedAhOneDecimal: 121,
      factors: {
        endOfLifeFraction: { value: 0.8, source: "default" },
        usableFraction: { value: 0.95, source: "default" },
        designMargin: { value: 0.1, source: "default" },
        continuousC: { value: 1, source: "default" },
        startingCharge: { value: 1, source: "default" },
        maxDischargeTemperature: { value: 55, source: "default" },
      },
      ...(recharge === null ? {} : { recharge }),
    },
  };
}

describe("CosmicIEEE485SizingCalculator — EBATT-945 lithium Add Charger gate", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
  });

  it("renders the sized messages, no C/10 or C/5 toggle, and an enabled Add Charger", () => {
    mockHookOverrides.value = {
      batteryType: "lithium",
      calculatedCapacity: 121,
      ieee485Result: lithiumResult(rechargeBlock()),
    };
    render(<CosmicIEEE485SizingCalculator />);

    const block = within(screen.getByTestId("lithium-recharge-add-charger"));
    expect(block.getByText(SIZED_MESSAGE)).toBeInTheDocument();
    expect(block.getByText(FACTOR_MESSAGE)).toBeInTheDocument();

    expect(screen.queryByText("C/10")).toBeNull();
    expect(screen.queryByText("C/5")).toBeNull();
    expect(screen.getByRole("button", { name: "Add Charger" })).not.toBeDisabled();
  });

  it("disables Add Charger and prints the refusal sentence for a refused recharge", () => {
    const refusal =
      "Recharge time 1 h cannot be met: it needs 83.2 A, above the entered charge current limit 15.0 A (5.0 A per module x 3 installed modules).";
    mockHookOverrides.value = {
      batteryType: "lithium",
      calculatedCapacity: 121,
      ieee485Result: lithiumResult(
        rechargeBlock({
          status: "refused",
          requiredRechargeCurrentA: null,
          chargerCurrentA: null,
          messages: [refusal, FACTOR_MESSAGE],
        }),
      ),
    };
    render(<CosmicIEEE485SizingCalculator />);

    const block = within(screen.getByTestId("lithium-recharge-add-charger"));
    expect(block.getByText(refusal)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Charger" })).toBeDisabled();
  });

  it("disables Add Charger and prints the blocked sentence for a blocked temperature", () => {
    const blocked =
      "Charging is blocked at the design temperature -5 °C: it is below the entered minimum charge temperature 0 °C.";
    mockHookOverrides.value = {
      batteryType: "lithium",
      calculatedCapacity: 121,
      ieee485Result: lithiumResult(
        rechargeBlock({
          chargeTemperature: { minC: 0, maxC: 45, status: "blocked", message: blocked },
        }),
      ),
    };
    render(<CosmicIEEE485SizingCalculator />);

    const block = within(screen.getByTestId("lithium-recharge-add-charger"));
    expect(block.getByText(blocked)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Charger" })).toBeDisabled();
  });

  it("prints the not-sized sentence and disables Add Charger when no recharge time was entered", () => {
    const notSized = "Recharge: not sized — enter a recharge time in hours.";
    mockHookOverrides.value = {
      batteryType: "lithium",
      calculatedCapacity: 121,
      ieee485Result: lithiumResult(
        rechargeBlock({
          status: "not-sized",
          rechargeTimeHours: null,
          requiredRechargeCurrentA: null,
          chargerCurrentA: null,
          messages: [notSized],
        }),
      ),
    };
    render(<CosmicIEEE485SizingCalculator />);

    const block = within(screen.getByTestId("lithium-recharge-add-charger"));
    expect(block.getByText(notSized)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Charger" })).toBeDisabled();
    expect(screen.queryByText("C/10")).toBeNull();
    expect(screen.queryByText("C/5")).toBeNull();
  });

  it("renders no recharge block and disables Add Charger for a lithium result without recharge", () => {
    mockHookOverrides.value = {
      batteryType: "lithium",
      calculatedCapacity: 121,
      ieee485Result: lithiumResult(null),
    };
    render(<CosmicIEEE485SizingCalculator />);

    expect(screen.queryByTestId("lithium-recharge-add-charger")).toBeNull();
    expect(screen.getByRole("button", { name: "Add Charger" })).toBeDisabled();
  });

  it("keeps the C/10 and C/5 toggle and an enabled Add Charger under VRLA", () => {
    mockHookOverrides.value = {
      batteryType: "vrla",
      designMargin: "1.15",
      calculatedCapacity: 100,
      ieee485Result: {
        uncorrectedCellSize: 5,
        temperatureFactor: 1.04,
        designMargin: 1.15,
        agingFactor: 1.25,
        requiredCellCapacity: 100,
        cellsInSeries: 1,
        stringCapacity: 100,
        energyCapacity: 4.8,
        periods: [],
        worstCasePeriod: 1,
        maxCumulativeCellSize: 5,
        warnings: [],
        complianceNotes: [],
        totalDurationHours: 1,
        peakCurrent: 10,
        avgCurrent: 10,
        peakToAverageRatio: 1,
        worstCaseKt: 1,
        effectiveEfficiency: 0.95,
        tempMarginAdjustment: 1,
      },
    };
    render(<CosmicIEEE485SizingCalculator />);

    expect(screen.getByRole("button", { name: "C/10" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "C/5" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Charger" })).not.toBeDisabled();
    expect(screen.queryByTestId("lithium-recharge-add-charger")).toBeNull();
  });
});

describe("CosmicIEEE485SizingCalculator — lithium field group (EBATT-914 Sprint 2)", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
  });

  it("shows the LFP-1 group and hides the Aging Factor input under lithium", () => {
    mockHookOverrides.value = {
      batteryType: "lithium",
      designMargin: "1.1",
      lithiumInputs: lithiumInputsState,
    };
    const { container } = render(<CosmicIEEE485SizingCalculator />);
    expect(container.querySelector("#lithium-cells-in-series")).not.toBeNull();
    expect(container.querySelector("#lithium-max-discharge-temperature")).not.toBeNull();
    expect(container.querySelector("#aging-factor-input")).toBeNull();
    expect(
      screen.getByText("Lithium iron phosphate (LFP)"),
    ).toBeInTheDocument();
  });

  it("shows the Aging Factor input and no LFP-1 group under VRLA", () => {
    mockHookOverrides.value = {
      batteryType: "vrla",
      designMargin: "1.15",
      lithiumInputs: lithiumInputsState,
    };
    const { container } = render(<CosmicIEEE485SizingCalculator />);
    expect(container.querySelector("#aging-factor-input")).not.toBeNull();
    expect(container.querySelector("#lithium-cells-in-series")).toBeNull();
    expect(container.querySelector("#lithium-max-discharge-temperature")).toBeNull();
  });

  it("mounts the catalogue-fill plate inside the lithium branch", () => {
    mockHookOverrides.value = {
      batteryType: "lithium",
      designMargin: "1.1",
      lithiumInputs: {
        ...lithiumInputsState,
        fields: { ...EMPTY_LITHIUM_FIELDS, cellsInSeries: 16, rackAh: 230, continuousC: 0.43 },
      },
      lithiumCatalogueFields: new Set(["cellsInSeries", "rackAh", "continuousC"]),
    };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByTestId("lithium-catalogue-continuousC")).toHaveTextContent("0.43 C");
  });

  it("renders no catalogue-fill plate under VRLA", () => {
    mockHookOverrides.value = {
      batteryType: "vrla",
      designMargin: "1.15",
      lithiumInputs: {
        ...lithiumInputsState,
        fields: { ...EMPTY_LITHIUM_FIELDS, cellsInSeries: 16, rackAh: 230, continuousC: 0.43 },
      },
      lithiumCatalogueFields: new Set(["cellsInSeries", "rackAh", "continuousC"]),
    };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByTestId("lithium-catalogue-continuousC")).toBeNull();
  });
});
