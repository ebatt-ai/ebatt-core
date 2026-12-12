/**
 * EBATT-429 Sprint 7 — fixture for the REAL `HybridSimulationReport` document.
 *
 * WHY IT EXISTS. R-1 (opened in Sprint 6) flagged this document's three
 * hand-rolled tables as carrying the Sprint 4 loss signature (`minHeight` +
 * `alignItems: 'center'` on a `.map`-rendered row `<View>`) with no atomicity
 * anywhere. Sprint 6 deferred it UNMEASURED. This fixture is what lets Sprint 7
 * measure it against a real `renderToBuffer` rather than argue about it.
 *
 * NOT A PARALLEL SHAPE. `HybridFormState` comes from the production
 * `createDefaultFormState()`, not from a hand-built literal, and
 * `SimulationSummary` mirrors the shape `src/__tests__/hybrid-calculator/
 * report-helpers.test.ts` already builds. The only thing constructed here is the
 * hourly `SimulationOutput`, which no test in this repo had built before.
 *
 * DETERMINISM. Every hourly array is a pure function of its index — no
 * randomness, no clock. (The component itself stamps `new Date()` into its cover
 * page; nothing here asserts on that string.)
 */
import React from 'react';
import type { DocumentProps } from '@react-pdf/renderer';
import HybridSimulationReport from '@/components/hybrid/HybridSimulationReport';
import { createDefaultFormState } from '@/lib/hybrid-calculator/form-defaults';
import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';
import type {
  SimulationSummary,
  SimulationOutput,
} from '@/lib/hybrid-calculator/engine/types';

/**
 * Topology 4 (PV + Battery + Generator) opens EVERY topology-gated branch: the
 * monthly table renders all its columns and `inputSummaryRows` fires all four
 * blocks (10 rows).
 *
 * EBATT-429 Sprint 8 — ONE EXCEPTION, do not over-read this. `energyBalanceRows`
 * gates on DATA as well as topology (`summary.pvOutput`, `summary.batterySupplied`,
 * `summary.generatorOutput`). `hybridSummary()` below populates none of the three,
 * so at topology 4 its three conditional blocks are all skipped and it derives 3 of
 * a possible 10 labels. Widening it is Sprint 9+ work and moves rendered content, so
 * it must be re-measured against EXPECTED_PAGES.
 */
export const HYBRID_TOPOLOGY_ID = 4;

export const HYBRID_SIMULATION_ID = 'EBATT-429-SIM-0001';

const HOURS_PER_YEAR = 8760;

/**
 * `hourly[i]` varies with the hour of day AND the day of year, so the twelve
 * monthly totals differ from each other. A flat fill would make all twelve rows
 * carry the same string and a lost row would be undetectable by text presence.
 */
function hourlySeries(base: number, amplitude: number): number[] {
  return Array.from(
    { length: HOURS_PER_YEAR },
    (_, i) => base + amplitude * ((i % 24) + Math.floor(i / 24) / 10),
  );
}

export function hybridFormState(): HybridFormState {
  return { ...createDefaultFormState(), topology: HYBRID_TOPOLOGY_ID };
}

export function hybridSummary(): SimulationSummary {
  return {
    totalEnergyDemand: 1_234_567,
    energyUnsupplied: 12_345,
    unsuppliedPercent: 1.5,
  };
}

export function hybridOutput(): SimulationOutput {
  return {
    topology: { id: HYBRID_TOPOLOGY_ID, name: 'PV + Battery + Generator' },
    hourlyLoad: hourlySeries(5_000, 120),
    hourlyPV: hourlySeries(3_000, 90),
    hourlyGenerator: hourlySeries(1_500, 40),
    // 8761, per `SimulationOutput`'s comment: includes the initial state.
    hourlySoC: Array.from({ length: HOURS_PER_YEAR + 1 }, (_, i) => 50 + (i % 40)),
    hourlyUnsupplied: hourlySeries(10, 2),
    summary: hybridSummary(),
  };
}

export interface HybridReportOptions {
  /** Overrides the default form state; the no-arg call stays four pages (EBATT-952). */
  formState?: HybridFormState;
}

/**
 * The real document, Pro render (no DRAFT watermark — one less text layer over
 * the tables the measurement reads back).
 */
export function hybridReportDocument(
  options: HybridReportOptions = {},
): React.ReactElement<DocumentProps> {
  return React.createElement(HybridSimulationReport, {
    simulationId: HYBRID_SIMULATION_ID,
    topologyId: HYBRID_TOPOLOGY_ID,
    summary: hybridSummary(),
    formState: options.formState ?? hybridFormState(),
    hourlyData: hybridOutput(),
    pro: true,
  }) as React.ReactElement<DocumentProps>;
}
