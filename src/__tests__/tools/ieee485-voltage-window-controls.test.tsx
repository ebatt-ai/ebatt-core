// @vitest-environment jsdom
/**
 * ieee485-voltage-window-controls — EBATT-441 Sprint 5
 *
 * The four ADR-019 voltage-window controls, on BOTH calculator variants.
 *
 * Harness note: the mock preamble is copied from
 * `ieee485-cosmic-legacy-parity.test.tsx`, which is the proven set for rendering
 * BOTH variants in one module. Do not prune entries that look unused — a missing
 * one surfaces as an unrelated child component throwing during render, not as a
 * clear "missing mock" error.
 *
 * SCOPE, stated rather than implied: the state hook is mocked here, so there is
 * no real `calculateCapacity` and therefore no request body to inspect. This
 * file proves the control -> setter leg and the cross-variant label identity
 * only. The state -> request-body leg (spec §5 Sprint 5 tests 2 and 6) is pinned
 * in `src/__tests__/hooks/useIEEE485CalculatorState.test.tsx`, because `vi.mock`
 * is hoisted and module-scoped: one module cannot both mock a hook and exercise
 * it. The authoritative Cosmic<->Legacy coverage check remains the parity guard.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { IEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import {
  DEFAULT_EODV_VPC,
  CONSTRUCTION_VOLTAGES,
} from "@/lib/calculations/shared/voltage-tables";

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

// ─── The four controls, as one table ─────────────────────────────────────────
//
// LABEL TEXT IS THE PARITY IDENTITY. `ieee485-parity-manifest.ts:33-35` keys a
// control on the normalised accessible name, so these strings must be
// byte-identical across the two variants. Units live in Cosmic's `suffix` /
// Legacy's `unit`, both of which sit outside the label.
const CONTROLS = [
  { label: "End-of-Discharge Voltage", id: "eodv-input", name: "endOfDischargeVoltage", setter: "setEndOfDischargeVoltage" },
  { label: "Equalizing Voltage", id: "equalize-voltage-input", name: "equalizeVoltage", setter: "setEqualizeVoltage" },
  { label: "Minimum Load Operating Voltage", id: "min-operating-voltage-input", name: "minOperatingVoltage", setter: "setMinOperatingVoltage" },
  { label: "Maximum Charge Voltage", id: "max-charge-voltage-input", name: "maxChargeVoltage", setter: "setMaxChargeVoltage" },
] as const;

/** Settles `next/dynamic` children; three flushes per the parity harness. */
async function settle(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/** Cosmic uses `<label htmlFor>`, so the standard accessible-name query works. */
function cosmicInputFor(label: string): HTMLInputElement {
  return screen.getByLabelText(label, { selector: "input" }) as HTMLInputElement;
}

/**
 * Legacy's local `NumberInput` (LegacyIEEE485SizingCalculator.tsx:181-215)
 * renders `<label>` as a PRECEDING SIBLING of the `<div>` holding the `<input>`,
 * with no `for` attribute. React Testing Library's `getByLabelText` does not
 * implement that structural fallback; `ieee485-parity-manifest.ts:107-130` does,
 * which is why the parity guard sees these controls and RTL does not. Walk from
 * the label text down, the shipped idiom at
 * `ieee485-design-margin.test.tsx:100-112`.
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

describe("IEEE 485 voltage-window controls (EBATT-441 Sprint 5)", () => {
  beforeEach(() => {
    stateBox.value = {};
  });

  it("1. Cosmic renders all four controls, labelled, enabled and editable", async () => {
    render(<CosmicIEEE485SizingCalculator />);
    await settle();

    for (const c of CONTROLS) {
      const input = cosmicInputFor(c.label);
      expect(input).toBeInTheDocument();
      expect(input.tagName).toBe("INPUT");
      expect(input.type).toBe("number");
      expect(input.disabled).toBe(false);
    }
  });

  it("2. Cosmic ids and names match the request-body key spelling", async () => {
    render(<CosmicIEEE485SizingCalculator />);
    await settle();

    for (const c of CONTROLS) {
      const input = cosmicInputFor(c.label);
      expect({ label: c.label, id: input.id, name: input.name }).toEqual({
        label: c.label,
        id: c.id,
        name: c.name,
      });
    }
  });

  it("3. editing a Cosmic control calls its setter with the typed string", async () => {
    const setters = {
      setEndOfDischargeVoltage: vi.fn(),
      setEqualizeVoltage: vi.fn(),
      setMinOperatingVoltage: vi.fn(),
      setMaxChargeVoltage: vi.fn(),
    };
    stateBox.value = setters;
    render(<CosmicIEEE485SizingCalculator />);
    await settle();

    fireEvent.change(cosmicInputFor("End-of-Discharge Voltage"), { target: { value: "1.75" } });
    expect(setters.setEndOfDischargeVoltage).toHaveBeenCalledWith("1.75");

    fireEvent.change(cosmicInputFor("Minimum Load Operating Voltage"), { target: { value: "43.2" } });
    expect(setters.setMinOperatingVoltage).toHaveBeenCalledWith("43.2");
  });

  it("4. helper text is DERIVED from the ADR-019 tables, not restated", async () => {
    const { container } = render(<CosmicIEEE485SizingCalculator />);
    await settle();
    const text = container.textContent ?? "";

    // Spec §5 Sprint 5 test 4: the blank-EODV helper names the default and
    // cites ADR-019. `1.85` is read from the table, so this cannot drift.
    expect(DEFAULT_EODV_VPC.vrla).toBe(1.85);
    expect(text).toContain(`default of ${DEFAULT_EODV_VPC.vrla} V/cell`);
    expect(text).toContain("ADR-019 (a)");

    // ADR-019 (b): the equalize reference lists the CONSTRUCTIONS admissible for
    // the selected chemistry, so the engineer picks one rather than the tool
    // guessing (spec §4.1). Derived from CONSTRUCTION_VOLTAGES.
    const vrlaRows = CONSTRUCTION_VOLTAGES.filter((c) =>
      (c.appliesTo as readonly string[]).includes("vrla"),
    );
    expect(vrlaRows.length).toBeGreaterThan(0);
    for (const row of vrlaRows) {
      expect(text).toContain(`${row.construction} ${row.equalizeVpc ?? "none required"}`);
    }
    expect(text).toContain("No default is inferred.");
  });

  it("5. Legacy renders the same four controls, by the same label strings", async () => {
    render(<LegacyIEEE485SizingCalculator />);
    await settle();

    for (const c of CONTROLS) {
      const input = legacyInputFor(c.label);
      expect(input).toBeInTheDocument();
      expect(input.type).toBe("number");
      expect(input.disabled).toBe(false);
    }
  });

  it("6. editing a Legacy control calls its setter with the typed string", async () => {
    const setters = {
      setEndOfDischargeVoltage: vi.fn(),
      setEqualizeVoltage: vi.fn(),
      setMinOperatingVoltage: vi.fn(),
      setMaxChargeVoltage: vi.fn(),
    };
    stateBox.value = setters;
    render(<LegacyIEEE485SizingCalculator />);
    await settle();

    fireEvent.change(legacyInputFor("Equalizing Voltage"), { target: { value: "2.40" } });
    expect(setters.setEqualizeVoltage).toHaveBeenCalledWith("2.40");

    fireEvent.change(legacyInputFor("Maximum Charge Voltage"), { target: { value: "56" } });
    expect(setters.setMaxChargeVoltage).toHaveBeenCalledWith("56");
  });

  it("7. the four accessible names are IDENTICAL across the two variants", async () => {
    // A cheap in-file falsifier for the constraint the Cosmic<->Legacy parity
    // guard enforces authoritatively: identity is the normalised accessible
    // name, so divergent label text here reports a Legacy input Cosmic does not
    // cover. If this reddens, fix the LABEL TEXT — never the parity manifest and
    // never the exclusion ledger.
    // Both variants are keyed on the SAME source of truth: the exact text of a
    // <label> element that names a number input. That is the string the parity
    // manifest normalises, so this compares like with like across the two
    // different DOM shapes (Cosmic `for=`, Legacy preceding sibling).
    const namesOf = async (
      el: React.ReactElement,
      resolve: (label: string) => HTMLInputElement,
    ): Promise<string[]> => {
      const { unmount } = render(el);
      await settle();
      const found = CONTROLS.map((c) => {
        try {
          return resolve(c.label) ? c.label : `MISSING: ${c.label}`;
        } catch {
          return `MISSING: ${c.label}`;
        }
      });
      unmount();
      return found;
    };

    const cosmic = await namesOf(<CosmicIEEE485SizingCalculator />, cosmicInputFor);
    const legacy = await namesOf(<LegacyIEEE485SizingCalculator />, legacyInputFor);

    expect(cosmic).toEqual(CONTROLS.map((c) => c.label));
    expect(legacy).toEqual(cosmic);
  });
});
