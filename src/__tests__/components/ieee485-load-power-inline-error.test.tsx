// @vitest-environment jsdom
/**
 * EBATT-371 — the inline per-row load-power error.
 *
 * `addLoad` seeds `power: 0` and clearing a power field also yields 0
 * (CosmicIEEE485SizingCalculator.tsx:1212), so the UI can reach a state the
 * server rejects at `loads.N.power` (schemas.ts:14). The hook now reports that
 * row through `loadErrors`; this file proves the component renders it on the
 * OFFENDING ROW ONLY, through `NumberInput`'s pre-existing `error` prop.
 *
 * Mock recipe copied from src/__tests__/tools/cosmic-ieee485-acload.test.tsx —
 * the proven way to render this 1800-line component in jsdom.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { LoadStep } from "../../../generated/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(), replace: vi.fn(), refresh: vi.fn(),
    back: vi.fn(), forward: vi.fn(), prefetch: vi.fn(),
  }),
}));

const mockHookOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

const POWER_MSG = "power must be greater than 0";

const seededLoad: LoadStep = {
  id: 1, type: "dc", power: 10, current: 208.33,
  startTime: 0, endTime: 60, duration: 60,
  powerFactor: 1, inverterEfficiency: 0.92, description: "Main DC Load",
};

// Exactly `addLoad`'s defaults (useIEEE485CalculatorState.ts:502-516).
const appendedLoad: LoadStep = {
  id: 2, type: "dc", power: 0, current: 0,
  startTime: 0, endTime: 60, duration: 60,
  powerFactor: 1, inverterEfficiency: 0.92, description: "",
};

vi.mock("@/hooks/useIEEE485CalculatorState", () => ({
  useIEEE485CalculatorState: () => ({
    batteryType: "vrla", industry: "dataCenter",
    systemVoltage: "48", temperature: "25", designMargin: "1.15",
    selectedBattery: null, selectedBatteryDischargeRates: null,
    showBatteryPicker: false, showDischargeRates: false,
    selectionResult: null, selectionLoading: false, selectionError: null,
    loads: [seededLoad, appendedLoad],
    calculatedCapacity: null, calculationDetails: null,
    warnings: [], ieee485Result: null, isCalculating: false,
    expandedSections: new Set<string>(),
    chartDataUrl: null, isClient: true, isChartMounted: false,
    setBatteryType: vi.fn(), setIndustry: vi.fn(), setSystemVoltage: vi.fn(),
    setTemperature: vi.fn(), setDesignMargin: vi.fn(), setLoads: vi.fn(),
    setShowBatteryPicker: vi.fn(), setShowDischargeRates: vi.fn(),
    isAuthenticatedRef: { current: false },
    designMarginError: null,
    loadErrors: new Map<number, string>(),
    availableVoltages: [48, 110, 220], chartData: [],
    toggleSection: vi.fn(), handleBatterySelected: vi.fn(),
    handleCatalogBatterySelected: vi.fn(), handleClearBattery: vi.fn(),
    handleFindBestBattery: vi.fn(),
    addLoad: vi.fn(), removeLoad: vi.fn(), updateLoad: vi.fn(),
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

describe("CosmicIEEE485SizingCalculator — inline load-power error (EBATT-371)", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
  });

  it("C1. renders the error on the offending row only", () => {
    mockHookOverrides.value = {
      loadErrors: new Map<number, string>([[2, POWER_MSG]]),
    };
    render(<CosmicIEEE485SizingCalculator />);

    // Exactly one occurrence — not one per row, not one per NumberInput.
    expect(screen.getAllByText(POWER_MSG)).toHaveLength(1);

    const row2Error = document.getElementById("load-power-2-error");
    expect(row2Error).not.toBeNull();
    expect(row2Error).toHaveTextContent(POWER_MSG);

    // The pre-seeded valid row is untouched.
    expect(document.getElementById("load-power-1-error")).toBeNull();
  });

  it("C2. sets aria-invalid / aria-describedby on the offending input only", () => {
    mockHookOverrides.value = {
      loadErrors: new Map<number, string>([[2, POWER_MSG]]),
    };
    render(<CosmicIEEE485SizingCalculator />);

    const badInput = document.getElementById("load-power-2");
    expect(badInput).toHaveAttribute("aria-invalid", "true");
    expect(badInput).toHaveAttribute("aria-describedby", "load-power-2-error");

    const goodInput = document.getElementById("load-power-1");
    expect(goodInput).not.toHaveAttribute("aria-invalid");
    expect(goodInput).not.toHaveAttribute("aria-describedby");
  });

  it("C3. renders no error span on either row when loadErrors is empty", () => {
    mockHookOverrides.value = { loadErrors: new Map<number, string>() };
    render(<CosmicIEEE485SizingCalculator />);

    expect(screen.queryByText(POWER_MSG)).toBeNull();
    expect(document.getElementById("load-power-1-error")).toBeNull();
    expect(document.getElementById("load-power-2-error")).toBeNull();
    expect(document.getElementById("load-power-2")).not.toHaveAttribute("aria-invalid");
  });

  it("C4. renders without throwing when the hook exposes no loadErrors at all (pins D-10)", () => {
    // Six pre-existing test files vi.mock this hook with a fixed literal object
    // authored before `loadErrors` existed, so the property reads as undefined.
    // `error={loadErrors?.get(load.id)}` is what keeps them green — remove the
    // `?.` and this case, plus all six of those files, throw
    // "Cannot read properties of undefined (reading 'get')".
    mockHookOverrides.value = { loadErrors: undefined };

    expect(() => render(<CosmicIEEE485SizingCalculator />)).not.toThrow();
    // …and the rows still render.
    expect(document.getElementById("load-power-1")).not.toBeNull();
    expect(document.getElementById("load-power-2")).not.toBeNull();
    expect(screen.queryByText(POWER_MSG)).toBeNull();
  });
});
