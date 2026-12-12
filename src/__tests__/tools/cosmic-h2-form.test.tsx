// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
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

const mockSetBatteryType = vi.hoisted(() => vi.fn());
const mockSetVentilationType = vi.hoisted(() => vi.fn());
const mockSetNumCells = vi.hoisted(() => vi.fn());
const mockWithInteraction = vi.hoisted(
  () =>
    <T,>(setter: (v: T) => void) =>
      (v: T) =>
        setter(v),
);
const mockHookOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

const baseState = vi.hoisted(() => ({
  defaults: {} as Record<string, unknown>,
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
      apiResult: null,
      isCalculating: false,
      apiError: null,
      hasUserInteracted: false,
      setBatteryType: mockSetBatteryType,
      setChargingMethod: vi.fn(),
      setNumCells: mockSetNumCells,
      setBatteryCapacity: vi.fn(),
      setDilutionFactor: vi.fn(),
      setLength: vi.fn(),
      setWidth: vi.fn(),
      setHeight: vi.fn(),
      setVentilationType: mockSetVentilationType,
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

afterEach(() => {
  cleanup();
  mockHookOverrides.value = {};
  vi.clearAllMocks();
  void baseState;
});

describe("CosmicHydrogenVentingCalculator — Sprint 2 form", () => {
  it("renders the three input section headings", () => {
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByText("Battery Type")).toBeInTheDocument();
    expect(screen.getByText("Charging Method")).toBeInTheDocument();
    expect(screen.getByText("Room Dimensions")).toBeInTheDocument();
    expect(screen.getByText("Ventilation Type")).toBeInTheDocument();
  });

  it("renders all battery type tiles from BATTERY_TYPES_H2", () => {
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByText("VRLA AGM/Gel")).toBeInTheDocument();
    expect(screen.getByText("Flooded Lead-Acid")).toBeInTheDocument();
    expect(screen.getByText("Nickel-Cadmium")).toBeInTheDocument();
  });

  it("renders the core form inputs bound to the hook", () => {
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByLabelText(/Number of Cells/i)).toHaveValue(24);
    expect(screen.getByLabelText(/Battery Capacity/i)).toHaveValue(100);
    expect(screen.getByLabelText(/^Length$/i)).toHaveValue(5);
    expect(screen.getByLabelText(/^Width$/i)).toHaveValue(4);
    expect(screen.getByLabelText(/^Height$/i)).toHaveValue(3);
  });

  it("does not render the dead target-concentration input", () => {
    const { container } = render(<CosmicHydrogenVentingCalculator />);
    expect(screen.queryByText(/Target H₂ Concentration/i)).toBeNull();
    expect(container.querySelector("#h2-dilution")).toBeNull();
  });

  it("labels the capacity basis C₅ for NiCad", () => {
    mockHookOverrides.value = { batteryType: "NiCad" };
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByText("Battery Capacity (C₅)")).toBeInTheDocument();
    expect(
      screen.getByText("C₅ at 1.00 V/cell (EN 50272-2:2001 cl. 8.2)"),
    ).toBeInTheDocument();
  });

  it("labels the capacity basis C₁₀ for VRLA", () => {
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByText("Battery Capacity (C₁₀)")).toBeInTheDocument();
    expect(
      screen.getByText("C₁₀ at 1.80 V/cell (EN 50272-2:2001 cl. 8.2)"),
    ).toBeInTheDocument();
  });

  it("fires setBatteryType through withInteraction when a battery tile is clicked", () => {
    render(<CosmicHydrogenVentingCalculator />);
    const tile = screen.getByText("Flooded Lead-Acid").closest("button");
    expect(tile).not.toBeNull();
    fireEvent.click(tile!);
    expect(mockSetBatteryType).toHaveBeenCalledWith("VLA");
  });

  it("fires the numCells setter when the input changes", () => {
    render(<CosmicHydrogenVentingCalculator />);
    fireEvent.change(screen.getByLabelText(/Number of Cells/i), {
      target: { value: "48" },
    });
    expect(mockSetNumCells).toHaveBeenCalledWith("48");
  });

  it("hides the hybrid fan configuration when ventilation type is Natural", () => {
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.queryByText(/FAN CONFIGURATION/i)).toBeNull();
  });

  it("shows the hybrid fan configuration when ventilation type is Hybrid", () => {
    mockHookOverrides.value = { ventilationType: "Hybrid" };
    render(<CosmicHydrogenVentingCalculator />);
    expect(screen.getByText(/FAN CONFIGURATION/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Fan Flow Margin/i)).toBeInTheDocument();
  });

  it("section wrappers drop horizontal padding below md (#239 D2)", () => {
    render(<CosmicHydrogenVentingCalculator />);
    for (const heading of ["Battery Type", "Room Dimensions", "Ventilation Type"]) {
      const wrapper = screen.getByText(heading).parentElement;
      expect(wrapper).not.toBeNull();
      const tokens = (wrapper!.className ?? "").split(/\s+/).filter(Boolean);
      expect(tokens).not.toContain("px-6");
      expect(tokens).toContain("-mx-4");
      expect(tokens).toContain("md:mx-0");
      expect(tokens).toContain("md:px-6");
    }
  });

  it("contains no scaffold placeholder markers (FR-form-2)", () => {
    const { container } = render(<CosmicHydrogenVentingCalculator />);
    const html = container.innerHTML;
    expect(html).not.toMatch(/SCAFFOLD/i);
    expect(html).not.toMatch(/PHASE [AB]/i);
    expect(html).not.toMatch(/wire from/i);
    expect(html).not.toMatch(/Sprint 2A/i);
  });
});
