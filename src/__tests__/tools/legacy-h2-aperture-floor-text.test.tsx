// @vitest-environment jsdom
/**
 * EBATT-819 Sprint 2 — the legacy H₂ calculator's info footer must stop
 * attributing the unsourced 100 cm² aperture floor to EN 50272-2 as a figure
 * "maintained for safety".
 *
 * Amendment 2 requires a RENDER of the real component; a source grep does not
 * count. The footer at LegacyHydrogenVentingCalculator.tsx:1623-1650 renders
 * unconditionally, so no interaction is needed.
 *
 * Module mocks are copied verbatim from legacy-h2-request-quote-project.test.tsx:13-181,
 * the existing jsdom render of this component. They stub @react-pdf/renderer,
 * HydrogenVentingPDFReport, useH2VentingCalculatorState, the workflow/auto-save/
 * quote hooks and the modal children.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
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
// Per-test overrides for the static hook mock (battery chemistry, stack toggle, results).
const hookOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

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
      ...hookOverrides.value,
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
async function renderSettled(element: React.ReactElement): Promise<HTMLElement> {
  const view = render(element);
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return view.container;
}

afterEach(() => {
  cleanup();
  hookOverrides.value = {};
});

describe("LegacyHydrogenVentingCalculator: the info footer discloses the unsourced floor (EBATT-819)", () => {
  it("should disclose eBatt's own 100 cm² floor and stop claiming it is maintained for safety", async () => {
    const container = await renderSettled(<LegacyHydrogenVentingCalculator />);

    const text = container.textContent ?? "";
    expect(text).toContain("as its own floor");
    expect(text).toContain("sets no minimum");
    expect(text).not.toContain("no recorded source");
    expect(text).not.toContain("maintained for safety");
    expect(text).not.toContain("Minimum aperture area: 100 cm²");
  });
});

describe("LegacyHydrogenVentingCalculator: EN 50272-2 claim wording (EBATT-821 Sprint 2)", () => {
  it("should label the capacity basis C₁₀ and drop the dead target-concentration input", async () => {
    const container = await renderSettled(<LegacyHydrogenVentingCalculator />);
    const text = container.textContent ?? "";

    expect(text).toContain("Battery Capacity (C₁₀)");
    expect(text).toContain("C₁₀ at 1.80 V/cell (EN 50272-2:2001 cl. 8.2)");
    expect(text).not.toContain("Target H₂ Concentration");
    expect(container.querySelector("#h2-dilution")).toBeNull();
  });

  it("should label the capacity basis C₅ for NiCad", async () => {
    hookOverrides.value = { batteryType: "NiCad" };
    const container = await renderSettled(<LegacyHydrogenVentingCalculator />);
    const text = container.textContent ?? "";

    expect(text).toContain("Battery Capacity (C₅)");
    expect(text).toContain("C₅ at 1.00 V/cell (EN 50272-2:2001 cl. 8.2)");
  });

  it("should print the safety margin against eBatt's floor, not minimum requirements", async () => {
    const container = await renderSettled(<LegacyHydrogenVentingCalculator />);
    const text = container.textContent ?? "";

    expect(text).toContain(
      "Safety margin: 50.0% above eBatt's 100 cm² floor (cl. 8.3 sets no minimum)",
    );
    expect(text).not.toContain("above minimum requirements");
  });

  it("should print the OD-3 Qh2 basis with the chemistry's capacity label, never 'true hydrogen generation'", async () => {
    const container = await renderSettled(<LegacyHydrogenVentingCalculator />);
    const text = container.textContent ?? "";

    expect(text).toContain("Includes Table 1's safety factor f_s = 5");
    expect(text).toContain("QH₂ = 0.42×10⁻³ × n × Igas × C₁₀ / 1000");
    expect(text.toLowerCase()).not.toContain("rue hydrogen generation");
  });

  it("should label the stack-effect aperture with the floored cl. 8.3 figure when enabled", async () => {
    hookOverrides.value = {
      useStackEffect: true,
      results: { ...baseResults, standardApertureArea: "120.0" },
    };
    const container = await renderSettled(<LegacyHydrogenVentingCalculator />);
    const text = container.textContent ?? "";

    expect(text).toContain(
      "eBatt method beyond EN 50272-2 (stack effect); the cl. 8.3 figure is shown alongside.",
    );
    expect(text).toContain("A = 28·Q with eBatt's 100 cm² floor: 120.0 cm²");
    expect(text).not.toContain("Stack effect enhanced (max of standard and buoyancy calc)");
  });
});

describe("LegacyHydrogenVentingCalculator: gas evolution currents cite EN 50272-2:2001 Table 1 (EBATT-BUGFIX-2587)", () => {
  it("should cite Table 1, never Table 2, for the gas evolution currents", async () => {
    const container = await renderSettled(<LegacyHydrogenVentingCalculator />);
    const text = container.textContent ?? "";
    // Both legacy surfaces: the Igas display (:907) and the info footer (:1648).
    expect(text).toContain("mA/Ah per EN 50272-2 Table 1");
    expect(text).toContain("Gas evolution currents per EN 50272-2 Table 1");
    expect(text).not.toContain("Table 2");
  });
});

describe("LegacyHydrogenVentingCalculator: safety distance d (EBATT-822 Sprint 2)", () => {
  it("should render the cl. 8.7 safety distance card with its monobloc caveat when the result carries it", async () => {
    hookOverrides.value = { results: { ...baseResults, safetyDistanceMm: "288" } };
    const container = await renderSettled(<LegacyHydrogenVentingCalculator />);
    const text = container.textContent ?? "";

    expect(text).toContain("Safety distance d (cl. 8.7, Annex B; N = 1)");
    expect(text).toContain("288");
    expect(text).toContain(
      "For monoblocs, multiply by the cube root of N, where N = cells per monobloc.",
    );
  });

  it("should render no safety-distance card when the result predates the field", async () => {
    const container = await renderSettled(<LegacyHydrogenVentingCalculator />);
    const text = container.textContent ?? "";

    expect(text).not.toContain("Safety distance d (cl. 8.7, Annex B; N = 1)");
    expect(text).not.toContain("multiply by the cube root of N");
  });
});

describe("LegacyHydrogenVentingCalculator: the verification claim links the page (EBATT-824 Sprint 2)", () => {
  const CLAIM = "Calculated per EN 50272-2:2001 — verified against 10 worked cases";
  const HREF = "https://ebatt.ai/trust/en-50272-2";

  it("should render the claim as a link in the compliant banner", async () => {
    const container = await renderSettled(<LegacyHydrogenVentingCalculator />);
    const heading = container.querySelector("h3");

    expect(heading?.textContent).toBe(CLAIM);
    const link = heading?.querySelector(`a[href="${HREF}"]`);
    expect(link?.textContent).toBe(CLAIM);
    expect(container.textContent).not.toContain("EN 50272-2:2001 Compliant");
    expect(container.textContent).not.toContain("EN 50272-2 Compliant");
  });

  it("should show Review Required in the banner while the header and footer still print the claim", async () => {
    hookOverrides.value = { results: { ...baseResults, isCompliant: false } };
    const container = await renderSettled(<LegacyHydrogenVentingCalculator />);
    const heading = container.querySelector("h3");

    // Amendment 1: the claim is method-wide, so only the banner <h3> may lose it.
    expect(heading?.textContent).toBe("Review Required");
    expect(heading?.textContent).not.toContain(CLAIM);
    expect(container.textContent).toContain(CLAIM);
  });
});

describe("LegacyHydrogenVentingCalculator: the version footer cites the verification record (EBATT-825)", () => {
  const FOOTER = "Verified against 10 worked cases, 26 Nov 2026";
  const HREF = "https://ebatt.ai/trust/en-50272-2";

  it("should render the verified footer as a link and drop the unsourced date claim", async () => {
    const container = await renderSettled(<LegacyHydrogenVentingCalculator />);
    const text = container.textContent ?? "";

    expect(text).toContain(FOOTER);
    // EBATT-824 already places a second anchor with this href, so select by text.
    const links = Array.from(container.querySelectorAll(`a[href="${HREF}"]`));
    expect(links.some((link) => link.textContent === FOOTER)).toBe(true);
    expect(text).not.toContain("Formulas verified December 2025");
  });
});
