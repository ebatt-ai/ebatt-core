/**
 * ieee485-parity-fixture — EBATT-421 Sprint 1
 *
 * The shared render fixture for the Cosmic↔Legacy IEEE 485 control-parity guard.
 * One identical mocked state, driveable into *either* calculator variant, so the
 * guard (Sprint 3) diffs rendered DOM rather than state differences.
 *
 * THIS FILE IS DELIBERATELY NOT NAMED `*.test.*`.
 * `vitest.config.ts` sets no `include`, so vitest's default
 * `**\/*.{test,spec}.?(c|m)[jt]s?(x)` applies. A `.test.` name here would be
 * collected as a suite with zero cases and fail the run. The precedent for a
 * non-`.test.` helper living under `src/__tests__/` is
 * `src/__tests__/atlas/review-queries-readiness.harness.ts`.
 *
 * Sprint 1 adds no test of its own: nothing imports this module yet, so its
 * acceptance is that it is inert and the existing suites are unchanged.
 *
 * Mock shapes follow the shipped idiom in
 * `cosmic-ieee485-p04-restorations.test.tsx` and
 * `cosmic-ieee485-deliverables.test.tsx`.
 */
import { vi } from "vitest";
import type { Dispatch, SetStateAction } from "react";
import type { IEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import { EMPTY_LITHIUM_FIELDS } from "@/hooks/useLithiumSizingInputs";
import type { LithiumCatalogueField } from "@/lib/batteries/lithium-catalogue-fill";
import type { useAuthenticatedPDFDownload } from "@/hooks/useAuthenticatedPDFDownload";
import type { LoadStep, IEEE485Result } from "../../../generated/types";

// ─── Loads ────────────────────────────────────────────────────────────────────

/**
 * An **AC** load step. The default must stay AC: both variants gate Power Factor
 * and Inverter Efficiency on `load.type === "ac"`
 * (LegacyIEEE485SizingCalculator.tsx:1060), so a DC default would render the
 * guard blind to the Inverter Efficiency control EBATT-409 restored.
 *
 * `current` is a display-only stub — no component recomputes it from `power`.
 */
export function makeAcLoad(overrides: Partial<LoadStep> = {}): LoadStep {
  return {
    id: 1,
    type: "ac",
    power: 500,
    current: 12.19,
    startTime: 0,
    endTime: 480,
    duration: 480,
    powerFactor: 0.9,
    inverterEfficiency: 0.95,
    description: "Main AC Load",
    ...overrides,
  };
}

// ─── Result ───────────────────────────────────────────────────────────────────

/**
 * Post-calculation result stub. Values are arbitrary but internally coherent;
 * they carry no relation to the 120 Ah runtime-acceptance pin in
 * `verify-ieee485-baseline-runtime.ts`, which this item must not move.
 */
export const IEEE485_RESULT_STUB: IEEE485Result = {
  uncorrectedCellSize: 5.0,
  temperatureFactor: 1.04,
  designMargin: 1.15,
  agingFactor: 1.25,
  requiredCellCapacity: 100,
  cellsInSeries: 24,
  stringCapacity: 100,
  energyCapacity: 4.8,
  periods: [
    {
      periodNumber: 1,
      startTime: 0,
      endTime: 480,
      duration: 480,
      loadAtStart: 12.19,
      loadAtEnd: 12.19,
      loadChange: 0,
      timeToEnd: 480,
      Kt: 1.0,
      cellSizeContribution: 5.0,
      cumulativeCellSize: 5.0,
      activeLoads: ["Main AC Load"],
      // EBATT-419: 480-minute period, so the sub-hour floor cannot bite.
      ktFloorApplied: false,
    },
  ],
  worstCasePeriod: 1,
  maxCumulativeCellSize: 5.0,
  warnings: [],
  complianceNotes: [],
  totalDurationHours: 8,
  peakCurrent: 12.19,
  avgCurrent: 12.19,
  peakToAverageRatio: 1.0,
  worstCaseKt: 1.0,
  worstCaseKtPeriod: 1,
  effectiveEfficiency: 0.95,
  tempMarginAdjustment: 1.0,
  // EBATT-419: 8-hour case, so the sub-hour floor cannot bite.
  subHourFloorApplied: false,
  // EBATT-724 (DV-13): a table-only basis (complianceNotes stays empty), so both
  // calculators render the rating-basis block under the parity guard and the copy
  // takes A3 (i). No other field is added.
  capacityRatingBasis: {
    rateHours: 8,
    refTempC: 25,
    endCellVoltage: 1.8,
    endVoltageAppliedToCapacity: false,
  },
};

// ─── Calculator state ─────────────────────────────────────────────────────────

/**
 * The full `useIEEE485CalculatorState` return value.
 *
 * Typed against the real interface **on purpose**: a `Record<string, unknown>`
 * mock cannot catch a missing key, and Cosmic reads `agingFactor` (7×) and
 * `loadErrors` (3×). Omitting either binds a controlled input to `undefined`
 * and silently drops that control from the derived inventory — the exact
 * failure this guard exists to detect. Let the compiler enforce completeness.
 *
 * `expandedSections` defaults to empty (the shipped idiom). Sprint 3 overrides
 * it when a control lives inside a collapsed section.
 */
export function calculatorStateMock(
  overrides: Partial<IEEE485CalculatorState> = {},
): IEEE485CalculatorState {
  return {
    batteryType: "vrla",
    industry: "dataCenter",
    systemVoltage: "48",
    temperature: "25",
    designMargin: "1.15",
    // EBATT-914: required by `IEEE485CalculatorState`; the compiler enforces it.
    lithiumInputs: {
      fields: EMPTY_LITHIUM_FIELDS,
      errors: {},
      hasErrors: false,
      query: undefined,
      setField: vi.fn(),
      setTier: vi.fn(),
      setRatingRow: vi.fn(),
    },
    // EBATT-953: required by `IEEE485CalculatorState`; the compiler enforces it.
    lithiumCatalogueFields: new Set<LithiumCatalogueField>(),
    agingFactor: "1.25",
    // EBATT-441 Sprint 5. Required by `IEEE485CalculatorState`, so the compiler
    // demands them here — which is this factory's stated purpose ("Let the
    // compiler enforce completeness", above). Blank is the shipped default and
    // is what both variants bind their new voltage-window controls to; a missing
    // key would bind a controlled input to `undefined` and drop the control from
    // the derived inventory, the exact failure the parity guard exists to catch.
    endOfDischargeVoltage: "",
    equalizeVoltage: "",
    minOperatingVoltage: "",
    maxChargeVoltage: "",
    selectedBattery: null,
    selectedBatteryDischargeRates: null,
    showBatteryPicker: false,
    showDischargeRates: false,
    selectionResult: null,
    selectionLoading: false,
    selectionError: null,
    loads: [makeAcLoad()],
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
    setAgingFactor: vi.fn(),
    setEndOfDischargeVoltage: vi.fn(),
    setEqualizeVoltage: vi.fn(),
    setMinOperatingVoltage: vi.fn(),
    setMaxChargeVoltage: vi.fn(),
    setLoads: vi.fn() as Dispatch<SetStateAction<LoadStep[]>>,
    setShowBatteryPicker: vi.fn() as Dispatch<SetStateAction<boolean>>,
    setShowDischargeRates: vi.fn() as Dispatch<SetStateAction<boolean>>,
    isAuthenticatedRef: { current: true },
    designMarginError: null,
    agingFactorError: null,
    loadErrors: new Map<number, string>(),
    availableVoltages: [48, 110, 220],
    chartData: [],
    toggleSection: vi.fn(),
    handleBatterySelected: vi.fn(),
    handleCatalogBatterySelected: vi.fn(),
    handleClearBattery: vi.fn(),
    handleFindBestBattery: vi.fn(async () => {}),
    addLoad: vi.fn(),
    removeLoad: vi.fn(),
    updateLoad: vi.fn(),
    handleVoltageChange: vi.fn(),
    calculateCapacity: vi.fn(async () => {}),
    restoreResult: vi.fn(),
    getChartDataURL: vi.fn(async () => null),
    generateLoadProfileData: vi.fn(() => []),
    calculateCurrent: vi.fn(() => 12.19),
    ...overrides,
  };
}

// ─── Authenticated PDF download ───────────────────────────────────────────────

type PDFDownloadReturn = ReturnType<typeof useAuthenticatedPDFDownload>;

/**
 * `useAuthenticatedPDFDownload`'s return value, defaulting to **authenticated**
 * so the deliverable actions (certificate / SLD download / SLD save) render on
 * both variants. `authentication` and `credits` merge key-wise rather than being
 * replaced wholesale, so a caller can flip `isAuthenticated` alone.
 */
export function pdfDownloadMock(
  overrides: Partial<Omit<PDFDownloadReturn, "authentication" | "credits">> & {
    authentication?: Partial<PDFDownloadReturn["authentication"]>;
    credits?: Partial<PDFDownloadReturn["credits"]>;
  } = {},
): PDFDownloadReturn {
  const { authentication, credits, ...rest } = overrides;
  return {
    authentication: {
      isAuthenticated: true,
      user: { id: "u1", email: "parity@example.test" },
      loading: false,
      ...authentication,
    },
    credits: { balance: 10, loading: false, error: undefined, waived: false, ...credits },
    isGenerating: false,
    error: null,
    pdfBlob: null,
    showTierSelection: false,
    availableTiers: [],
    selectedTier: null,
    initiateDownload: vi.fn(async () => {}),
    selectTier: vi.fn(),
    confirmDownload: vi.fn(async () => {}),
    handleAuthenticationRequired: vi.fn(),
    closeTierSelection: vi.fn(),
    ...rest,
  };
}

// ─── Project context ──────────────────────────────────────────────────────────

/**
 * Deliberately partial project stub, matching the proven shape in
 * `cosmic-ieee485-deliverables.test.tsx:37`. Not typed as the real
 * `ProjectContext`, and it carries only `id`, `stage`, `stageStatuses` and
 * `application`.
 *
 * The components read **six further project fields** that this stub omits:
 * `h2VentResult`, `h2ZoneResult`, `selectedBattery`, `roomDimensions`,
 * `temperatureRangeC` and `name`. Omitting them is safe — but for reasons that
 * must be stated precisely, because Sprint 3 relies on them:
 *
 * 1. Nothing throws. Every read is either optional-chained
 *    (`pcProject.selectedBattery?.batteryId`,
 *    `pcProject?.roomDimensions?.lengthM`) or immediately `!= null` / `||`
 *    guarded (`pcProject.h2VentResult != null`, `pcProject.name || "project"`),
 *    so an absent field yields `undefined` and is consumed as such.
 * 2. The four `NextStepCard` reads — `h2VentResult`, `selectedBattery`,
 *    `roomDimensions`, `h2ZoneResult` at Cosmic:1956-1959 and the identical
 *    Legacy:1749-1752 — feed only `getNextStepFor`, which spec §4.4 mocks to a
 *    fixed object. Both variants therefore render NextStepCard identically and
 *    no Legacy control identity is gated on those four.
 * 3. `roomDimensions` / `temperatureRangeC` are Cosmic-only and not
 *    render-gating: they feed a `Partial<IEEE485VentRoomParams>` prefill memo
 *    (Cosmic:678-688) and a click handler (Cosmic:691-707). Absent values
 *    become `undefined` prefills, not a missing control.
 * 4. `name` is Cosmic-only — Legacy reads it nowhere — and no control's
 *    presence is gated on it. Cosmic reads it at :721/:740 (save payload),
 *    :829 → SaveChip, :917 (the H₂-vent save confirmation, not the chip), :960
 *    (the inline charger-result confirmation, rendered by Cosmic itself) and
 *    :970 → AddChargerPanel's `projectName` prop; each is a payload field or text that
 *    falls back (`|| "project"`; `src/components/projects/SaveChip.tsx:52`
 *    renders "Saved ✓"). Note the fallback changes chip *text*, so a Sprint 3
 *    assertion on chip copy — as opposed to chip presence — must set `name`.
 *
 * A full ~40-field stub would add no coverage and would redden this guard
 * whenever an unrelated project field is added.
 *
 * **Sprint 3 knob:** the argument above holds only while no *Legacy* control's
 * presence is gated on one of the six. If that ever changes, this stub must
 * grow that field — otherwise the guard silently stops seeing that control and
 * reports parity it never checked.
 */
export interface ParityProjectStub {
  id: string;
  stage: number;
  stageStatuses: Record<string, string>;
  application: string | null;
}

/**
 * Module-shaped mock for `@/hooks/useProjectContext`, ready to hand straight to
 * `vi.mock(...)`.
 *
 * **Must never throw.** Cosmic's result footer mounts `AttachToProjectModal`,
 * which calls `useProjectContext()` unconditionally; the real hook throws
 * outside a provider. Both calculators wrap their own call in try/catch
 * (Cosmic:285, Legacy:313-314), so a non-throwing stub satisfies all three.
 *
 * Pass `null` for an unauthenticated/no-project render; the SLD-save mount is
 * gated on `pcProject?.id` in both variants (Cosmic:870, Legacy:1448).
 */
export function projectContextMock(projectId: string | null = "p1") {
  const project: ParityProjectStub | null =
    projectId === null
      ? null
      : { id: projectId, stage: 4, stageStatuses: {}, application: null };

  return {
    useProjectContext: () => ({
      project,
      status: "ready" as const,
      error: null,
      patchContext: vi.fn(async () => {}),
      patchContextDebounced: vi.fn(),
      advanceStage: vi.fn(async () => {}),
      listProjects: vi.fn(async () => []),
      activate: vi.fn(async () => {}),
      deactivate: vi.fn(),
    }),
    useActiveProject: () => project,
  };
}
