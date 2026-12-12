// @vitest-environment jsdom
// EBATT-413 Sprint 3 — the Aging Factor control on the Cosmic IEEE 485
// calculator, plus the claim-parity correction to the chemistry reference line.
//
// Harness note: the state-hook mock and the satellite mocks below are copied
// VERBATIM from CosmicIEEE485SizingCalculator.test.tsx. Do not prune entries
// that look unused — a missing one surfaces as an unrelated child component
// throwing during render, not as a clear "missing mock" error.
//
// Scope note: with the state hook mocked there is no real calculateCapacity and
// therefore no request body to inspect, so this file proves the control ->
// setAgingFactor leg only. The hook-state -> request-body leg is pinned by
// Sprint 2's useIEEE485CalculatorState tests, the body -> engine leg by
// scripts/verify-ebatt-413-aging-factor-runtime.ts (T2), and the on-screen
// "capacity visibly moves" leg is a declared gap deferred to Sprint 4.
import {
  describe,
  it,
  expect,
  vi,
  afterEach,
  beforeAll,
  beforeEach,
} from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

const mockSetAgingFactor = vi.hoisted(() => vi.fn());
const mockHookOverrides = vi.hoisted(
  () => ({ value: {} as Record<string, unknown> }),
);
const defaultLoads: LoadStep[] = [
  {
    id: 1,
    type: "dc",
    power: 0,
    current: 10,
    startTime: 0,
    endTime: 1,
    duration: 1,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "",
  },
];

vi.mock("@/hooks/useIEEE485CalculatorState", () => ({
  useIEEE485CalculatorState: () => ({
    batteryType: "vrla",
    industry: "dataCenter",
    systemVoltage: "48",
    temperature: "25",
    designMargin: "1.15",
    agingFactor: "",
    selectedBattery: null,
    selectedBatteryDischargeRates: null,
    showBatteryPicker: false,
    showDischargeRates: false,
    selectionResult: null,
    selectionLoading: false,
    selectionError: null,
    loads: defaultLoads,
    calculatedCapacity: null,
    calculationDetails: null,
    warnings: [],
    ieee485Result: null,
    isCalculating: false,
    expandedSections: new Set<string>(),
    chartDataUrl: null,
    isClient: true,
    isChartMounted: false,
    setBatteryType: vi.fn(),
    setIndustry: vi.fn(),
    setSystemVoltage: vi.fn(),
    setTemperature: vi.fn(),
    setDesignMargin: vi.fn(),
    setAgingFactor: mockSetAgingFactor,
    setLoads: vi.fn(),
    setShowBatteryPicker: vi.fn(),
    setShowDischargeRates: vi.fn(),
    isAuthenticatedRef: { current: false },
    designMarginError: null,
    agingFactorError: null,
    availableVoltages: [48, 110, 220],
    chartData: [],
    toggleSection: vi.fn(),
    handleBatterySelected: vi.fn(),
    handleCatalogBatterySelected: vi.fn(),
    handleClearBattery: vi.fn(),
    handleFindBestBattery: vi.fn(),
    addLoad: vi.fn(),
    removeLoad: vi.fn(),
    updateLoad: vi.fn(),
    handleVoltageChange: vi.fn(),
    calculateCapacity: vi.fn(),
    getChartDataURL: vi.fn(),
    generateLoadProfileData: vi.fn(),
    calculateCurrent: vi.fn(),
    ...mockHookOverrides.value,
  }),
}));

const mockWfState = vi.hoisted(
  () => ({ value: null as null | { workflowId?: string; stepStatus?: string } }),
);
vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: mockWfState.value, reportResult: vi.fn() }),
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: null,
    listProjects: async () => [],
    activate: async () => {},
  }),
  useActiveProject: () => null,
}));
vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => ({
    saved: null,
    banner: null,
    saveDraft: vi.fn(),
    saveProUpgrade: vi.fn(),
  }),
  predictNextRevisionLetter: (_l: string | undefined) => "B",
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
  mapWorkflowToIEEE485Inputs: vi.fn(() => null as null | Record<string, unknown>),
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

// floating-ui's autoUpdate (used by MethodHint) constructs a ResizeObserver;
// jsdom does not provide one.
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

const AGING_INPUT_ID = "aging-factor-input";

/**
 * The MethodHint trigger sitting inside the control's <label> carries the
 * accessible name "How Aging factor is calculated", which also matches
 * /Aging Factor/i — hence the `selector: "input"` narrowing. Without it
 * getByLabelText reports "found multiple elements".
 */
function agingInput(): HTMLInputElement {
  return screen.getByLabelText(/Aging Factor/i, {
    selector: "input",
  }) as HTMLInputElement;
}
const COMPONENT_SOURCE_PATH = resolve(
  process.cwd(),
  "src/components/tools/CosmicIEEE485SizingCalculator.tsx",
);
const TILES_SOURCE_PATH = resolve(
  process.cwd(),
  "src/components/tools/IEEE485ResultTiles.tsx",
);

/** The chemistry reference paragraph — the one carrying "Max DOD:". */
function referenceParagraph(container: HTMLElement): HTMLParagraphElement {
  const found = Array.from(container.querySelectorAll("p")).find((p) =>
    p.textContent?.includes("Max DOD:"),
  );
  expect(found, "reference paragraph containing 'Max DOD:' not found").toBeTruthy();
  return found as HTMLParagraphElement;
}

describe("CosmicIEEE485SizingCalculator — Aging Factor input (EBATT-413 Sprint 3)", () => {
  beforeEach(() => {
    mockHookOverrides.value = {};
    mockSetAgingFactor.mockClear();
  });

  it("renders an enabled number input labelled 'Aging Factor'", () => {
    render(<CosmicIEEE485SizingCalculator />);
    const input = agingInput();
    expect(input).toBeInTheDocument();
    expect(input.id).toBe(AGING_INPUT_ID);
    expect(input.tagName).toBe("INPUT");
    expect(input.type).toBe("number");
    expect(input.disabled).toBe(false);
  });

  it("bounds the control to the schema's 1.0-2.0 range with a 0.05 step", () => {
    render(<CosmicIEEE485SizingCalculator />);
    const input = agingInput();
    expect(input).toHaveAttribute("min", "1");
    expect(input).toHaveAttribute("max", "2");
    expect(input).toHaveAttribute("step", "0.05");
  });

  it("converts a typed 1.5 to the string '1.5' for setAgingFactor", () => {
    render(<CosmicIEEE485SizingCalculator />);
    fireEvent.change(agingInput(), {
      target: { value: "1.5" },
    });
    expect(mockSetAgingFactor).toHaveBeenCalledWith("1.5");
  });

  it("clearing the input signals '' — use the chemistry default", () => {
    mockHookOverrides.value = { agingFactor: "1.5" };
    render(<CosmicIEEE485SizingCalculator />);
    fireEvent.change(agingInput(), {
      target: { value: "" },
    });
    expect(mockSetAgingFactor).toHaveBeenCalledWith("");
  });

  it("surfaces agingFactorError as aria-invalid plus a rendered message", () => {
    const message =
      "Enter an aging factor between 1.0 and 2.0, or leave blank to use the chemistry default.";
    mockHookOverrides.value = { agingFactor: "0.9", agingFactorError: message };
    render(<CosmicIEEE485SizingCalculator />);
    const input = agingInput();
    expect(input).toHaveAttribute("aria-invalid", "true");
    // Exactly one rendering — NumberInput owns the message; the component must
    // not also hand-roll a role="alert" copy of it.
    expect(screen.getAllByText(message)).toHaveLength(1);
  });

  it("carries no aria-invalid when agingFactorError is null", () => {
    render(<CosmicIEEE485SizingCalculator />);
    expect(agingInput()).not.toHaveAttribute("aria-invalid");
  });

  it("no longer presents the aging factor as a fixed chemistry constant, while keeping Max DOD and Peukert N rendered", () => {
    const { container } = render(<CosmicIEEE485SizingCalculator />);
    const para = referenceParagraph(container);
    expect(para.textContent).not.toContain("Aging Factor");
    expect(para.textContent).toContain("Max DOD:");
    expect(para.textContent).toContain("Peukert N:");
    // VRLA display values, kept so the later displayed-parameter work has an anchor.
    expect(para.textContent).toContain("70%");
    expect(para.textContent).toContain("1.15");
  });

  it("leaves the Design Margin control and its percent conversion untouched", () => {
    const { container } = render(<CosmicIEEE485SizingCalculator />);
    expect(container.querySelector("#design-margin-input")).not.toBeNull();
    const source = readFileSync(COMPONENT_SOURCE_PATH, "utf-8");
    const tilesSource = readFileSync(TILES_SOURCE_PATH, "utf-8");
    // Exactly three helper sites across the two files, not merely present: the
    // same pin ieee485-cosmic-legacy-delta holds on this projection, restated at
    // this sprint's boundary so a reflow that duplicated or moved the Design
    // Margin input fails here too. EBATT-485 (#717) routed three Cosmic display
    // sites onto the helper the input already used: the summary chip, the input
    // (from #704) and the results list. EBATT-930 Sprint 1 moved the results-list
    // site into IEEE485ResultTiles.tsx, so Cosmic now has 2 (chip + input) and
    // the tiles file has 1. Two occurrences ⇒ split length 3; one ⇒ 2.
    expect(source.split("marginFactorToPercent(parseFloat(designMargin))")).toHaveLength(3);
    expect(tilesSource.split("marginFactorToPercent(parseFloat(designMargin))")).toHaveLength(2);
  });

  it("keeps exactly one ieee485-aging-factor hint, now on the control's label", () => {
    render(<CosmicIEEE485SizingCalculator />);
    // Singular getByTestId: it throws on zero matches (hint deleted rather than
    // moved) and on two (a copy left behind in the reference paragraph). Both
    // are contract breaks for ieee485-methodology-claims-guard G8 and
    // cosmic-ieee485-methodology.test.tsx.
    const hint = screen.getByTestId("method-hint-ieee485-aging-factor");
    expect(hint).toBeInTheDocument();
    expect(hint.closest("label")?.getAttribute("for")).toBe(AGING_INPUT_ID);
  });

  it("round-trips the hook's agingFactor into the input value", () => {
    mockHookOverrides.value = { agingFactor: "1.5" };
    const { unmount } = render(<CosmicIEEE485SizingCalculator />);
    expect(agingInput()).toHaveValue(1.5);
    unmount();

    mockHookOverrides.value = { agingFactor: "" };
    render(<CosmicIEEE485SizingCalculator />);
    // Empty, not NaN and not 0 — blank is the "omit it" signal.
    const blank = agingInput();
    expect(blank.value).toBe("");
  });
});
