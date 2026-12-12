// @vitest-environment jsdom
/**
 * EBATT-423 Sprint 2 — surfacing the exclusions (plan §6 matrix P1-P5, R1-R3, T1-T2).
 *
 * Reason strings are NEVER hand-written here. Every fixture reason is produced by
 * calling the real `evaluateDischargeAdequacy` + `formatDischargeVerdict` on real
 * published catalogue rows, so the panel and the engine's formatter cannot drift
 * apart with this suite green. Spec §9 names the opposite practice
 * (`compliance-cert-ieee485.test.ts`, which asserted a value the engine cannot
 * emit) as the failure mode to avoid.
 */
import { describe, it, expect, afterEach, vi } from "vitest";

// EBATT-936: battery-tools now reaches the readiness chain (server-only).
vi.mock("server-only", () => ({}));
import { render, screen, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import ExcludedCandidatesPanel, {
  MAX_RENDERED_EXCLUSIONS,
  type ExcludedCandidateView,
} from "@/components/batteries/ExcludedCandidatesPanel";
import BatterySelectionResults from "@/components/batteries/BatterySelectionResults";
import { RecommendBatteriesCard } from "@/components/ai/cards/battery-cards";
import { BatteryRecommendationCard } from "@/components/ai/cards/recommendation-cards";
import { toExcludedSummary } from "@/lib/ai/tools/battery-tools";
import {
  evaluateDischargeAdequacy,
  formatDischargeVerdict,
} from "@/lib/batteries/discharge-adequacy";
import type { BatteryRow, DischargeRateMap } from "@/lib/batteries/schemas";
import type {
  ExcludedCandidate,
  RankedBattery,
  SelectionResult,
} from "@/lib/batteries/selection-schemas";

afterEach(() => cleanup());

// --- Real catalogue rows (verbatim, same source as selection-exclusion-gate) ---

/** "10 OPzV 1000" — 1000 Ah, 2 V. Amps at 1.75 V/cell. */
const OPZV_1000_AT_175: Record<string, number> = {
  "15": 1554, "30": 1352, "60": 1118, "120": 782, "180": 608,
  "240": 497, "300": 415, "360": 360, "480": 285, "600": 240,
};
const RATES_1000: DischargeRateMap = { "1.75": OPZV_1000_AT_175 };
/** No published discharge data whatsoever. */
const RATES_NONE: DischargeRateMap = {};

const END_VOLTAGE = 1.75;

/** Build a reason string the way the engine builds it — never by hand. */
function realReason(
  rates: DischargeRateMap,
  durationMinutes: number,
  peakCurrentA: number,
  stringsInParallel = 1,
): string {
  const verdict = evaluateDischargeAdequacy(
    rates,
    END_VOLTAGE,
    durationMinutes,
    peakCurrentA,
    stringsInParallel,
  );
  return formatDischargeVerdict(verdict, durationMinutes);
}

/** `discharge_below_required` on an exact published point (1118 A < 2000 A @60 min). */
const REASON_BELOW_REQUIRED = realReason(RATES_1000, 60, 2000);
/** `discharge_data_absent` — nothing published at all. */
const REASON_DATA_ABSENT = realReason(RATES_NONE, 60, 2000);
/** `discharge_below_required` resolved on the published lower bound (45 min not tabulated). */
const REASON_LOWER_BOUND = realReason(RATES_1000, 45, 2000);

function excludedEntry(
  i: number,
  cause: ExcludedCandidate["cause"],
  reason: string,
): ExcludedCandidateView {
  return {
    manufacturer: "EverExceed",
    modelName: `10 OPzV ${1000 + i}`,
    cause,
    reason,
  };
}

/** N entries, all `discharge_below_required`, each with a distinct model name. */
function manyExcluded(n: number): ExcludedCandidateView[] {
  return Array.from({ length: n }, (_, i) =>
    excludedEntry(i, "discharge_below_required", REASON_BELOW_REQUIRED),
  );
}

/**
 * A `parallel_strings_exceeded` reason. Unlike the discharge reasons this one
 * has no formatter to call — `selection-engine.ts` step 5b builds it inline —
 * so nothing below asserts this string verbatim; the tests that use it assert
 * on the HEADLINE, whose correctness depends only on the cause.
 */
const REASON_PARALLEL = "Requires 9 parallel strings, above the practical maximum of 4.";

// --- P: the panel itself -----------------------------------------------------

describe("ExcludedCandidatesPanel", () => {
  it("P1 — renders nothing at all when nothing was excluded", () => {
    const { container } = render(<ExcludedCandidatesPanel excluded={[]} />);
    expect(container).toBeEmptyDOMElement();
    // No "0 excluded" chrome of any kind.
    expect(screen.queryByTestId("excluded-candidates-panel")).toBeNull();
  });

  it("P1b — renders nothing when totalCount is explicitly 0", () => {
    const { container } = render(
      <ExcludedCandidatesPanel excluded={[]} totalCount={0} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("P2 — states the count and renders every reason string verbatim", () => {
    const entries = [
      excludedEntry(0, "discharge_below_required", REASON_BELOW_REQUIRED),
      excludedEntry(1, "discharge_data_absent", REASON_DATA_ABSENT),
      excludedEntry(2, "discharge_below_required", REASON_LOWER_BOUND),
    ];
    render(<ExcludedCandidatesPanel excluded={entries} />);

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(within(panel).getByText(/3 batteries excluded/)).toBeInTheDocument();
    // Verbatim — the engine's formatter is the single source of truth (§3.4).
    expect(within(panel).getByText(REASON_BELOW_REQUIRED)).toBeInTheDocument();
    expect(within(panel).getByText(REASON_DATA_ABSENT)).toBeInTheDocument();
    expect(within(panel).getByText(REASON_LOWER_BOUND)).toBeInTheDocument();
  });

  it("P3 — caps the rows but never hides the true total", () => {
    const entries = manyExcluded(8);
    render(
      <ExcludedCandidatesPanel excluded={entries.slice(0, MAX_RENDERED_EXCLUSIONS)} totalCount={8} />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    // Exactly MAX_RENDERED_EXCLUSIONS rows.
    expect(within(panel).getAllByRole("listitem")).toHaveLength(MAX_RENDERED_EXCLUSIONS);
    // The TRUE total, not the rendered count.
    expect(within(panel).getByText(/8 batteries excluded/)).toBeInTheDocument();
    // And the no-silent-cap line.
    expect(within(panel).getByText(/and 3 more/)).toBeInTheDocument();
  });

  it("P4 — does not over-claim on a candidate whose data is merely absent", () => {
    render(
      <ExcludedCandidatesPanel
        excluded={[excludedEntry(0, "discharge_data_absent", REASON_DATA_ABSENT)]}
      />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(within(panel).getByText(/cannot be shown to deliver/)).toBeInTheDocument();
    // "cannot deliver" is a stronger claim than absent data supports — the same
    // distinction formatDischargeVerdict draws. It must not be flattened.
    expect(within(panel).queryByText(/excluded — they cannot deliver/)).toBeNull();
  });

  it("P4b — never claims a proven shortfall for a published-lower-bound exclusion", () => {
    // `discharge_below_required` covers BOTH bases: selection-engine.ts step 5b
    // assigns it to every `inadequate` verdict, while formatDischargeVerdict
    // writes "Cannot be shown to deliver …" when the basis is the published
    // lower bound (45 min is not tabulated). The headline must not contradict
    // the reason line printed directly beneath it.
    expect(REASON_LOWER_BOUND).toMatch(/^Cannot be shown to deliver/);
    render(
      <ExcludedCandidatesPanel
        excluded={[excludedEntry(0, "discharge_below_required", REASON_LOWER_BOUND)]}
      />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(within(panel).queryByText(/excluded — (they|it) cannot deliver/)).toBeNull();
    expect(within(panel).getByText(/1 battery excluded/)).toBeInTheDocument();
  });

  it("P4c — claims nothing about causes it cannot see behind the cap", () => {
    // 8 excluded: the first 5 (the rendered sample) are below_required, the
    // 3 hidden ones are data_absent. Deriving causes from the capped prop would
    // assert a shortfall for candidates the user cannot even see.
    const entries = [
      ...manyExcluded(5),
      ...Array.from({ length: 3 }, (_, i) =>
        excludedEntry(5 + i, "discharge_data_absent", REASON_DATA_ABSENT),
      ),
    ];
    render(
      <ExcludedCandidatesPanel
        excluded={entries.slice(0, MAX_RENDERED_EXCLUSIONS)}
        totalCount={8}
      />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(within(panel).queryByText(/cannot deliver/)).toBeNull();
    // With no full-set cause information, the bare count is all that is true.
    expect(within(panel).getByText("8 batteries excluded")).toBeInTheDocument();
    expect(within(panel).getByText(/and 3 more/)).toBeInTheDocument();
  });

  it("P4d — states the hedged claim for a capped set when causeCounts covers it", () => {
    const entries = manyExcluded(8);
    render(
      <ExcludedCandidatesPanel
        excluded={entries.slice(0, MAX_RENDERED_EXCLUSIONS)}
        totalCount={8}
        causeCounts={{ discharge_below_required: 5, discharge_data_absent: 3 }}
      />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(
      within(panel).getByText(/8 batteries excluded — they cannot be shown to deliver/),
    ).toBeInTheDocument();
  });

  it("P4e — does not absorb a configuration exclusion into a current claim", () => {
    // parallel_strings_exceeded was dropped on configuration, not on current.
    const entries = [
      excludedEntry(0, "discharge_below_required", REASON_BELOW_REQUIRED),
      excludedEntry(1, "parallel_strings_exceeded", REASON_PARALLEL),
      excludedEntry(2, "parallel_strings_exceeded", REASON_PARALLEL),
    ];
    render(<ExcludedCandidatesPanel excluded={entries} />);

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(within(panel).getByText("3 batteries excluded")).toBeInTheDocument();
    expect(within(panel).queryByText(/deliver the required current/)).toBeNull();
  });

  it("P4f — ignores cause counts that do not add up to the total", () => {
    render(
      <ExcludedCandidatesPanel
        excluded={manyExcluded(5)}
        totalCount={8}
        causeCounts={{ discharge_below_required: 5 }}
      />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(within(panel).getByText("8 batteries excluded")).toBeInTheDocument();
  });

  it("P5 — the compact (AI card) variant drops no information", () => {
    const entries = manyExcluded(3);
    render(<ExcludedCandidatesPanel excluded={entries} compact />);

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(within(panel).getByText(/3 batteries excluded/)).toBeInTheDocument();
    expect(within(panel).getAllByText(REASON_BELOW_REQUIRED)).toHaveLength(3);
  });
});

// --- R: the calculator's selection panel -------------------------------------

function makeBattery(overrides: Partial<BatteryRow> = {}): BatteryRow {
  return {
    id: 1,
    manufacturer: "EverExceed",
    model_name: "10 OPzV 1000",
    product_range: "OPzV Series",
    chemistry: "VRLA",
    nominal_voltage: 2.0,
    cell_count: 1,
    nominal_capacity_ah: 1000,
    weight_kg: 70,
    dimensions: { length_mm: 233, width_mm: 210, height_mm: 686 },
    design_life_years: 18,
    ...overrides,
  };
}

const RANKED: RankedBattery = {
  battery: makeBattery(),
  score: {
    composite: 88,
    capacityFit: 90,
    dischargeRateAdequacy: 95,
    weightEfficiency: 70,
  },
  configuration: {
    cellsInSeries: 24,
    stringsInParallel: 1,
    totalUnits: 24,
    totalWeightKg: 1680,
    providedCapacityAh: 1000,
    capacityMarginPercent: 11.1,
  },
  reasoning: ["Capacity margin is comfortable."],
};

function makeResult(overrides: Partial<SelectionResult> = {}): SelectionResult {
  return {
    recommendation: null,
    alternatives: [],
    excluded: [],
    metadata: {
      criteriaUsed: {
        requiredCapacityAh: 900,
        systemVoltage: 48,
        chemistry: "VRLA",
        dischargeTimeMinutes: 60,
        maxResults: 5,
      },
      candidatesEvaluated: 40,
      candidatesFiltered: 12,
      processingTimeMs: 7,
      voltageConfigurationsConsidered: [48],
    },
    ...overrides,
  };
}

/** Engine-shaped excluded entries (they carry batteryId/source too). */
function engineExcluded(n: number): ExcludedCandidate[] {
  return Array.from({ length: n }, (_, i) => ({
    batteryId: i + 1,
    manufacturer: "EverExceed",
    modelName: `10 OPzV ${1000 + i}`,
    cause: "discharge_below_required" as const,
    reason: REASON_BELOW_REQUIRED,
    source: "catalog" as const,
  }));
}

/**
 * Engine-shaped entries whose causes are NOT homogeneous and whose tail is
 * hidden behind the 5-row cap — the configuration both blocking findings of the
 * 2026-08-19 review describe.
 */
function engineExcludedMixed(): ExcludedCandidate[] {
  return engineExcluded(8).map((e, i) =>
    i < 5
      ? e
      : { ...e, cause: "parallel_strings_exceeded" as const, reason: REASON_PARALLEL },
  );
}

const NOOP = (): void => {};

describe("BatterySelectionResults exclusion slots", () => {
  it("R1 — an empty list with exclusions explains why, and does not lead with voltage advice", () => {
    render(
      <BatterySelectionResults
        result={makeResult({ excluded: engineExcluded(2) })}
        loading={false}
        error={null}
        onSelectBattery={NOOP}
        onRetry={NOOP}
      />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(within(panel).getByText(/2 batteries excluded/)).toBeInTheDocument();
    expect(within(panel).getAllByText(REASON_BELOW_REQUIRED).length).toBeGreaterThan(0);

    // The misleading sentence must no longer be the primary message. It survives
    // only in its demoted "You can also try…" form.
    expect(
      screen.queryByText(/^Try adjusting the battery type or system voltage/),
    ).toBeNull();
  });

  it("R2 — an empty list with NO exclusions keeps the original (correct) copy", () => {
    render(
      <BatterySelectionResults
        result={makeResult({ excluded: [] })}
        loading={false}
        error={null}
        onSelectBattery={NOOP}
        onRetry={NOOP}
      />,
    );

    expect(screen.queryByTestId("excluded-candidates-panel")).toBeNull();
    expect(screen.getByText("No matching batteries found")).toBeInTheDocument();
    expect(
      screen.getByText(/Try adjusting the battery type or system voltage/),
    ).toBeInTheDocument();
    expect(screen.getByText(/12 of 40 candidates matched filters/)).toBeInTheDocument();
  });

  it("R3 — a populated result still accounts for the candidates it dropped", () => {
    render(
      <BatterySelectionResults
        result={makeResult({ recommendation: RANKED, excluded: engineExcluded(3) })}
        loading={false}
        error={null}
        onSelectBattery={NOOP}
        onRetry={NOOP}
      />,
    );

    // Both the recommendation AND the exclusion panel.
    expect(screen.getByText("10 OPzV 1000")).toBeInTheDocument();
    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(within(panel).getByText(/3 batteries excluded/)).toBeInTheDocument();
  });

  it("R4 — the calculator passes full-set causes, so a capped mixed list under-claims", () => {
    render(
      <BatterySelectionResults
        result={makeResult({ excluded: engineExcludedMixed() })}
        loading={false}
        error={null}
        onSelectBattery={NOOP}
        onRetry={NOOP}
      />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    // 3 of the 8 were dropped on configuration and are hidden behind the cap.
    expect(within(panel).getByText("8 batteries excluded")).toBeInTheDocument();
    expect(within(panel).queryByText(/deliver the required current/)).toBeNull();
    expect(within(panel).getByText(/and 3 more/)).toBeInTheDocument();
  });

  // R5/R6 are the counterpart to R4: full-set causes reach the panel, so capping
  // the rows does not cost the user the reason the list shrank. Both render
  // sites now reach the panel through `ExclusionExplanations` (EBATT-509), but
  // by different call paths (populated slot vs NoMatchesNotice), so each still
  // needs its own guard — a single test would leave one site unprotected.
  it("R5 — the populated-result slot explains a capped homogeneous list", () => {
    render(
      <BatterySelectionResults
        result={makeResult({ recommendation: RANKED, excluded: engineExcluded(8) })}
        loading={false}
        error={null}
        onSelectBattery={NOOP}
        onRetry={NOOP}
      />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(
      within(panel).getByText("8 batteries excluded — they cannot be shown to deliver the required current"),
    ).toBeInTheDocument();
  });

  it("R6 — the empty-state (NoMatchesNotice) slot explains a capped homogeneous list", () => {
    render(
      <BatterySelectionResults
        result={makeResult({ excluded: engineExcluded(8) })}
        loading={false}
        error={null}
        onSelectBattery={NOOP}
        onRetry={NOOP}
      />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(
      within(panel).getByText("8 batteries excluded — they cannot be shown to deliver the required current"),
    ).toBeInTheDocument();
  });

  it("R3b — a populated result with no exclusions renders no panel", () => {
    render(
      <BatterySelectionResults
        result={makeResult({ recommendation: RANKED, excluded: [] })}
        loading={false}
        error={null}
        onSelectBattery={NOOP}
        onRetry={NOOP}
      />,
    );

    expect(screen.getByText("10 OPzV 1000")).toBeInTheDocument();
    expect(screen.queryByTestId("excluded-candidates-panel")).toBeNull();
  });
});

// --- T: the AI path ----------------------------------------------------------

describe("toExcludedSummary", () => {
  it("T1 — caps the sample but counts byCause over the FULL set", () => {
    const summary = toExcludedSummary(engineExcluded(8));

    expect(summary.totalCount).toBe(8);
    expect(summary.sample).toHaveLength(5);
    // The guarantee that makes a capped list honest: the cause counts sum to the
    // true total, not to the sample size.
    const causeSum = Object.values(summary.byCause).reduce((a, b) => a + b, 0);
    expect(causeSum).toBe(8);
    expect(summary.byCause.discharge_below_required).toBe(8);
  });

  it("T1b — returns an empty summary, never a phantom entry, when nothing was excluded", () => {
    const summary = toExcludedSummary([]);
    expect(summary.totalCount).toBe(0);
    expect(summary.sample).toEqual([]);
    expect(summary.byCause).toEqual({});
  });

  it("T1c — the sample carries the engine's reason verbatim and omits internal ids", () => {
    const summary = toExcludedSummary(engineExcluded(1));
    expect(summary.sample[0].reason).toBe(REASON_BELOW_REQUIRED);
    expect(summary.sample[0]).not.toHaveProperty("batteryId");
    expect(summary.sample[0]).not.toHaveProperty("source");
  });

  it("T1d — modelNames spans the full array while the sample stays capped (EBATT-924)", () => {
    const summary = toExcludedSummary(engineExcluded(8));
    expect(summary.modelNames).toHaveLength(8);
    expect(summary.modelNames[5]).toBe("10 OPzV 1005");
    expect(summary.sample).toHaveLength(5);
  });
});

describe("RecommendBatteriesCard exclusion slot", () => {
  const metadata = {
    candidatesEvaluated: 40,
    candidatesFiltered: 12,
    processingTimeMs: 7,
    voltageConfigurationsConsidered: [48],
  };

  it("T2 — renders normally when `excluded` is absent (stale KV-cached shape)", () => {
    const { container } = render(
      <RecommendBatteriesCard
        data={{ recommendation: null, alternatives: [], metadata }}
      />,
    );

    expect(screen.getByText("No matching batteries found")).toBeInTheDocument();
    expect(screen.queryByTestId("excluded-candidates-panel")).toBeNull();
    expect(container).not.toBeEmptyDOMElement();
  });

  it("T2b — surfaces the exclusions on an empty AI result when they are present", () => {
    render(
      <RecommendBatteriesCard
        data={{
          recommendation: null,
          alternatives: [],
          excluded: toExcludedSummary(engineExcluded(7)),
          metadata,
        }}
      />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    // byCause reaches the panel, so a capped-but-homogeneous set still gets the
    // (hedged) explanation rather than a bare count.
    expect(
      within(panel).getByText("7 batteries excluded — they cannot be shown to deliver the required current"),
    ).toBeInTheDocument();
    expect(within(panel).getByText(/and 2 more/)).toBeInTheDocument();
  });

  it("T2c — the card claims over byCause (full set), not over the capped sample", () => {
    const summary = toExcludedSummary(engineExcludedMixed());
    // The sample the card renders is homogeneous; the full set is not.
    expect(summary.sample.every((s) => s.cause === "discharge_below_required")).toBe(true);
    expect(summary.byCause.parallel_strings_exceeded).toBe(3);

    render(
      <RecommendBatteriesCard
        data={{ recommendation: null, alternatives: [], excluded: summary, metadata }}
      />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(within(panel).getByText("8 batteries excluded")).toBeInTheDocument();
    expect(within(panel).queryByText(/deliver the required current/)).toBeNull();
  });

  it("T2d — renders no empty spacer when the summary is present but empty", () => {
    const { container } = render(
      <RecommendBatteriesCard
        data={{
          recommendation: null,
          alternatives: [],
          excluded: toExcludedSummary([]),
          metadata,
        }}
      />,
    );

    expect(screen.queryByTestId("excluded-candidates-panel")).toBeNull();
    // toExcludedSummary always returns an object, so gating the slot on its
    // truthiness left an empty spacer div behind.
    expect(
      Array.from(container.querySelectorAll("div")).filter((d) => d.children.length === 0 && d.textContent === ""),
    ).toHaveLength(0);
  });
});

// --- EBATT-924: the project recommendation card's excluded panel ------------

const RECOMMENDATION = {
  batteryId: 1,
  source: "catalog" as const,
  modelName: "10 OPzV 1000",
  manufacturer: "EverExceed",
  chemistry: "VRLA",
  nominalVoltage: 2,
  capacityAh: 1000,
  score: { composite: 88, capacityFit: 90, voltageMatch: 95 },
  configuration: { cellsInSeries: 24, stringsInParallel: 1, totalUnits: 24 },
  rationale: "Capacity margin is comfortable.",
  warnings: [],
  rank: 1,
};

describe("BatteryRecommendationCard exclusion panel (EBATT-924)", () => {
  it("T3 — the empty branch lists the excluded units with their engine reasons", () => {
    render(
      <BatteryRecommendationCard
        data={{
          recommendations: [],
          totalCatalogEvaluated: 40,
          totalUserEvaluated: 0,
          message: "No suitable batteries found for 48V DC lithium system with 227Ah requirement.",
          excluded: toExcludedSummary(engineExcluded(7)),
          requiredCapacityAh: 227,
        }}
      />,
    );

    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(within(panel).getByText(/7 batteries excluded/)).toBeInTheDocument();
    expect(within(panel).getAllByText(REASON_BELOW_REQUIRED).length).toBeGreaterThan(0);
  });

  it("T3b — the populated branch also renders the excluded panel", () => {
    render(
      <BatteryRecommendationCard
        data={{
          recommendations: [RECOMMENDATION],
          totalCatalogEvaluated: 40,
          totalUserEvaluated: 0,
          message: "Found 1 battery recommendation.",
          excluded: toExcludedSummary(engineExcluded(3)),
        }}
      />,
    );

    expect(screen.getByText("10 OPzV 1000")).toBeInTheDocument();
    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(within(panel).getByText(/3 batteries excluded/)).toBeInTheDocument();
  });

  it("T3c — renders no panel when the summary is present but empty", () => {
    render(
      <BatteryRecommendationCard
        data={{
          recommendations: [],
          totalCatalogEvaluated: 40,
          totalUserEvaluated: 0,
          message: "No suitable batteries found.",
          excluded: toExcludedSummary([]),
        }}
      />,
    );

    expect(screen.queryByTestId("excluded-candidates-panel")).toBeNull();
  });
});
