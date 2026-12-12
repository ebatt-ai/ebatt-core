// @vitest-environment jsdom
//
// EBATT-284 — Calculator Ask-an-Expert credit gate: live balance before open.
// Follow-up to EBATT-BUGFIX-357. Proves that both IEEE 485 calculators
// (Legacy + Cosmic) fetch the live credit balance inside `openAskExpert` and
// pass it to AskAnExpertModal as `creditsRemaining`, overriding the stale `0`
// that `credits.balance` carries until the first PDF download of the session.
//
// The assertion is at the modal prop boundary (Submit-enabled / warning logic is
// the modal's own, covered by ask-expert.test.tsx). The mocked modal renders the
// received `creditsRemaining` into a data attribute (fallback F1 from the plan)
// so the assertion is robust against spy-capture timing.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  render as rtlRender,
  screen,
  fireEvent,
  cleanup,
  type RenderOptions,
  type RenderResult,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { LoadStep } from "../../../generated/types";
import { ToastProvider } from "@/components/ui/ToastProvider";

// EBATT-498 Sprint 1: both calculators statically mount AttachToProjectModal,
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

const mockHandleAuthRequired = vi.hoisted(() => vi.fn());

const defaultLoad: LoadStep = {
  id: 1, type: "dc", power: 0, current: 0,
  startTime: 0, endTime: 1, duration: 1,
  powerFactor: 1, inverterEfficiency: 1, description: "",
};

// Truthy result stub so the "Get Expert Review" CTA renders (the existing
// pdf-flow harness sets ieee485Result to null — we override to a truthy object).
const ieee485ResultStub = {
  uncorrectedCellSize: 5.0, temperatureFactor: 1.04, designMargin: 1.15,
  agingFactor: 1.25, requiredCellCapacity: 100, cellsInSeries: 1,
  stringCapacity: 100, energyCapacity: 4.8,
  periods: [{ periodNumber: 1, startTime: 0, endTime: 60, duration: 60, loadAtStart: 10, loadAtEnd: 10, loadChange: 0, timeToEnd: 60, Kt: 1.0, cellSizeContribution: 5.0, cumulativeCellSize: 5.0 }],
  worstCasePeriod: 1, maxCumulativeCellSize: 5.0,
  warnings: [], complianceNotes: [],
  totalDurationHours: 1, peakCurrent: 10, avgCurrent: 10,
  peakToAverageRatio: 1.0, worstCaseKt: 1.0, effectiveEfficiency: 0.95,
  tempMarginAdjustment: 1.0,
};

vi.mock("@/hooks/useIEEE485CalculatorState", () => ({
  useIEEE485CalculatorState: () => ({
    batteryType: "vrla", industry: "dataCenter",
    systemVoltage: "48", temperature: "25", designMargin: "1.15",
    selectedBattery: null, selectedBatteryDischargeRates: null,
    showBatteryPicker: false, showDischargeRates: false,
    selectionResult: null, selectionLoading: false, selectionError: null,
    loads: [defaultLoad],
    // calculatedCapacity non-null so the results section (which contains the
    // "Get Expert Review" CTA) renders; calculationDetails left null to avoid
    // the deep detail sub-panels (the CTA sits outside them).
    calculatedCapacity: 100, calculationDetails: null,
    warnings: [], ieee485Result: ieee485ResultStub, isCalculating: false,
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
  }),
}));

// Authenticated user with a deliberately STALE credits.balance of 0 — proves the
// live-balance fetch (not credits.balance) drives the modal prop.
vi.mock("@/hooks/useAuthenticatedPDFDownload", () => ({
  useAuthenticatedPDFDownload: () => ({
    authentication: { isAuthenticated: true, user: { id: "u1", email: "t@t.com" } },
    credits: { balance: 0, loading: false, error: null },
    isGenerating: false, error: null,
    showTierSelection: false, availableTiers: [], selectedTier: null,
    initiateDownload: vi.fn(), selectTier: vi.fn(), confirmDownload: vi.fn(),
    handleAuthenticationRequired: mockHandleAuthRequired,
    closeTierSelection: vi.fn(),
  }),
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));
// Provide a project so openAskExpert takes the pcProject?.id fast path → the only
// fetch in the flow is the balance call (no ensure-default fetch).
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: { id: "p1", stage: 4 },
    patchContext: vi.fn(),
    advanceStage: vi.fn(),
  }),
  // EBATT-328 Sprint 3 — usePendingSave() (added to the calculator) reads the
  // null-safe useActiveProject(); mirror the active project the provider holds.
  useActiveProject: () => ({ id: "p1", stage: 4 }),
}));
vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => ({ saved: null, banner: null, saveDraft: vi.fn(), saveProUpgrade: vi.fn() }),
  predictNextRevisionLetter: () => "B",
}));
vi.mock("@/hooks/useRequestQuote", () => ({
  useRequestQuote: () => ({ requestQuote: vi.fn(), isLoading: false, error: null }),
  buildIEEE485QuoteTitle: () => "Quote",
  serializeIEEE485SourceData: () => "{}",
}));
vi.mock("@/components/batteries/BatteryPickerModal", () => ({ default: () => null }));
vi.mock("@/components/batteries/DischargeRateTable", () => ({ default: () => null }));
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
vi.mock("@/components/tools/LeadCaptureForm", () => ({ LeadCaptureForm: () => null }));
vi.mock("@/components/tools/TierSelectionModal", () => ({ TierSelectionModal: () => null }));
vi.mock("@/components/tools/SLDSaveButton", () => ({ SLDSaveButton: () => null }));
vi.mock("@/components/tools/IEEE485ComplianceCertDownload", () => ({ default: () => null }));
vi.mock("@/components/tools/SingleLineDiagramDownload", () => ({ default: () => null }));
vi.mock("@/components/wizard/NextStepCard", () => ({ default: () => null }));
vi.mock("@/lib/wizard/recommendations", () => ({
  getNextStepFor: () => ({
    recommendedNext: { label: "Next Step", href: "/next", icon: null, intent: null },
    alsoOption: undefined,
  }),
}));

// Modal spy — renders the received `creditsRemaining` into a data attribute so
// each case can assert the prop the calculator passed at the modal boundary.
vi.mock("@/components/expert/AskAnExpertModal", () => ({
  default: ({ creditsRemaining }: { creditsRemaining: number | null }) => (
    <div data-testid="ask-expert-modal" data-credits={String(creditsRemaining)}>
      ask-expert-modal
    </div>
  ),
}));

import { LegacyIEEE485SizingCalculator } from "@/components/tools/LegacyIEEE485SizingCalculator";
import { CosmicIEEE485SizingCalculator } from "@/components/tools/CosmicIEEE485SizingCalculator";

const mockFetch = vi.fn();

const VARIANTS: ReadonlyArray<{ name: string; Component: React.ComponentType }> = [
  { name: "Legacy", Component: LegacyIEEE485SizingCalculator },
  { name: "Cosmic", Component: CosmicIEEE485SizingCalculator },
];

function balanceOk(total_credits: number) {
  return {
    ok: true,
    json: () => Promise.resolve({ success: true, balance: { total_credits } }),
  } as unknown as Response;
}

afterEach(() => {
  cleanup();
  mockFetch.mockReset();
});

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});

describe.each(VARIANTS)(
  "$name IEEE485SizingCalculator — Ask-an-Expert live credit gate (EBATT-284)",
  ({ Component }) => {
    it("STALE-OVERRIDE: live balance (5) overrides stale credits.balance (0) at the modal prop", async () => {
      mockFetch.mockResolvedValue(balanceOk(5));
      render(<Component />);
      fireEvent.click(screen.getByRole("button", { name: /get expert review/i }));
      const modal = await screen.findByTestId("ask-expert-modal");
      expect(modal).toHaveAttribute("data-credits", "5");
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/credits/balance",
        expect.objectContaining({ cache: "no-store", credentials: "include" }),
      );
    });

    it("LIVE-INSUFFICIENT: a live balance below the threshold (2) is passed through unchanged", async () => {
      mockFetch.mockResolvedValue(balanceOk(2));
      render(<Component />);
      fireEvent.click(screen.getByRole("button", { name: /get expert review/i }));
      const modal = await screen.findByTestId("ask-expert-modal");
      expect(modal).toHaveAttribute("data-credits", "2");
    });

    it("FAIL-OPEN: a rejected balance fetch yields null (fail-open), NOT 0", async () => {
      mockFetch.mockRejectedValue(new Error("network"));
      render(<Component />);
      fireEvent.click(screen.getByRole("button", { name: /get expert review/i }));
      const modal = await screen.findByTestId("ask-expert-modal");
      expect(modal).toHaveAttribute("data-credits", "null");
    });
  },
);
