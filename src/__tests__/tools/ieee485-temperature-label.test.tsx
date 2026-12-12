// @vitest-environment jsdom
/**
 * ieee485-temperature-label — EBATT-787 Sprint 2 (#829, ruling G)
 *
 * The temperature input is "Lowest expected electrolyte temperature" with its
 * 25 °C hint in BOTH calculator variants (case 8), the API schema documents the
 * same basis (case 9), the compensation block is MOUNTED in both variants, not
 * only renderable in isolation (case 10, prior learning EBATT-456), and the AI
 * review prompts name the basis (case 11, operator amendment 4).
 *
 * Harness note: the mock preamble is copied from
 * `ieee485-voltage-window-controls.test.tsx`, itself copied from
 * `ieee485-cosmic-legacy-parity.test.tsx`. Do not prune entries that look
 * unused — a missing one surfaces as an unrelated child component throwing
 * during render, not as a clear "missing mock" error.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { IEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import {
  TEMPERATURE_INPUT_HINT,
  TEMPERATURE_INPUT_LABEL,
} from "@/lib/calculations/shared/temperature-basis-copy";
import type { ChargeVoltageCompensation } from "@/lib/calculations/shared/temperature-compensation";
import { IEEE485_RESULT_STUB } from "./ieee485-parity-fixture";

// ─── Mock preamble ───────────────────────────────────────────────────────────

const stateBox = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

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
  return { useAuthenticatedPDFDownload: () => f.pdfDownloadMock() };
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

import { CosmicIEEE485SizingCalculator } from "@/components/tools/CosmicIEEE485SizingCalculator";
import { LegacyIEEE485SizingCalculator } from "@/components/tools/LegacyIEEE485SizingCalculator";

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

/** Settles `next/dynamic` children; three flushes per the parity harness. */
async function settle(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/**
 * Legacy's local `NumberInput` renders `<label>` as a PRECEDING SIBLING of the
 * `<div>` holding the `<input>`, with no `for` attribute, so RTL's
 * `getByLabelText` cannot find it. Walk from the label text down, the idiom in
 * `ieee485-voltage-window-controls.test.tsx`. EXACT string, never a regex: the
 * summary `<li>` also starts with the label.
 */
function legacyInputFor(label: string): HTMLInputElement {
  const labelEl = screen.getByText(label);
  const wrapper = labelEl.parentElement;
  if (!wrapper) throw new Error(`Legacy wrapper not found for "${label}"`);
  const input = wrapper.querySelector("input[type='number']");
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`Legacy input not found for "${label}"`);
  }
  return input;
}

/** Spec §4.4: VRLA at 5 °C, equalize 2.35, maximum 56.4 (24 cells). */
const BREACH: ChargeVoltageCompensation = {
  kind: "compensated",
  temperatureC: 5,
  referenceTemperatureC: 25,
  tempcoVPerCellPerC: -0.003,
  floatVpcAtReference: 2.25,
  floatVpc: 2.31,
  equalizeVpcAtReference: 2.35,
  equalizeVpc: 2.41,
  upperBoundAtTemperature: {
    satisfied: false,
    stringVoltage: 57.84,
    limitVoltage: 56.4,
    marginVolts: -1.44,
    message:
      "24 cells at 2.41 V/cell equalizing give 57.84 V against a maximum of 56.4 V (ADR-019 (c)).",
  },
};

const LABEL = "Lowest expected electrolyte temperature";

describe("EBATT-787 — temperature input label and hint (case 8)", () => {
  beforeEach(() => {
    stateBox.value = {};
  });

  it("8. the copy constant is the ruling G label", () => {
    expect(TEMPERATURE_INPUT_LABEL).toBe(LABEL);
  });

  it("8. Cosmic labels #temperature-input with the basis and shows the 25 °C hint", async () => {
    render(<CosmicIEEE485SizingCalculator />);
    await settle();

    const input = screen.getByLabelText(LABEL, { selector: "input" });
    expect(input.id).toBe("temperature-input");
    expect(screen.queryByText(/operating temperature/i)).toBeNull();
    expect(screen.getByText(TEMPERATURE_INPUT_HINT)).toBeInTheDocument();
    expect(TEMPERATURE_INPUT_HINT).toContain("25 °C");
  });

  it("8. Legacy labels the input with the basis and its note opens with the hint", async () => {
    render(<LegacyIEEE485SizingCalculator />);
    await settle();

    const input = legacyInputFor(LABEL);
    expect(input).toBeInTheDocument();
    expect(screen.queryByText(/operating temperature/i)).toBeNull();
    const note = input.closest("div.mb-4")?.querySelector("p");
    expect(note?.textContent?.startsWith(`${TEMPERATURE_INPUT_HINT} Recommended:`)).toBe(true);
  });
});

describe("EBATT-787 — ieee485InputSchema documents the basis (case 9)", () => {
  /** One VRLA 0.5 kW 0-480 min DC load, no `temperature` (inlined: the schema
   *  test file exports no helper). */
  const minimalBody = {
    loads: [
      {
        id: 1,
        type: "dc",
        power: 0.5,
        current: 10.416667,
        startTime: 0,
        endTime: 480,
        duration: 480,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: "EBATT-787 schema test load",
      },
    ],
    batteryType: "vrla",
  };

  it("9. should default temperature to 25 and describe it as the lowest expected electrolyte temperature", () => {
    expect(ieee485InputSchema.parse(minimalBody).temperature).toBe(25);
    const temperature = ieee485InputSchema.shape.temperature.description ?? "";
    expect(temperature).toMatch(/lowest expected electrolyte temperature/i);
    expect(temperature).toContain("25 °C");
    const equalize = ieee485InputSchema.shape.equalizeVoltage.description ?? "";
    expect(equalize).toContain("25 °C");
  });
});

describe("EBATT-787 — the compensation block is mounted in both variants (case 10)", () => {
  const WITH_BLOCK: Partial<IEEE485CalculatorState> = {
    ieee485Result: { ...IEEE485_RESULT_STUB, chargeVoltageCompensation: BREACH },
    // Unlocks Legacy's Calculation Results accordion (as the parity test does).
    calculatedCapacity: 100,
  };
  const WITHOUT_BLOCK: Partial<IEEE485CalculatorState> = {
    ieee485Result: IEEE485_RESULT_STUB,
    calculatedCapacity: 100,
  };

  const VARIANTS = [
    ["cosmic", CosmicIEEE485SizingCalculator],
    ["legacy", LegacyIEEE485SizingCalculator],
  ] as const;

  it.each(VARIANTS)("10. %s: renders the block with three lines from the result", async (_v, View) => {
    stateBox.value = WITH_BLOCK as Record<string, unknown>;
    render(<View />);
    await settle();

    const block = screen.getByTestId("ieee485-charge-compensation");
    expect(within(block).getAllByTestId("ieee485-charge-compensation-line")).toHaveLength(3);
  });

  it.each(VARIANTS)("10. %s: renders no block for a stored result without the key", async (_v, View) => {
    stateBox.value = WITHOUT_BLOCK as Record<string, unknown>;
    render(<View />);
    await settle();

    // Presence anchor: the sibling rating-basis block is mounted from the same result.
    expect(screen.getByTestId("ieee485-rating-basis")).toBeInTheDocument();
    expect(screen.queryByTestId("ieee485-charge-compensation")).toBeNull();
  });
});

describe("EBATT-787 — AI review prompts name the basis (case 11, amendment 4)", () => {
  const SOURCES = [
    "src/components/tools/CosmicIEEE485SizingCalculator.tsx",
    "src/components/tools/LegacyIEEE485SizingCalculator.tsx",
  ];

  it.each(SOURCES)("11. %s has no `ambient=` and names the lowest expected electrolyte temperature", (file) => {
    const source = readFileSync(join(process.cwd(), file), "utf8");
    expect(source).not.toContain("ambient=");
    expect(source).toContain("lowest expected electrolyte temperature=${temperature}°C");
  });
});
