// @vitest-environment jsdom
/**
 * ieee485-section-presentation — EBATT-437 Sprint 4
 *
 * The presentation contract ADR-015 attaches to the §6.4.2 section walk, asserted
 * BY RENDER on both calculator variants (spec §5 Sprint 4 test cases 1-3, which
 * require "asserted by render, not by source grep").
 *
 * WHY A NEW FILE. Before this sprint no test rendered duty-cycle table ROW
 * content for either variant — `CosmicIEEE485SizingCalculator.test.tsx:295`
 * asserts only the worksheet HEADING — and no fixture anywhere had `S* < N`, so
 * the out-of-section branch had no render coverage at all. The Cosmic↔Legacy
 * parity guard compares normalised CONTROL names only, so a caption can be false
 * on both variants and stay green there.
 *
 * WHAT IT PINS, and why each matters more than a string:
 *  - no caption asserts a whole-duty-cycle quantity (`t to End`, `Worst-case
 *    period`) when the value is scoped to the governing section `S*`;
 *  - a period OUTSIDE `S*` renders an em dash, never `0.00` — the engine's zero
 *    there means "no term exists", which is indistinguishable from a genuine
 *    zero-valued term inside the section (ADR-015 D2);
 *  - a negative section term keeps its leading minus. §6.5 steps (c) and (f)
 *    make the term signed; suppressing the sign is the defect this item retires,
 *    so a green run here must not be reachable by hiding it.
 *
 * EBATT-788 (OD-2): the Kt column prints K_t in hours (`formatKtHours`). These
 * fixtures are synthetic (their terms are not ΔI × t / Kt), so the product rule
 * ΔI × Kt (h) = term is asserted on real engine output in
 * `src/__tests__/calculations/kt-hours.test.ts`, not here.
 *
 * NOT COVERED BY RENDER: the chart `ReferenceArea` label. Recharts draws nothing
 * under jsdom (`ResponsiveContainer` measures 0×0), so no assertion on it here
 * could be anything but vacuous. It is corrected in both components this sprint
 * and is left to Sprint 5's static caption guard. Stated rather than faked.
 *
 * Mock preamble follows `ieee485-cosmic-legacy-parity.test.tsx:44-133`; `vi.mock`
 * hoists above imports, so the fixture is reached through an ASYNC factory.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { IEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import type { CalculationDetails, IEEE485Result } from "../../../generated/types";
import { IEEE485_RESULT_STUB } from "./ieee485-parity-fixture";
import { IEEE485_OUT_OF_SECTION_CELL } from "@/lib/calculations/shared/constants-public";
import { KT_HOURS_HEADER, formatKtHours } from "@/lib/calculations/shared/kt-hours";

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

// ─── Fixtures ────────────────────────────────────────────────────────────────

const CALCULATION_DETAILS_STUB: CalculationDetails = {
  temperatureFactors: { Kt: 1.0, adjustedPeukertN: 1.3, tempRateFactor: 1.0 },
  loadAnalysis: { totalDuration: 480, avgCurrent: 12.19, peakCurrent: 12.19, peakToAverageRatio: 1.0 },
  capacityFactors: { tempMarginAdjustment: 1.0, effectiveAgingFactor: 1.25, effectiveEfficiency: 0.95, totalMargin: 1.15 },
  finalCapacity: 100,
};

/**
 * D3-shaped: a two-period DECREASING profile where the FIRST section governs, so
 * `S* = 1 < N = 2` and period 2 lies outside the governing section.
 *
 * Period 2's five engine-derived fields are zeroed EXACTLY as the engine zeroes
 * them (spec §4.2's field-population table) — this fixture must not invent a
 * shape the engine cannot produce, or the em-dash branch would be pinned against
 * a state that never reaches a customer.
 */
const D3_SHAPED: IEEE485Result = {
  ...IEEE485_RESULT_STUB,
  uncorrectedCellSize: 338.409475,
  requiredCellCapacity: 487,
  worstCasePeriod: 1,
  worstCaseKt: 1.234,
  worstCaseKtPeriod: 1,
  maxCumulativeCellSize: 338.409475,
  periods: [
    {
      periodNumber: 1,
      startTime: 0, endTime: 30, duration: 30,
      loadAtStart: 0, loadAtEnd: 200, loadChange: 200,
      timeToEnd: 30, Kt: 1.234,
      cellSizeContribution: 81.05, cumulativeCellSize: 81.05,
      activeLoads: [], ktFloorApplied: false,
    },
    {
      // Outside S*. Engine writes zeros here because no term exists.
      periodNumber: 2,
      startTime: 30, endTime: 480, duration: 450,
      loadAtStart: 200, loadAtEnd: 10, loadChange: -190,
      timeToEnd: 0, Kt: 0,
      cellSizeContribution: 0, cumulativeCellSize: 0,
      activeLoads: [], ktFloorApplied: false,
    },
  ],
};

/**
 * D1-shaped: both periods are INSIDE the governing section (`S* = N = 2`) and
 * period 2's term is NEGATIVE. This is the fixture that makes the sign leg
 * non-vacuous — under D3_SHAPED a suppressed sign would hide behind an em dash.
 */
const D1_SHAPED: IEEE485Result = {
  ...IEEE485_RESULT_STUB,
  uncorrectedCellSize: 400.812078,
  requiredCellCapacity: 577,
  worstCasePeriod: 2,
  worstCaseKt: 1.19,
  worstCaseKtPeriod: 1,
  maxCumulativeCellSize: 400.812078,
  periods: [
    {
      periodNumber: 1,
      startTime: 0, endTime: 30, duration: 30,
      loadAtStart: 0, loadAtEnd: 400, loadChange: 400,
      timeToEnd: 480, Kt: 1.19,
      cellSizeContribution: 800.0, cumulativeCellSize: 800.0,
      activeLoads: [], ktFloorApplied: false,
    },
    {
      periodNumber: 2,
      startTime: 30, endTime: 480, duration: 450,
      loadAtStart: 400, loadAtEnd: 10, loadChange: -390,
      timeToEnd: 450, Kt: 1.05,
      cellSizeContribution: -399.19, cumulativeCellSize: 400.81,
      activeLoads: [], ktFloorApplied: false,
    },
  ],
};

// ─── Harness ─────────────────────────────────────────────────────────────────

const VARIANTS = [
  ["Cosmic", CosmicIEEE485SizingCalculator],
  ["Legacy", LegacyIEEE485SizingCalculator],
] as const;

function mount(
  Component: (typeof VARIANTS)[number][1],
  result: IEEE485Result,
): HTMLElement {
  stateBox.value = {
    ieee485Result: result,
    calculatedCapacity: result.requiredCellCapacity,
    calculationDetails: CALCULATION_DETAILS_STUB,
  };
  return render(<Component />).container;
}

/**
 * The duty-cycle worksheet table, located by a header this sprint does NOT
 * touch. Keying on a caption under test would make the locator move with the
 * thing it is supposed to measure.
 */
function dutyCycleTable(container: HTMLElement): HTMLTableElement {
  const matches = Array.from(container.querySelectorAll("table")).filter((t) =>
    (t.querySelector("thead")?.textContent ?? "").includes("ΔI (A)"),
  );
  expect(matches).toHaveLength(1);
  return matches[0] as HTMLTableElement;
}

/** `tbody` row for a 1-based period ordinal, as its cells' text. */
function periodCells(table: HTMLTableElement, periodNumber: number): string[] {
  const rows = Array.from(table.querySelectorAll("tbody tr"));
  const row = rows[periodNumber - 1];
  expect(row, `period ${periodNumber} row must exist`).toBeDefined();
  return Array.from(row.querySelectorAll("td")).map(
    (td) => (td.textContent ?? "").replace(/\s+/g, " ").trim(),
  );
}

const squash = (s: string | null): string => (s ?? "").replace(/\s+/g, " ");

afterEach(() => {
  cleanup();
  stateBox.value = {};
});

describe.each(VARIANTS)(
  "EBATT-437 Sprint 4 — %s duty-cycle presentation contract",
  (_name, Component) => {
    it("renders period 1's real Kt (h) and section term (non-vacuity anchor)", () => {
      // Without this, every absence assertion below would pass over a component
      // that rendered no worksheet at all. EBATT-788: "0.40519" is
      // formatKtHours(1.234, 30); the old 3-dp fraction "1.234" must be gone.
      const cells = periodCells(dutyCycleTable(mount(Component, D3_SHAPED)), 1);
      expect(cells).toContain("0.40519");
      expect(cells).not.toContain("1.234");
      expect(cells).toContain("81.05");
    });

    it("heads the Kt column Kt (h), never a bare Kt (EBATT-788)", () => {
      const table = dutyCycleTable(mount(Component, D3_SHAPED));
      const heads = Array.from(table.querySelectorAll("thead th")).map((th) => squash(th.textContent).trim());
      expect(heads).toContain(KT_HOURS_HEADER);
      expect(heads).toContain("Kt (h)");
      expect(heads).not.toContain("Kt");
    });

    it("prints each in-section period's Kt (h) at five decimals (EBATT-788)", () => {
      // Literals, not the helper's output, so a change to the helper shows up
      // here: formatKtHours(1.19, 480) and formatKtHours(1.05, 450).
      expect([formatKtHours(1.19, 480), formatKtHours(1.05, 450)]).toEqual(["6.72269", "7.14286"]);
      const table = dutyCycleTable(mount(Component, D1_SHAPED));
      expect(periodCells(table, 1)).toContain("6.72269");
      expect(periodCells(table, 2)).toContain("7.14286");
    });

    it("heads no column with a whole-duty-cycle claim", () => {
      // `t to End` and `Worst-case period` name quantities over the WHOLE cycle;
      // every one of them is scoped to the governing section S* now.
      const table = dutyCycleTable(mount(Component, D3_SHAPED));
      const head = squash(table.querySelector("thead")?.textContent ?? "");
      expect(head).not.toMatch(/t to End/i);
      expect(head).not.toMatch(/Worst-case period/i);
    });

    it("names the governing section in the worksheet caption", () => {
      const container = mount(Component, D3_SHAPED);
      const text = squash(container.textContent);
      expect(text).not.toMatch(/Worst-case period/i);
      // S* = 1 here: the caption must say WHICH section governs, not merely that
      // one does, or the reader cannot tell which rows the answer came from.
      expect(text).toMatch(/governing section/i);
      expect(text).toMatch(/section S = 1/);
    });

    it("renders an em dash, never 0.00, for a period outside the governing section", () => {
      // ADR-015 D2. Period 2 is outside S* = 1; the engine's zeros there mean
      // "no term exists", not "the term is zero".
      const cells = periodCells(dutyCycleTable(mount(Component, D3_SHAPED)), 2);
      // Four engine-derived columns: t to section end, Kt (h), section term, cumulative.
      expect(
        cells.filter((c) => c === IEEE485_OUT_OF_SECTION_CELL),
      ).toHaveLength(4);
      expect(cells).not.toContain("0.00");
      expect(cells).not.toContain("0.000");
      // The customer's own input still renders — the row is not blanked out.
      expect(cells).toContain("-190.0");
    });

    it("keeps a period INSIDE the section rendering its numbers", () => {
      // The guard against over-reaching the em dash: under D1 both periods are
      // in-section, so no cell may be dashed.
      const table = dutyCycleTable(mount(Component, D1_SHAPED));
      for (const p of [1, 2]) {
        expect(periodCells(table, p)).not.toContain(IEEE485_OUT_OF_SECTION_CELL);
      }
    });

    it("prints a negative section term with its leading minus", () => {
      // §6.5 steps (c) and (f) make the term signed. No Math.abs, and not the
      // `+`-prefixed formatter the ΔI column uses — ADR-015 rules sign
      // suppression here a parity defect, not a formatting choice.
      const cells = periodCells(dutyCycleTable(mount(Component, D1_SHAPED)), 2);
      expect(cells.some((c) => /^-\s?399\.19$/.test(c))).toBe(true);
      expect(cells).not.toContain("399.19");
    });
  },
);
