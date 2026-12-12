// @vitest-environment jsdom
/**
 * EBATT-478 Sprint 2, defect D1 — the Cosmic hydrogen-venting calculator never
 * read `apiError`, so every API failure an anonymous visitor hit was discarded
 * and the result panel sat silently on "Edit an input to run a calculation."
 *
 * Cosmic is the DEFAULT UI (`ui-flag.ts` DEFAULT_FLAG = "cosmic", returned
 * whenever the `ui` cookie is absent), so this was the surface every first-time
 * anonymous visitor saw — exactly the population SPEC §1.2 measured.
 *
 * Mock scaffolding is copied from src/__tests__/tools/cosmic-h2-form.test.tsx;
 * this component pulls in router, PDF and auto-save hooks and will not mount
 * bare.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { H2VentingCalculatorState } from "@/hooks/useH2VentingCalculatorState";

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

const mockWithInteraction = vi.hoisted(
  () =>
    <T,>(setter: (v: T) => void) =>
      (v: T) =>
        setter(v),
);
const mockHookOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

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
      apiResult: null,
      isCalculating: false,
      apiError: null,
      hasUserInteracted: false,
      setBatteryType: vi.fn(),
      setChargingMethod: vi.fn(),
      setNumCells: vi.fn(),
      setBatteryCapacity: vi.fn(),
      setDilutionFactor: vi.fn(),
      setLength: vi.fn(),
      setWidth: vi.fn(),
      setHeight: vi.fn(),
      setVentilationType: vi.fn(),
      setFanFlowRate: vi.fn(),
      setFanFlowMargin: vi.fn(),
      setFansInParallel: vi.fn(),
      setFanRedundancy: vi.fn(),
      setHeightDifference: vi.fn(),
      setUseStackEffect: vi.fn(),
      setDeltaT: vi.fn(),
      setAmbientTemp: vi.fn(),
      setAltitude: vi.fn(),
      setHasUserInteracted: vi.fn(),
      isAuthenticatedRef: { current: false },
      results: {
        roomVolume: "60.0",
        hydrogenProduction: "0.000000",
        naturalVentFlow: "0.000",
        forcedVentFlow: "0.000",
        naturalAirChanges: "0.0000",
        forcedAirChanges: "0.0000",
        apertureArea: "100.0",
        standardApertureArea: "100.0",
        requiredDiameter: "11.3",
        adjustedOneFanFlow: "0.000",
        perFanFlow: "0.000",
        totalFansWithRedundancy: "1",
        isCompliant: false,
        safetyMargin: "0.0",
        safetyStatus: "safe",
        recommendations: [],
        forcedVentilationNeeded: false,
      },
      withInteraction: mockWithInteraction,
      resetCalculator: vi.fn(),
      ...mockHookOverrides.value,
    }) as unknown as H2VentingCalculatorState,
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

vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => ({
    saved: null,
    banner: null,
    saveDraft: vi.fn(),
    saveProUpgrade: vi.fn(),
  }),
  predictNextRevisionLetter: () => "B",
}));

vi.mock("@/components/tools/TierSelectionModal", () => ({
  TierSelectionModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="tier-selection-modal" /> : null,
}));

import { CosmicHydrogenVentingCalculator } from "@/components/tools/CosmicHydrogenVentingCalculator";

const QUOTA_MESSAGE =
  "Free calculator limit reached (3 calculations). Sign up to continue.";
const PLACEHOLDER = "Edit an input to run a calculation.";

afterEach(() => {
  cleanup();
  mockHookOverrides.value = {};
  vi.clearAllMocks();
});

describe("CosmicHydrogenVentingCalculator — apiError banner (EBATT-478)", () => {
  it("1. surfaces the quota message when apiError is set", () => {
    mockHookOverrides.value = { apiError: QUOTA_MESSAGE, apiResult: null };
    render(<CosmicHydrogenVentingCalculator />);

    const alert = screen.getByRole("alert");
    expect(alert).toBeInTheDocument();
    expect(alert).toHaveTextContent(QUOTA_MESSAGE);
  });

  it("2. renders no alert and keeps the placeholder when apiError is null", () => {
    mockHookOverrides.value = { apiError: null, apiResult: null };
    render(<CosmicHydrogenVentingCalculator />);

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(PLACEHOLDER)).toBeInTheDocument();
  });

  /**
   * Falsifiability control (SPEC §9.1). Asserting only that a string is
   * somewhere in the document is not a guard — the component could render it
   * for unrelated reasons. This pins that the node carrying the message IS the
   * alert element and that its text is the mocked error verbatim, so the case
   * goes red if the banner is removed rather than merely relocated.
   */
  it("3. the node carrying the message is the alert element itself", () => {
    mockHookOverrides.value = { apiError: QUOTA_MESSAGE, apiResult: null };
    render(<CosmicHydrogenVentingCalculator />);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe(QUOTA_MESSAGE);
    // The placeholder still describes the (absent) result; the error is a
    // separate node, not a replacement of the status line.
    expect(screen.getByText(PLACEHOLDER)).not.toBe(alert);
  });

  it("4. the banner is generic — a validation error surfaces the same way", () => {
    mockHookOverrides.value = {
      apiError: "Input validation failed",
      apiResult: null,
    };
    render(<CosmicHydrogenVentingCalculator />);

    expect(screen.getByRole("alert")).toHaveTextContent("Input validation failed");
  });

  /**
   * Sprint 3 — the regression the `!apiResult` guard caused (Sprint 2 review
   * §3.1). `setApiResult` is called in exactly one place, on success
   * (useH2VentingCalculatorState.ts), and no error path clears it. So once a
   * visitor's first calculation succeeded, `!apiResult` was false and every
   * subsequent failure rendered nothing: stale numbers displayed as current,
   * error invisible — the same silent-failure class SPEC §1.2 exists to
   * eliminate. This case fails against the pre-Sprint-3 code; that is the point
   * of it.
   */
  it("5. surfaces the error even when a prior result is still displayed", () => {
    mockHookOverrides.value = {
      apiError: "Input validation failed",
      apiResult: { ventilationFlow: 12.345 } as unknown,
    };
    render(<CosmicHydrogenVentingCalculator />);

    const alert = screen.getByRole("alert");
    expect(alert).toBeInTheDocument();
    expect(alert.textContent).toBe("Input validation failed");
  });

  /**
   * The counterpart control: dropping `!apiResult` must not make the banner
   * unconditional. With no error and a live result there is still no alert.
   */
  it("6. renders no alert when a result is displayed and apiError is null", () => {
    mockHookOverrides.value = {
      apiError: null,
      apiResult: { ventilationFlow: 12.345 } as unknown,
    };
    render(<CosmicHydrogenVentingCalculator />);

    expect(screen.queryByRole("alert")).toBeNull();
  });
});
