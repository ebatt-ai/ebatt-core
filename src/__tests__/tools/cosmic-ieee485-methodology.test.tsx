// @vitest-environment jsdom
// EBATT-412 Sprint 2 — the five methodology popovers wired into the Cosmic
// IEEE 485 calculator. Harness (state-hook mock + the five satellite hook mocks)
// is copied from cosmic-ieee485-acload.test.tsx; the ResizeObserver stub is
// copied from src/__tests__/ui/MethodPopover.test.tsx because floating-ui's
// autoUpdate constructs one and jsdom does not provide it.
//
// NOTE: the temperature-formula assertion below uses ASCII hyphen-minus (U+002D)
// deliberately. The spec prose renders the formula with U+2212; copying from it
// silently fails and reads like a content bug.
import {
  describe,
  it,
  expect,
  vi,
  afterEach,
  beforeAll,
  beforeEach,
} from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

const mockHookOverrides = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));

const defaultLoad: LoadStep = {
  id: 1,
  type: "dc",
  power: 0,
  current: 0,
  startTime: 0,
  endTime: 1,
  duration: 1,
  powerFactor: 1,
  inverterEfficiency: 1,
  description: "",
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
  useProjectContext: () => {
    throw new Error("no provider");
  },
  useActiveProject: () => null,
}));
vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => ({
    saved: null, banner: null, saveDraft: vi.fn(), saveProUpgrade: vi.fn(),
  }),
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
// Needed by the LegacyIEEE485SizingCalculator negative control (case 7).
vi.mock("@/components/ui/ToastProvider", () => ({
  useToast: () => ({
    ok: vi.fn(), warn: vi.fn(), fault: vi.fn(), info: vi.fn(), dismiss: vi.fn(),
  }),
}));
vi.mock("@/components/batteries/BatteryPickerModal", () => ({
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="battery-picker-modal-open" /> : null,
}));
vi.mock("@/lib/project-workflow/calculator-bridge", () => ({
  mapWorkflowToIEEE485Inputs: vi.fn(() => null),
}));
vi.mock("@/lib/project-context/calculator-hydrate", () => ({
  hydrateIEEE485FromProject: (_p: unknown, defaults: Record<string, string>) =>
    defaults,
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
import { LegacyIEEE485SizingCalculator } from "@/components/tools/LegacyIEEE485SizingCalculator";

// autoUpdate (floating-ui) observes element size changes; provide a no-op stub.
beforeAll(() => {
  if (typeof window.ResizeObserver === "undefined") {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

afterEach(cleanup);

const HINT_KEYS = [
  "ieee485-k-factor",
  "ieee485-aging-factor",
  "ieee485-temperature-correction",
  "ieee485-design-margin",
  "ieee485-duty-cycle-method",
] as const;

describe("CosmicIEEE485SizingCalculator — methodology popovers (EBATT-412 Sprint 2)", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
  });

  it("renders all five method-hint triggers", () => {
    render(<CosmicIEEE485SizingCalculator />);
    for (const key of HINT_KEYS) {
      expect(screen.getByTestId(`method-hint-${key}`)).toBeInTheDocument();
    }
  });

  it("temperature hint shows the real Table 1 lookup, not a fabricated coefficient", async () => {
    render(<CosmicIEEE485SizingCalculator />);
    await userEvent.click(
      screen.getByTestId("method-hint-ieee485-temperature-correction"),
    );
    const popover = screen.getByTestId("method-popover");
    // RETARGETED, EBATT-461 Sprint 4b. This pinned `1 - 0.01` until Sprint 3
    // replaced the closed-form correction with the IEEE 485-2020 §6.3.2
    // Table 1 lookup (engine-ieee485.ts:262 -> evaluateTemperatureCorrection),
    // at which point the popover copy it was protecting became false. Repointed,
    // not deleted — this is the only rendered-DOM oracle for the Cosmic popover.
    expect(popover).toHaveTextContent("Table 1");
    expect(popover).toHaveTextContent("1.300");
    expect(popover).not.toHaveTextContent("1 - 0.01");
    // Legacy's fabricated coefficient: still false, still worth pinning.
    expect(popover).not.toHaveTextContent("0.0043");
  });

  it("design-margin hint states the Industry Type margin is not applied", async () => {
    render(<CosmicIEEE485SizingCalculator />);
    await userEvent.click(screen.getByTestId("method-hint-ieee485-design-margin"));
    expect(screen.getByTestId("method-popover")).toHaveTextContent(
      "does not change this calculation on its own",
    );
  });

  it("duty-cycle hint cites no fabricated standard clause", async () => {
    render(<CosmicIEEE485SizingCalculator />);
    await userEvent.click(
      screen.getByTestId("method-hint-ieee485-duty-cycle-method"),
    );
    expect(screen.getByTestId("method-popover")).not.toHaveTextContent(
      "Section 6",
    );
  });

  it("renders no popover body before any trigger is clicked", () => {
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByTestId("method-popover")).toBeNull();
  });

  it("each method-hint trigger has a 24×24 minimum hit area (#239 D3)", () => {
    render(<CosmicIEEE485SizingCalculator />);
    for (const key of HINT_KEYS) {
      const button = screen
        .getByTestId(`method-hint-${key}`)
        .closest("button");
      expect(button).not.toBeNull();
      const tokens = (button!.className ?? "").split(/\s+/).filter(Boolean);
      expect(tokens).toContain("min-w-6");
      expect(tokens).toContain("min-h-6");
      expect(tokens).toContain("-my-1");
    }
  });

  it("gives every trigger an accessible name other than the bare glyph", () => {
    render(<CosmicIEEE485SizingCalculator />);
    const triggers = screen.getAllByRole("button", {
      name: /^How .+ is calculated$/,
    });
    expect(triggers).toHaveLength(HINT_KEYS.length);
    for (const trigger of triggers) {
      expect(trigger.getAttribute("aria-label")).not.toBe("?");
    }
  });

  it("negative control: the Legacy variant renders no method hints", () => {
    render(<LegacyIEEE485SizingCalculator />);
    expect(screen.queryAllByTestId(/^method-hint-/)).toHaveLength(0);
  });
});
