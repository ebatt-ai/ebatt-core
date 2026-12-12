// @vitest-environment jsdom
/**
 * EBATT-410 Sprints 1-2 — gating suite for the paid deliverables remounted on
 * the Cosmic IEEE 485 calculator.
 *
 * WHY THE ASSERTIONS TARGET A WRAPPER `data-testid` AND NOT THE BUTTON LABEL:
 * the deliverable is loaded through `next/dynamic` with `ssr: false`, which
 * resolves asynchronously and renders nothing synchronously in jsdom. Asserting
 * on the button text would require `vi.mock("next/dynamic")`, and a blanket
 * mock of it returns one indistinguishable stub for every caller, so it cannot
 * tell the deliverables apart. The wrapper is a plain element that renders
 * regardless of load state, which makes the *gating logic* — the part EBATT-410
 * actually authors — directly assertable. That the real component mounts and
 * produces a PDF is proven on a browser in Sprint 3, not here.
 *
 * Harness copied from `cosmic-ieee485-pdf-flow.test.tsx`, with two additions:
 * a `mockHookOverrides` escape hatch for `ieee485Result` (pattern from
 * `CosmicIEEE485SizingCalculator.test.tsx`) and a per-test settable project
 * context (the shape `ieee485-expert-credit-gate.test.tsx` uses, made settable).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  render as rtlRender,
  screen,
  cleanup,
  type RenderOptions,
  type RenderResult,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { LoadStep } from "../../../generated/types";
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
    push: vi.fn(), replace: vi.fn(), refresh: vi.fn(),
    back: vi.fn(), forward: vi.fn(), prefetch: vi.fn(),
  }),
}));

const mockPDFOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const mockHookOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const mockProject = vi.hoisted(
  () => ({ value: null as null | { id: string; stage: number } }),
);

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
    addLoad: vi.fn(), removeLoad: vi.fn(), updateLoad: vi.fn(),
    handleVoltageChange: vi.fn(), calculateCapacity: vi.fn(),
    getChartDataURL: vi.fn(), generateLoadProfileData: vi.fn(),
    calculateCurrent: vi.fn(),
    ...mockHookOverrides.value,
  }),
}));

vi.mock("@/hooks/useAuthenticatedPDFDownload", () => ({
  useAuthenticatedPDFDownload: () => ({
    authentication: { isAuthenticated: true, user: { id: "u1", email: "t@t.com" } },
    credits: { balance: 5, loading: false, error: null },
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
    ...mockPDFOverrides.value,
  }),
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: mockProject.value,
    patchContext: vi.fn(),
    advanceStage: vi.fn(),
    listProjects: async () => [],
    activate: async () => {},
  }),
  // usePendingSave() reads the null-safe useActiveProject(); mirror the project
  // the provider holds, or the two disagree about whether one is active.
  useActiveProject: () => mockProject.value,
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
vi.mock("@/components/expert/AskAnExpertModal", () => ({ default: () => null }));
vi.mock("@/components/tools/LeadCaptureForm", () => ({ LeadCaptureForm: () => null }));
vi.mock("@/components/wizard/NextStepCard", () => ({ default: () => null }));
vi.mock("@/lib/wizard/recommendations", () => ({
  getNextStepFor: () => ({
    recommendedNext: { label: "Next Step", href: "/next", icon: null, intent: null },
    alsoOption: undefined,
  }),
}));
vi.mock("@/components/tools/TierSelectionModal", () => ({
  TierSelectionModal: () => null,
}));
// The real module imports @react-pdf/renderer at module scope; stub it so the
// dynamic import stays cheap. The gate, not the PDF, is under test here.
vi.mock("@/components/tools/IEEE485ComplianceCertDownload", () => ({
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

// EBATT-424 Sprint 2: the mount id moved with the genre rename
// (CosmicIEEE485SizingCalculator.tsx:845). Rewritten in place, not deleted (§6).
const CERT_MOUNT = "ieee485-calculation-record-mount";
const SLD_DOWNLOAD_MOUNT = "ieee485-sld-download-mount";
const SLD_SAVE_MOUNT = "ieee485-sld-save-mount";

afterEach(cleanup);

describe("Cosmic IEEE 485 — Calculation Record mount gating (EBATT-410 Sprint 1, renamed EBATT-424 Sprint 2)", () => {
  beforeEach(() => {
    mockPDFOverrides.value = {};
    mockHookOverrides.value = {};
    mockProject.value = null;
  });

  it("renders the certificate mount for an authenticated user with a result", () => {
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub };
    mockProject.value = { id: "p1", stage: 4 };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByTestId(CERT_MOUNT)).toBeInTheDocument();
  });

  it("does not render the certificate mount when there is no result", () => {
    // Guards against mounting a PDF over undefined calculation inputs.
    mockHookOverrides.value = { ieee485Result: null };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByTestId(CERT_MOUNT)).toBeNull();
  });

  it("does not render the certificate mount for an unauthenticated user with a result", () => {
    // Payment-bypass regression case: the certificate is a paid deliverable and
    // the auth gate is the only thing standing between it and an anonymous
    // visitor. This is the most important assertion in the sprint.
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub };
    mockPDFOverrides.value = {
      authentication: { isAuthenticated: false, user: null },
    };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByTestId(CERT_MOUNT)).toBeNull();
  });

  it("does not gate the certificate mount on an active project", () => {
    // The project gate belongs to Save-SLD only. A signed-in user with a result
    // and no project must still be able to download the certificate.
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub };
    mockProject.value = null;
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByTestId(CERT_MOUNT)).toBeInTheDocument();
  });
});

describe("Cosmic IEEE 485 — SLD mount gating (EBATT-410 Sprint 2)", () => {
  beforeEach(() => {
    mockPDFOverrides.value = {};
    mockHookOverrides.value = {};
    mockProject.value = null;
  });

  it("renders the SLD download mount for an authenticated user with a result", () => {
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByTestId(SLD_DOWNLOAD_MOUNT)).toBeInTheDocument();
  });

  it("does not render the SLD download mount when there is no result", () => {
    mockHookOverrides.value = { ieee485Result: null };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByTestId(SLD_DOWNLOAD_MOUNT)).toBeNull();
  });

  it("does not render the SLD download mount for an unauthenticated user", () => {
    // Payment-bypass regression case for the diagram, matching the certificate's.
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub };
    mockPDFOverrides.value = {
      authentication: { isAuthenticated: false, user: null },
    };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByTestId(SLD_DOWNLOAD_MOUNT)).toBeNull();
  });

  it("does not render the Save-SLD mount without an active project", () => {
    // Protects a crash path, not just a visual state: SLDSaveButton's
    // useSaveAiDeliverable calls useProjectContext() unconditionally, which
    // throws outside a provider. The mount is dynamic, so in jsdom the child
    // never executes and this assertion can only fail, not crash — if a future
    // change makes the import static, this case would begin crashing instead.
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub };
    mockProject.value = null;
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.queryByTestId(SLD_SAVE_MOUNT)).toBeNull();
  });

  it("renders the Save-SLD mount for an authenticated user with an active project", () => {
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub };
    mockProject.value = { id: "p1", stage: 4 };
    render(<CosmicIEEE485SizingCalculator />);
    expect(screen.getByTestId(SLD_SAVE_MOUNT)).toBeInTheDocument();
  });

  it("gates all three deliverables on the same authentication check", () => {
    // Catches a future edit that moves one block out of the gated branch.
    mockHookOverrides.value = { ieee485Result: ieee485ResultStub };
    mockProject.value = { id: "p1", stage: 4 };
    const { unmount } = render(<CosmicIEEE485SizingCalculator />);
    for (const id of [CERT_MOUNT, SLD_DOWNLOAD_MOUNT, SLD_SAVE_MOUNT]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    unmount();

    mockPDFOverrides.value = {
      authentication: { isAuthenticated: false, user: null },
    };
    render(<CosmicIEEE485SizingCalculator />);
    for (const id of [CERT_MOUNT, SLD_DOWNLOAD_MOUNT, SLD_SAVE_MOUNT]) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
  });
});
