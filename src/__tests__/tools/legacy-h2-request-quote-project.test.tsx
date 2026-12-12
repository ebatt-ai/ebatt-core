// @vitest-environment jsdom
/**
 * EBATT-783 Sprint 2, tests 20–21: the Legacy H₂ venting calculator passes its active project to
 * useRequestQuote, so a "Request quote" draft is linked to the project the calculator holds; with no
 * ProjectContextProvider (useProjectContext throws) it passes no project.
 *
 * Module mocks are built from cosmic-h2-writeback-quote.test.tsx (amendment 4), plus the imports
 * only the Legacy file has (workflow state, calculator bridge, hydration, recommendations,
 * NextStepCard, WorkflowProgressBar, AskAnExpertModal, LeadCaptureForm), shaped as in
 * ieee485-request-quote-project.test.tsx. useRequestQuote is mocked through importOriginal: the
 * serializers stay real and the hook is a spy whose last recorded argument is asserted.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, cleanup } from "@testing-library/react";
import React from "react";
import type { H2VentingCalculatorState } from "@/hooks/useH2VentingCalculatorState";

const projectCtxMock = vi.hoisted(() => ({
  throws: false,
  project: null as null | { id: string; name: string; stage: number; stageStatuses: Record<string, string> },
}));
const useRequestQuoteSpy = vi.hoisted(() =>
  vi.fn((_params: { sourceType: string; projectId?: string | null }) => ({
    requestQuote: vi.fn(),
    isLoading: false,
    error: null,
  })),
);
// Stable references: the real hook holds apiResult in state, so identity survives re-renders.
// Unlike the Cosmic file, Legacy formats the result's numbers (e.g. apertureAreaStandard.toFixed),
// so the result carries every HydrogenVentingResult field.
const apiResultMock = vi.hoisted(() => ({
  value: {
    calculationType: "h2_venting",
    hydrogenProduction: 0.001234,
    ventilationFlow: 12.345,
    apertureAreaStandard: 150,
    equivalentDiameter: 13.8,
    airChangesPerHour: 0.21,
    gasEvolutionCurrent: 1,
    recommendations: [],
    complianceNotes: [],
    warnings: [],
  } as unknown,
}));
const baseResults = vi.hoisted(() => ({
  roomVolume: "60.0",
  hydrogenProduction: "0.001234",
  naturalVentFlow: "12.345",
  forcedVentFlow: "0.000",
  naturalAirChanges: "0.2100",
  forcedAirChanges: "0.0000",
  apertureArea: "150.0",
  standardApertureArea: "150.0",
  requiredDiameter: "13.8",
  adjustedOneFanFlow: "0.000",
  perFanFlow: "0.000",
  totalFansWithRedundancy: "1",
  isCompliant: true,
  safetyMargin: "50.0",
  safetyStatus: "safe" as const,
  recommendations: ["Maintain natural ventilation openings."],
  forcedVentilationNeeded: false,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(), replace: vi.fn(), refresh: vi.fn(),
    back: vi.fn(), forward: vi.fn(), prefetch: vi.fn(),
  }),
}));
vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({
    toBlob: () => Promise.resolve(new Blob(["%PDF-1.7 fake"], { type: "application/pdf" })),
  }),
}));
vi.mock("@/components/tools/HydrogenVentingPDFReport", () => ({ HydrogenReport: () => null }));
vi.mock("@/hooks/useH2VentingCalculatorState", () => ({
  useH2VentingCalculatorState: (): H2VentingCalculatorState =>
    ({
      batteryType: "VRLA",
      chargingMethod: "Float",
      numCells: "24",
      batteryCapacity: "100",
      dilutionFactor: "2",
      length: "5",
      width: "4",
      height: "3",
      batteryVolume: "0.2",
      ventilationType: "Natural",
      fanFlowRate: "0",
      fanFlowMargin: "20",
      fansInParallel: "1",
      fanRedundancy: "1",
      heightDifference: "1.5",
      useStackEffect: false,
      deltaT: "5",
      ambientTemp: "25",
      altitude: "0",
      apiResult: apiResultMock.value,
      isCalculating: false,
      apiError: null,
      hasUserInteracted: true,
      setBatteryType: vi.fn(), setChargingMethod: vi.fn(), setNumCells: vi.fn(),
      setBatteryCapacity: vi.fn(), setDilutionFactor: vi.fn(), setLength: vi.fn(),
      setWidth: vi.fn(), setHeight: vi.fn(), setVentilationType: vi.fn(),
      setFanFlowRate: vi.fn(), setFanFlowMargin: vi.fn(), setFansInParallel: vi.fn(),
      setFanRedundancy: vi.fn(), setHeightDifference: vi.fn(), setUseStackEffect: vi.fn(),
      setDeltaT: vi.fn(), setAmbientTemp: vi.fn(), setAltitude: vi.fn(),
      setHasUserInteracted: vi.fn(),
      isAuthenticatedRef: { current: false },
      results: baseResults,
      withInteraction:
        <T,>(setter: (v: T) => void) =>
        (v: T) =>
          setter(v),
      resetCalculator: vi.fn(),
    }) as unknown as H2VentingCalculatorState,
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => {
    if (projectCtxMock.throws) {
      throw new Error("useProjectContext must be used within <ProjectContextProvider>");
    }
    return {
      project: projectCtxMock.project,
      patchContext: vi.fn(async () => {}),
      advanceStage: vi.fn(async () => {}),
    };
  },
  useActiveProject: () => projectCtxMock.project,
}));
vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => ({ saved: null, isSaving: false, banner: null, saveDraft: vi.fn(), saveProUpgrade: vi.fn() }),
  predictNextRevisionLetter: () => "B",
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
vi.mock("@/components/tools/TierSelectionModal", () => ({ TierSelectionModal: () => null }));
// EBATT-783: the real serializers stay; only the hook is replaced by a spy that records its argument.
vi.mock("@/hooks/useRequestQuote", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useRequestQuote")>()),
  useRequestQuote: useRequestQuoteSpy,
}));
// Legacy-only imports (the Cosmic scaffold has none of these).
vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));
vi.mock("@/lib/project-workflow/calculator-bridge", () => ({
  mapWorkflowToH2VentingInputs: vi.fn(() => null),
}));
vi.mock("@/lib/project-context/calculator-hydrate", () => ({
  hydrateH2VentFromProject: (_p: unknown, defaults: Record<string, string>) => defaults,
  buildH2VentPatch: () => ({}),
}));
vi.mock("@/lib/wizard/recommendations", () => ({
  getNextStepFor: () => ({
    recommendedNext: { label: "Next Step", href: "/next", icon: null, intent: null },
    alsoOption: undefined,
  }),
}));
vi.mock("@/components/wizard/NextStepCard", () => ({ default: () => null }));
vi.mock("@/components/workflow/WorkflowProgressBar", () => ({
  WorkflowProgressBar: () => <div data-testid="workflow-progress-bar" />,
}));
vi.mock("@/components/expert/AskAnExpertModal", () => ({ default: () => null }));
vi.mock("@/components/tools/LeadCaptureForm", () => ({ LeadCaptureForm: () => null }));

import { LegacyHydrogenVentingCalculator } from "@/components/tools/LegacyHydrogenVentingCalculator";

/** Flushes thrice: a `next/dynamic` child needs its import and a re-render. */
async function renderSettled(element: React.ReactElement): Promise<void> {
  render(element);
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function lastHookArgument(): { sourceType: string; projectId?: string | null } {
  const calls = useRequestQuoteSpy.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  return calls[calls.length - 1][0];
}

beforeEach(() => {
  useRequestQuoteSpy.mockClear();
  projectCtxMock.throws = false;
  projectCtxMock.project = null;
});

afterEach(() => {
  cleanup();
});

describe("LegacyHydrogenVentingCalculator: Request quote carries the project (EBATT-783)", () => {
  it("should pass the active project id to useRequestQuote (test 20)", async () => {
    projectCtxMock.project = { id: "proj-783", name: "H2-783", stage: 3, stageStatuses: {} };
    await renderSettled(<LegacyHydrogenVentingCalculator />);

    const params = lastHookArgument();
    expect(params.projectId).toBe("proj-783");
    expect(params.sourceType).toBe("h2_venting_calculator");
  });

  it("should pass an undefined projectId when there is no project provider (test 21)", async () => {
    projectCtxMock.throws = true;
    await renderSettled(<LegacyHydrogenVentingCalculator />);

    const params = lastHookArgument();
    expect(params.projectId).toBeUndefined();
    expect(params.sourceType).toBe("h2_venting_calculator");
  });
});
