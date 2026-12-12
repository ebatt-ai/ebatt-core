// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { H2VentingCalculatorState } from "@/hooks/useH2VentingCalculatorState";

// EBATT-329 Sprint 1 — the component now consumes useRequestQuote (→ useRouter),
// so the App-Router context must be stubbed for this provider-less mount.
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

const mockHookOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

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
  recommendations: ["Maintain natural ventilation openings.", "Verify aperture sizing."],
  forcedVentilationNeeded: false,
}));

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
      apiResult: { ventilationFlow: 12.345 } as unknown,
      isCalculating: false,
      apiError: null,
      hasUserInteracted: true,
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
      results: baseResults,
      withInteraction:
        <T,>(setter: (v: T) => void) =>
        (v: T) =>
          setter(v),
      resetCalculator: vi.fn(),
      ...mockHookOverrides.value,
    }) as unknown as H2VentingCalculatorState,
}));

const mockInitiateDownload = vi.hoisted(() => vi.fn());
const mockSelectTier = vi.hoisted(() => vi.fn());
const mockConfirmDownload = vi.hoisted(() => vi.fn());
const mockCloseTierSelection = vi.hoisted(() => vi.fn());
const mockHandleAuthRequired = vi.hoisted(() => vi.fn());
const mockPDFOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock("@/hooks/useAuthenticatedPDFDownload", () => ({
  useAuthenticatedPDFDownload: () => ({
    authentication: { isAuthenticated: true, user: { id: "u1", email: "t@t.com" } },
    credits: { balance: 5, loading: false, error: null },
    isGenerating: false,
    error: null,
    showTierSelection: false,
    availableTiers: [],
    selectedTier: null,
    initiateDownload: mockInitiateDownload,
    selectTier: mockSelectTier,
    confirmDownload: mockConfirmDownload,
    handleAuthenticationRequired: mockHandleAuthRequired,
    closeTierSelection: mockCloseTierSelection,
    ...mockPDFOverrides.value,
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
  TierSelectionModal: ({
    isOpen,
    onTierSelect,
    onConfirmDownload,
    onClose,
  }: {
    isOpen: boolean;
    onTierSelect: (tier: { id: string }) => void;
    onConfirmDownload: () => Promise<void>;
    onClose: () => void;
  }) =>
    isOpen ? (
      <div data-testid="tier-selection-modal">
        <button data-testid="tier-select-btn" onClick={() => onTierSelect({ id: "draft" })}>
          Select tier
        </button>
        <button data-testid="tier-confirm-btn" onClick={() => { void onConfirmDownload(); }}>
          Confirm
        </button>
        <button data-testid="tier-close-btn" onClick={onClose}>
          Close
        </button>
      </div>
    ) : null,
}));

import { CosmicHydrogenVentingCalculator } from "@/components/tools/CosmicHydrogenVentingCalculator";

afterEach(() => {
  cleanup();
  mockHookOverrides.value = {};
  mockPDFOverrides.value = {};
  vi.clearAllMocks();
});

describe("CosmicHydrogenVentingCalculator — Sprint 3a results (FR-result-1)", () => {
  it("renders the headline natural ventilation flow from the hook", () => {
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByText("12.345")).toBeInTheDocument();
  });

  it("renders aperture area, required diameter, and air changes", () => {
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByText("150.0")).toBeInTheDocument();
    expect(screen.getByText("13.8")).toBeInTheDocument();
    expect(screen.getByText("0.2100")).toBeInTheDocument();
  });

  it("renders the verification claim as a link when compliant", () => {
    render(<CosmicHydrogenVentingCalculator />);
    const link = screen.getByRole("link", {
      name: "Calculated per EN 50272-2:2001 — verified against 10 worked cases",
    });
    expect(link).toHaveAttribute("href", "https://ebatt.ai/trust/en-50272-2");
    expect(screen.queryByText("EN 50272-2 COMPLIANT")).toBeNull();
  });

  it("renders the review pill and keeps the claim link when non-compliant", () => {
    mockHookOverrides.value = { results: { ...baseResults, isCompliant: false } };
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByText("REVIEW REQUIRED")).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "Calculated per EN 50272-2:2001 — verified against 10 worked cases",
      }),
    ).toHaveAttribute("href", "https://ebatt.ai/trust/en-50272-2");
  });

  it("renders the safety status and margin against eBatt's floor", () => {
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByText("SAFETY SAFE")).toBeInTheDocument();
    expect(
      screen.getByText(
        /50\.0% above eBatt's 100 cm² floor \(cl\. 8\.3 sets no minimum\)/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("50.0% margin")).toBeNull();
  });

  it("renders the stack-effect note and the floored cl. 8.3 aperture when enabled", () => {
    mockHookOverrides.value = {
      useStackEffect: true,
      results: { ...baseResults, standardApertureArea: "120.0" },
    };
    render(<CosmicHydrogenVentingCalculator />);
    expect(
      screen.getByText(
        /eBatt method beyond EN 50272-2 \(stack effect\); the cl\. 8\.3 figure is shown alongside\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/A = 28·Q with eBatt's 100 cm² floor/),
    ).toBeInTheDocument();
    expect(screen.getByText("120.0")).toBeInTheDocument();
    expect(screen.queryByText("50.0% margin")).toBeNull();
  });

  it("renders the recommendations list", () => {
    render(<CosmicHydrogenVentingCalculator />);
    expect(
      screen.getByText("Maintain natural ventilation openings."),
    ).toBeInTheDocument();
    expect(screen.getByText("Verify aperture sizing.")).toBeInTheDocument();
  });

  it("shows hybrid fan outputs only when ventilation type is Hybrid", () => {
    expect(screen.queryByText(/FAN OUTPUTS/i)).toBeNull();
    mockHookOverrides.value = {
      ventilationType: "Hybrid",
      results: { ...baseResults, perFanFlow: "6.000", totalFansWithRedundancy: "2" },
    };
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByText(/FAN OUTPUTS/i)).toBeInTheDocument();
    expect(screen.getByText("6.000")).toBeInTheDocument();
  });

  it("does not render results before a calculation (apiResult null)", () => {
    mockHookOverrides.value = { apiResult: null };
    render(<CosmicHydrogenVentingCalculator />);
    expect(
      screen.queryByRole("link", {
        name: "Calculated per EN 50272-2:2001 — verified against 10 worked cases",
      }),
    ).toBeNull();
    expect(screen.queryByText("REVIEW REQUIRED")).toBeNull();
    expect(screen.getByText("Edit an input to run a calculation.")).toBeInTheDocument();
  });

  it("contains no scaffold placeholder markers", () => {
    const { container } = render(<CosmicHydrogenVentingCalculator />);
    const html = container.innerHTML;
    expect(html).not.toMatch(/SCAFFOLD/i);
    expect(html).not.toMatch(/PHASE [AB]/i);
    expect(html).not.toMatch(/wire from/i);
    expect(html).not.toMatch(/Sprint 2A/i);
  });
});

describe("CosmicHydrogenVentingCalculator — Sprint 3b PDF tier-selection flow (FR-pdf-1)", () => {
  beforeEach(() => {
    mockPDFOverrides.value = {};
  });

  it("renders a Download PDF button when a result exists", () => {
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByRole("button", { name: /Download PDF/i })).toBeInTheDocument();
  });

  it("clicking Download PDF calls initiateDownload", () => {
    render(<CosmicHydrogenVentingCalculator />);
    fireEvent.click(screen.getByRole("button", { name: /Download PDF/i }));
    expect(mockInitiateDownload).toHaveBeenCalled();
  });

  it("Download PDF is disabled when unauthenticated", () => {
    mockPDFOverrides.value = {
      authentication: { isAuthenticated: false, user: null },
    };
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByRole("button", { name: /Download PDF/i })).toBeDisabled();
  });

  it("TierSelectionModal is not rendered when showTierSelection=false", () => {
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.queryByTestId("tier-selection-modal")).toBeNull();
  });

  it("TierSelectionModal renders when showTierSelection=true", () => {
    mockPDFOverrides.value = { showTierSelection: true };
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByTestId("tier-selection-modal")).toBeInTheDocument();
  });

  it("selecting a tier in the modal calls selectTier (onTierSelect)", () => {
    mockPDFOverrides.value = { showTierSelection: true };
    render(<CosmicHydrogenVentingCalculator />);
    fireEvent.click(screen.getByTestId("tier-select-btn"));
    expect(mockSelectTier).toHaveBeenCalledWith({ id: "draft" });
  });

  it("confirming in the modal calls confirmDownload (onConfirmDownload)", () => {
    mockPDFOverrides.value = { showTierSelection: true };
    render(<CosmicHydrogenVentingCalculator />);
    fireEvent.click(screen.getByTestId("tier-confirm-btn"));
    expect(mockConfirmDownload).toHaveBeenCalled();
  });

  it("closing the modal calls closeTierSelection (onClose)", () => {
    mockPDFOverrides.value = { showTierSelection: true };
    render(<CosmicHydrogenVentingCalculator />);
    fireEvent.click(screen.getByTestId("tier-close-btn"));
    expect(mockCloseTierSelection).toHaveBeenCalled();
  });
});

describe("CosmicHydrogenVentingCalculator — safety distance d (EBATT-822 Sprint 2)", () => {
  it("renders the cl. 8.7 safety-distance row with its caveat, distinct from the diameter row", () => {
    mockHookOverrides.value = {
      results: { ...baseResults, safetyDistanceMm: "288" },
    };
    render(<CosmicHydrogenVentingCalculator />);

    expect(
      screen.getByText(/Safety distance d \(cl\. 8\.7, Annex B; N = 1\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/288 mm — For monoblocs, multiply by the cube root of N/),
    ).toBeInTheDocument();
    // The equivalent circular opening diameter row is still present and separate.
    expect(screen.getByText("13.8")).toBeInTheDocument();
  });
});
