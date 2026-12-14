// @vitest-environment jsdom
/**
 * EBATT-993 Sprint 3 — both IEEE 485 calculator skins on a NiCd result
 * (spec §4.4–§4.6, §5 S3 cases 1–6, operator amendments 5a/5b/6).
 *
 * Renders BOTH skins under one mocked hook state, using the
 * `ieee485-cosmic-legacy-parity.test.tsx` preamble shape, so the method block,
 * the kicker/heading ternaries, the cell-count attribution and the provenance /
 * first-note branches are proven on the real components — not on a copy of the
 * copy. The VRLA, stored pre-964 NiCd and lithium cases are the byte-identity
 * controls.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { IEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import type { IEEE485Result } from "../../../generated/types";

// The datasheet-Kt module lives under `server/`; imported only for the engine's
// own first-note sentence. Unrelated to the client render.
vi.mock("server-only", () => ({}));

const stateBox = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const projectBox = vi.hoisted(() => ({ value: "p1" as string | null }));

// ─── Mock preamble (same shape as ieee485-cosmic-legacy-parity.test.tsx) ─────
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
  let cachedId: string | null | undefined;
  let cached: ReturnType<typeof f.projectContextMock>;
  const mod = () => {
    if (cachedId !== projectBox.value) {
      cachedId = projectBox.value;
      cached = f.projectContextMock(projectBox.value);
    }
    return cached;
  };
  return {
    useProjectContext: () => mod().useProjectContext(),
    useActiveProject: () => mod().useActiveProject(),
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
vi.mock("@/components/tools/IEEE485ComplianceCertDownload", () => ({
  default: () => <div data-testid="cert-stub" />,
}));
vi.mock("@/components/tools/SingleLineDiagramDownload", () => ({
  default: () => <div data-testid="sld-stub" />,
}));
vi.mock("@/components/tools/SLDSaveButton", () => ({
  SLDSaveButton: () => <div data-testid="sld-save-stub" />,
}));
vi.mock("@/components/tools/LithiumSizingSummary", () => ({
  LithiumSizingSummary: () => <div data-testid="lithium-summary-stub" />,
}));

import { CosmicIEEE485SizingCalculator } from "@/components/tools/CosmicIEEE485SizingCalculator";
import { LegacyIEEE485SizingCalculator } from "@/components/tools/LegacyIEEE485SizingCalculator";
import { IEEE485NicdMethodLine } from "@/components/tools/IEEE485NicdMethodLine";
import { NO_WINDOW_BASIS_NICAD } from "@/components/tools/IEEE485CellCountSummary";
import { IEEE485_RESULT_STUB, calculatorStateMock } from "./ieee485-parity-fixture";
import { GENERIC_ESTIMATE_LABEL } from "@/lib/calculations/shared/ieee485-chemistry-scope";
import {
  NICAD_COMPLIANCE_KICKER,
  NICAD_PROVENANCE_COPY,
  NICAD_RESULT_KICKER,
  NICAD_WORKSHEET_HEADING,
  NICAD_WORKSHEET_KICKER,
} from "@/lib/calculations/shared/nicad-surfaces";
import {
  NICAD_METHOD_NOTE_DATASHEET,
  NICAD_METHOD_NOTE_TABLE,
  NICAD_STATE_OF_CHARGE_NOTE,
  nicadAgeingNote,
} from "@/lib/calculations/shared/nicad-method";
import { SIZING_PROVENANCE_COPY } from "@/lib/calculations/shared/sizing-provenance";
import { NICAD_IEEE1115_KT_BASIS } from "@/lib/calculations/server/tables/kt-nicad-derive";

const BASIS_5_20 = {
  rateHours: 5, refTempC: 20, endCellVoltage: 1, endVoltageAppliedToCapacity: true,
};
const BASIS_8_20 = {
  rateHours: 8, refTempC: 20, endCellVoltage: null, endVoltageAppliedToCapacity: false,
};
const DATASHEET_NOTES = [
  NICAD_IEEE1115_KT_BASIS,
  NICAD_METHOD_NOTE_DATASHEET,
  "Design margin of 15% applied.",
  nicadAgeingNote(1.2, false),
  NICAD_STATE_OF_CHARGE_NOTE,
];
const TABLE_NOTES = [
  GENERIC_ESTIMATE_LABEL,
  NICAD_METHOD_NOTE_TABLE,
  "Design margin of 15% applied.",
  nicadAgeingNote(1.2, false),
  NICAD_STATE_OF_CHARGE_NOTE,
];
const CALC_DETAILS = {
  temperatureFactors: { Kt: 1, adjustedPeukertN: 1.3, tempRateFactor: 1 },
  loadAnalysis: { totalDuration: 60, avgCurrent: 10, peakCurrent: 10, peakToAverageRatio: 1 },
  capacityFactors: { tempMarginAdjustment: 1, effectiveAgingFactor: 1.25, effectiveEfficiency: 0.95, totalMargin: 1.15 },
  finalCapacity: 100,
};

function nicadResult(notes: string[], basis: typeof BASIS_5_20 | typeof BASIS_8_20): IEEE485Result {
  return {
    ...IEEE485_RESULT_STUB,
    complianceNotes: notes,
    capacityRatingBasis: basis,
    sizingProvenance: "out-of-scope-chemistry",
  };
}

function vrlaResult(overrides: Partial<IEEE485Result> = {}): IEEE485Result {
  return {
    ...IEEE485_RESULT_STUB,
    complianceNotes: ["Sized per IEEE 485-2020 duty cycle method"],
    capacityRatingBasis: { rateHours: 8, refTempC: 25, endCellVoltage: 1.8, endVoltageAppliedToCapacity: false },
    sizingProvenance: "catalogue-table",
    ...overrides,
  };
}

function setState(overrides: Partial<IEEE485CalculatorState>): void {
  stateBox.value = calculatorStateMock(overrides) as unknown as Record<string, unknown>;
}

function renderVariant(which: "cosmic" | "legacy"): void {
  render(
    which === "cosmic"
      ? <CosmicIEEE485SizingCalculator />
      : <LegacyIEEE485SizingCalculator />,
  );
}

beforeEach(() => {
  stateBox.value = {};
});
afterEach(() => cleanup());

describe("IEEE485NicdMethodLine — both variants, datasheet and table", () => {
  it("renders C5, 6.5.3 and the printed-rows sentence in both variants", () => {
    for (const variant of ["cosmic", "legacy"] as const) {
      const { unmount } = render(
        <IEEE485NicdMethodLine result={nicadResult(DATASHEET_NOTES, BASIS_5_20)} variant={variant} />,
      );
      const block = screen.getByTestId("ieee485-nicd-method");
      expect(block).toHaveTextContent("C5, 20 °C");
      expect(block).toHaveTextContent("6.5.3");
      expect(block).toHaveTextContent("printed discharge rows");
      unmount();
    }
  });

  it("renders the 8-hour table basis and never C5", () => {
    render(<IEEE485NicdMethodLine result={nicadResult(TABLE_NOTES, BASIS_8_20)} variant="cosmic" />);
    const block = screen.getByTestId("ieee485-nicd-method");
    expect(block).toHaveTextContent("8-hour rate at 20 °C");
    expect(block).toHaveTextContent("generic NiCd table");
    expect(block).not.toHaveTextContent("C5, 20 °C");
  });
});

describe("Cosmic calculator — NiCd result (S3 cases 2, 4)", () => {
  it("labels the result, method notes and worksheet as IEEE 1115", () => {
    setState({
      batteryType: "nicad",
      calculatedCapacity: 100,
      calculationDetails: CALC_DETAILS as never,
      ieee485Result: nicadResult(DATASHEET_NOTES, BASIS_5_20),
    });
    renderVariant("cosmic");
    const panel = within(screen.getByRole("complementary"));

    expect(panel.getByText(NICAD_RESULT_KICKER)).toBeInTheDocument();
    expect(screen.getByText(NICAD_COMPLIANCE_KICKER)).toBeInTheDocument();
    expect(screen.getByText(NICAD_WORKSHEET_KICKER)).toBeInTheDocument();
    expect(screen.getByText(/IEEE Std 1115-2025 6.5.3: the battery is sized/)).toBeInTheDocument();
    expect(screen.getByTestId("ieee485-nicd-method")).toHaveTextContent("C5, 20 °C");
    expect(screen.getByTestId("ieee485-cell-count-basis").textContent).toBe(NO_WINDOW_BASIS_NICAD);

    expect(panel.queryByText("RESULT · IEEE 485")).toBeNull();
    expect(screen.queryByText("IEEE 485-2020 · COMPLIANCE NOTES")).toBeNull();
    expect(document.body.textContent).not.toContain("IEEE 485-2020 §6.4.2");
  });

  it("keeps the IEEE 485 labels for a VRLA result and mounts no method block", () => {
    setState({
      batteryType: "vrla",
      calculatedCapacity: 100,
      calculationDetails: CALC_DETAILS as never,
      ieee485Result: vrlaResult(),
    });
    renderVariant("cosmic");
    const panel = within(screen.getByRole("complementary"));

    expect(panel.getByText("RESULT · IEEE 485")).toBeInTheDocument();
    expect(screen.getByText("IEEE 485-2020 · COMPLIANCE NOTES")).toBeInTheDocument();
    expect(screen.getByText("IEEE 485-2020 · DUTY CYCLE WORKSHEET")).toBeInTheDocument();
    expect(document.body.textContent).toContain(SIZING_PROVENANCE_COPY["catalogue-table"]);
    expect(screen.queryByTestId("ieee485-nicd-method")).toBeNull();
  });

  it("keeps the IEEE 485 labels for a stored pre-964 NiCd result", () => {
    setState({
      batteryType: "nicad",
      calculatedCapacity: 100,
      calculationDetails: CALC_DETAILS as never,
      ieee485Result: vrlaResult({
        complianceNotes: ["Sized per IEEE 485-2020 duty cycle method"],
        capacityRatingBasis: BASIS_8_20,
      }),
    });
    renderVariant("cosmic");
    expect(screen.getByText("RESULT · IEEE 485")).toBeInTheDocument();
    expect(screen.queryByTestId("ieee485-nicd-method")).toBeNull();
  });

  it("keeps the LFP kicker for a lithium result and mounts no method block", () => {
    const lithium = {
      ...IEEE485_RESULT_STUB,
      complianceNotes: ["should not render for lithium"],
      lithiumSizing: {
        methodVersion: "LFP-1",
        provisional: null,
        governedBy: "ampere-hours",
        racks: { racksRequired: 5, racksInstalled: 6, cRateOnRequiredRacks: 0.75 },
        ratedAhOneDecimal: 483,
        factors: {
          endOfLifeFraction: { value: 0.8, source: "default" },
          usableFraction: { value: 0.95, source: "default" },
          designMargin: { value: 0.15, source: "default" },
          continuousC: { value: 1, source: "default" },
        },
      },
    } as unknown as IEEE485Result;
    setState({
      batteryType: "lithium",
      calculatedCapacity: 483,
      calculationDetails: CALC_DETAILS as never,
      ieee485Result: lithium,
    });
    renderVariant("cosmic");
    expect(screen.getByText("RESULT · LFP-1")).toBeInTheDocument();
    expect(screen.queryByTestId("ieee485-nicd-method")).toBeNull();
  });
});

describe("Legacy calculator — NiCd result (S3 case 3)", () => {
  it("labels the notes and worksheet as IEEE 1115 and states the three-method intro", () => {
    setState({
      batteryType: "nicad",
      calculatedCapacity: 100,
      calculationDetails: CALC_DETAILS as never,
      ieee485Result: nicadResult(DATASHEET_NOTES, BASIS_5_20),
    });
    renderVariant("legacy");

    expect(screen.getByText("IEEE Std 1115-2025 Method Notes")).toBeInTheDocument();
    expect(screen.getByText(NICAD_WORKSHEET_HEADING)).toBeInTheDocument();
    expect(screen.getByText(/IEEE Std 1115-2025 6.5.3: the battery is sized/)).toBeInTheDocument();
    expect(screen.getByText(/lead-acid per IEEE Std 485-2020, NiCd per/)).toBeInTheDocument();
    expect(screen.getByTestId("ieee485-nicd-method")).toHaveTextContent("C5, 20 °C");
    expect(screen.getByTestId("ieee485-cell-count-basis").textContent).toBe(NO_WINDOW_BASIS_NICAD);

    expect(screen.queryByText("IEEE 485-2020 Compliance")).toBeNull();
    expect(document.body.textContent).not.toContain("IEEE 485-2020 §6.4.2");
  });

  it("keeps the IEEE 485 headings for a VRLA result", () => {
    setState({
      batteryType: "vrla",
      calculatedCapacity: 100,
      calculationDetails: CALC_DETAILS as never,
      ieee485Result: vrlaResult(),
    });
    renderVariant("legacy");
    expect(screen.getByText("IEEE 485-2020 Compliance")).toBeInTheDocument();
    expect(screen.getByText("IEEE 485-2020 Duty Cycle Worksheet")).toBeInTheDocument();
    expect(screen.queryByTestId("ieee485-nicd-method")).toBeNull();
  });
});

describe("Amendment 5 — provenance box and first-note display filter", () => {
  it.each(["cosmic", "legacy"] as const)(
    "%s shows NICAD_PROVENANCE_COPY (not ADR-016 j.ii) for both NiCd tiers",
    (variant) => {
      for (const result of [
        nicadResult(DATASHEET_NOTES, BASIS_5_20),
        nicadResult(TABLE_NOTES, BASIS_8_20),
      ]) {
        setState({ batteryType: "nicad", calculatedCapacity: 100, calculationDetails: CALC_DETAILS as never, ieee485Result: result });
        const { unmount } = render(
          variant === "cosmic" ? <CosmicIEEE485SizingCalculator /> : <LegacyIEEE485SizingCalculator />,
        );
        expect(document.body.textContent).toContain(NICAD_PROVENANCE_COPY);
        expect(document.body.textContent).not.toContain("ADR-016 (j.ii)");
        unmount();
      }
    },
  );

  it.each(["cosmic", "legacy"] as const)(
    "%s filters the generic-estimate first note for a table-governed NiCd result only",
    (variant) => {
      const renderAs = (result: IEEE485Result) => {
        setState({ batteryType: "nicad", calculatedCapacity: 100, calculationDetails: CALC_DETAILS as never, ieee485Result: result });
        render(
          variant === "cosmic" ? <CosmicIEEE485SizingCalculator /> : <LegacyIEEE485SizingCalculator />,
        );
      };

      renderAs(nicadResult(TABLE_NOTES, BASIS_8_20));
      expect(document.body.textContent).not.toContain(GENERIC_ESTIMATE_LABEL);
      cleanup();

      const datasheet = nicadResult(DATASHEET_NOTES, BASIS_5_20);
      renderAs(datasheet);
      expect(document.body.textContent).toContain(datasheet.complianceNotes[0]);
    },
  );
});

describe("Legacy calculator — header tool name (EBATT-BUGFIX-3501)", () => {
  it("renders the Standby Battery Sizing Calculator h1", () => {
    setState({});
    renderVariant("legacy");
    expect(screen.getAllByText("Standby Battery Sizing Calculator").length).toBeGreaterThanOrEqual(1);
  });
});
