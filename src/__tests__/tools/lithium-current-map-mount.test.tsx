// @vitest-environment jsdom
/**
 * EBATT-965 — the guarded mount of the current-map grid (Sprint 6 of 6).
 *
 * Proves SPEC §4.7's four render conditions on the Cosmic calculator: an authenticated caller,
 * the lithium tile, a catalogue (not user) pick and a numeric id. The grid itself is mocked, so
 * this file makes no fetch; its behaviour lives in lithium-current-map-grid.test.tsx.
 *
 * Mock preamble copied from ieee485-temperature-label.test.tsx (itself from
 * ieee485-cosmic-legacy-parity.test.tsx). A missing entry surfaces as an unrelated child throwing
 * during render, so do not prune ones that look unused.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { IEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import type { PickerBattery } from "@/lib/batteries/schemas";

const stateBox = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const authBox = vi.hoisted(() => ({ isAuthenticated: true }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(), replace: vi.fn(), refresh: vi.fn(),
    back: vi.fn(), forward: vi.fn(), prefetch: vi.fn(),
  }),
}));
vi.mock("@/components/ui/ToastProvider", () => ({
  useToast: () => ({ ok: vi.fn(), warn: vi.fn(), fault: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock("@/hooks/useIEEE485CalculatorState", async () => {
  const f = await import("./ieee485-parity-fixture");
  return {
    useIEEE485CalculatorState: () =>
      f.calculatorStateMock(stateBox.value as Partial<IEEE485CalculatorState>),
  };
});
vi.mock("@/hooks/useAuthenticatedPDFDownload", async () => {
  const f = await import("./ieee485-parity-fixture");
  return {
    useAuthenticatedPDFDownload: () =>
      f.pdfDownloadMock({ authentication: { isAuthenticated: authBox.isAuthenticated } }),
  };
});
vi.mock("@/hooks/useProjectContext", async () => {
  const f = await import("./ieee485-parity-fixture");
  const cached = f.projectContextMock(null);
  return {
    useProjectContext: () => cached.useProjectContext(),
    useActiveProject: () => cached.useActiveProject(),
  };
});
vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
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
vi.mock("@/lib/project-workflow/calculator-bridge", () => ({
  mapWorkflowToIEEE485Inputs: vi.fn(() => null),
}));
vi.mock("@/lib/project-context/calculator-hydrate", () => ({
  hydrateIEEE485FromProject: (_p: unknown, defaults: Record<string, string>) => defaults,
  buildIEEE485Patch: () => ({}),
}));
vi.mock("@/lib/wizard/recommendations", () => ({
  getNextStepFor: () => ({
    recommendedNext: { label: "Next Step", href: "/next", icon: null, intent: null },
    alsoOption: undefined,
  }),
}));
vi.mock("@/components/workflow/WorkflowProgressBar", () => ({
  WorkflowProgressBar: () => <div data-testid="workflow-progress-bar" />,
}));
vi.mock("@/components/batteries/BatteryPickerModal", () => ({ default: () => null }));
vi.mock("@/components/batteries/BatterySelectionResults", () => ({
  default: () => <div data-testid="battery-selection-results" />,
}));
vi.mock("@/components/expert/AskAnExpertModal", () => ({ default: () => null }));
vi.mock("@/components/tools/LeadCaptureForm", () => ({ LeadCaptureForm: () => null }));
vi.mock("@/components/tools/TierSelectionModal", () => ({ TierSelectionModal: () => null }));
vi.mock("@/components/wizard/NextStepCard", () => ({ default: () => null }));
// These import `@react-pdf/renderer` at module scope.
vi.mock("@/components/tools/IEEE485ComplianceCertDownload", () => ({
  default: () => <div data-testid="cert-stub" />,
}));
vi.mock("@/components/tools/SingleLineDiagramDownload", () => ({
  default: () => <div data-testid="sld-download-stub" />,
}));
vi.mock("@/components/tools/SLDSaveButton", () => ({
  SLDSaveButton: () => <div data-testid="sld-save-stub" />,
}));
vi.mock("@/components/tools/LithiumCurrentMapGrid", () => ({
  LithiumCurrentMapGrid: ({ batteryId }: { batteryId: number }) => (
    <div data-testid="current-map-grid" data-battery-id={batteryId} />
  ),
}));

import { CosmicIEEE485SizingCalculator } from "@/components/tools/CosmicIEEE485SizingCalculator";

// floating-ui's autoUpdate (used by MethodHint) constructs a ResizeObserver; jsdom does not.
beforeAll(() => {
  if (typeof window.ResizeObserver === "undefined") {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

afterEach(cleanup);

/** The fictional catalogue module (same shape useIEEE485CalculatorState.test.tsx pins). */
const BATTERY: PickerBattery = {
  id: 965230,
  source: "catalog",
  manufacturer: "RA965 Labs",
  model_name: "RA965-LFP-230",
  product_range: null,
  chemistry: "LiFePO4",
  nominal_voltage: 51.2,
  cell_count: 16,
  nominal_capacity_ah: 230,
  weight_kg: null,
  dimensions: { length_mm: 0, width_mm: 0, height_mm: 0 },
  design_life_years: null,
};

beforeEach(() => {
  stateBox.value = { batteryType: "lithium", selectedBattery: BATTERY };
  authBox.isAuthenticated = true;
});

describe("CosmicIEEE485SizingCalculator — current-map mount guard", () => {
  it("mounts the grid for an authenticated caller on the lithium tile with a catalogue battery", () => {
    render(<CosmicIEEE485SizingCalculator />);

    const grid = screen.getByTestId("current-map-grid");
    expect(grid).toBeInTheDocument();
    expect(grid).toHaveAttribute("data-battery-id", "965230");
  });

  it("mounts nothing when the caller is not authenticated", () => {
    authBox.isAuthenticated = false;
    render(<CosmicIEEE485SizingCalculator />);

    expect(screen.queryByTestId("current-map-grid")).not.toBeInTheDocument();
  });

  it("mounts nothing when no battery is selected", () => {
    stateBox.value = { batteryType: "lithium", selectedBattery: null };
    render(<CosmicIEEE485SizingCalculator />);

    expect(screen.queryByTestId("current-map-grid")).not.toBeInTheDocument();
  });

  it("mounts nothing for a user battery even on the lithium tile", () => {
    stateBox.value = {
      batteryType: "lithium",
      selectedBattery: { ...BATTERY, id: "user-1", source: "user" },
    };
    render(<CosmicIEEE485SizingCalculator />);

    expect(screen.queryByTestId("current-map-grid")).not.toBeInTheDocument();
  });

  it("mounts nothing on a non-lithium tile with the catalogue battery selected", () => {
    stateBox.value = { batteryType: "vrla", selectedBattery: BATTERY };
    render(<CosmicIEEE485SizingCalculator />);

    expect(screen.queryByTestId("current-map-grid")).not.toBeInTheDocument();
  });
});
