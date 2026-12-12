// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { LoadStep } from "../../../generated/types";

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
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => { throw new Error("no provider"); },
  // EBATT-328 Sprint 3 — usePendingSave() (added to the calculator) reads the
  // null-safe useActiveProject(); no active project in this suite.
  useActiveProject: () => null,
}));
vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => ({ saved: null, banner: null, saveDraft: vi.fn(), saveProUpgrade: vi.fn() }),
  predictNextRevisionLetter: () => "B",
}));
vi.mock("@/hooks/useAuthenticatedPDFDownload", () => ({
  useAuthenticatedPDFDownload: () => ({
    authentication: { isAuthenticated: false, user: null },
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

import { CosmicIEEE485SizingCalculator } from "@/components/tools/CosmicIEEE485SizingCalculator";

afterEach(cleanup);

describe("CosmicIEEE485SizingCalculator — AC-load + Watts UI (Sprint 1)", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
    mockUpdateLoad.mockClear();
    mockAddLoad.mockClear();
  });

  it("shows 'Power (kW)' label for DC load type (default)", () => {
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByText("Power (kW)")).toBeInTheDocument();
    expect(screen.queryByText("Apparent Power (kVA)")).toBeNull();
  });

  it("shows 'Apparent Power (kVA)' label when load type is AC", () => {
    mockHookOverrides.value = { loads: [{ ...defaultLoad, type: "ac" }] };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByText("Apparent Power (kVA)")).toBeInTheDocument();
    expect(screen.queryByText("Power (kW)")).toBeNull();
  });

  it("does NOT show Power Factor input for DC loads", () => {
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByText("Power Factor")).toBeNull();
  });

  it("shows Power Factor input only for AC loads (FR-load-2)", () => {
    mockHookOverrides.value = { loads: [{ ...defaultLoad, type: "ac" }] };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByText("Power Factor")).toBeInTheDocument();
  });

  it("shows 'or Power (W)' secondary input for DC loads (FR-load-3)", () => {
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByText("or Power (W)")).toBeInTheDocument();
  });

  it("does NOT show 'or Power (W)' for AC loads", () => {
    mockHookOverrides.value = { loads: [{ ...defaultLoad, type: "ac" }] };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByText("or Power (W)")).toBeNull();
  });

  it("raises the 10 px input-side text to 12 px (#239 D4)", () => {
    // #239 D4: both elements sit on inputs a user reads; text-[10px] is below
    // the 12 px floor this fix adopts. Same "or Power (W)" state as the DC cases
    // above, plus power > 0 so the readout renders.
    mockHookOverrides.value = { loads: [{ ...defaultLoad, type: "dc", power: 0.5 }] };
    render(<CosmicIEEE485SizingCalculator />);
    for (const el of [
      screen.getByText("or Power (W)"),
      screen.getByTestId("watts-amps-readout"),
    ]) {
      const tokens = (el.className ?? "").split(/\s+/).filter(Boolean);
      expect(tokens).not.toContain("text-[10px]");
      expect(tokens).toContain("text-xs");
    }
  });

  it("shows live wattsToAmps readout when DC load has power > 0", () => {
    mockHookOverrides.value = { loads: [{ ...defaultLoad, type: "dc", power: 0.5 }] };
    render(<CosmicIEEE485SizingCalculator />);
    // 500 W / 48 V ≈ 10.42 A
    expect(screen.getByTestId("watts-amps-readout")).toBeInTheDocument();
    expect(screen.getByText(/≈.*A @ 48 V/)).toBeInTheDocument();
  });

  it("hides wattsToAmps readout when DC load power is 0", () => {
    render(<CosmicIEEE485SizingCalculator />); // defaultLoad has power: 0
    expect(screen.queryByTestId("watts-amps-readout")).toBeNull();
  });

  it("calls updateLoad with power > 0 when watts input changes (FR-payload-1 guard)", () => {
    render(<CosmicIEEE485SizingCalculator />);
    const wattsInput = screen.getByLabelText("or Power (W)");
    fireEvent.change(wattsInput, { target: { value: "500" } });
    expect(mockUpdateLoad).toHaveBeenCalledWith(1, "power", 0.5);
    const powerArg = mockUpdateLoad.mock.calls[0][2] as number;
    expect(powerArg).toBeGreaterThan(0);
  });

  it("calls updateLoad with type='ac' when type selector changed to AC (FR-load-1)", () => {
    render(<CosmicIEEE485SizingCalculator />);
    const typeSelect = screen.getByLabelText("Type");
    fireEvent.change(typeSelect, { target: { value: "ac" } });
    expect(mockUpdateLoad).toHaveBeenCalledWith(1, "type", "ac");
  });

  it("calls updateLoad with powerFactor value when PF input changes on AC load (FR-load-2)", () => {
    mockHookOverrides.value = { loads: [{ ...defaultLoad, type: "ac", powerFactor: 0.9 }] };
    render(<CosmicIEEE485SizingCalculator />);
    const pfInput = screen.getByLabelText("Power Factor");
    fireEvent.change(pfInput, { target: { value: "0.85" } });
    expect(mockUpdateLoad).toHaveBeenCalledWith(1, "powerFactor", 0.85);
  });

  // EBATT-409 — the honest boundary of these four cases.
  //
  // This file mocks @/hooks/useIEEE485CalculatorState wholesale (:26-52), so
  // `updateLoad` is a vi.fn() spy: no state transition occurs and no engine code
  // runs. A case asserting "the computed capacity changes by 1/efficiency" is
  // therefore NOT writable here, however desirable it looks. That proof lives in
  // src/__tests__/calculations/ieee485-inverter-efficiency.test.ts (no mocks,
  // real engine). What these cases prove is exactly: the control exists, it is
  // AC-only, and an edit reaches `updateLoad` with the right field and value.
  // Please do not "strengthen" them into something this harness cannot support.

  it("shows Inverter Eff. input only for AC loads (EBATT-409)", () => {
    mockHookOverrides.value = { loads: [{ ...defaultLoad, type: "ac" }] };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByText("Inverter Eff.")).toBeInTheDocument();
  });

  // AC-only matters semantically, not just cosmetically: engine-ieee485.ts:45-46
  // ignores inverterEfficiency for DC loads, so rendering the control there would
  // be a lie about what the number does.
  it("does NOT show Inverter Eff. input for DC loads (EBATT-409)", () => {
    render(<CosmicIEEE485SizingCalculator />); // defaultLoad is type: "dc"
    expect(screen.queryByText("Inverter Eff.")).toBeNull();
  });

  it("calls updateLoad with inverterEfficiency when the input changes (EBATT-409)", () => {
    mockHookOverrides.value = {
      loads: [{ ...defaultLoad, type: "ac", inverterEfficiency: 0.92 }],
    };
    render(<CosmicIEEE485SizingCalculator />);
    fireEvent.change(screen.getByLabelText("Inverter Eff."), {
      target: { value: "0.8" },
    });
    expect(mockUpdateLoad).toHaveBeenCalledWith(1, "inverterEfficiency", 0.8);
  });

  it("restores the 0.92 schema default when Inverter Eff. is cleared (EBATT-409)", () => {
    mockHookOverrides.value = {
      loads: [{ ...defaultLoad, type: "ac", inverterEfficiency: 0.8 }],
    };
    render(<CosmicIEEE485SizingCalculator />);
    fireEvent.change(screen.getByLabelText("Inverter Eff."), {
      target: { value: "" },
    });
    expect(mockUpdateLoad).toHaveBeenCalledWith(1, "inverterEfficiency", 0.92);
  });
});
