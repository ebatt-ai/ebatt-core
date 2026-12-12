/**
 * EBATT-429 Sprint 5 — renderable props for the flagship paid IEEE 485 PDF.
 *
 * WHY THIS EXISTS. `src/components/tools/IEEE485PDFReport.tsx` builds its own
 * table rows and imports `ReportTable` ZERO times, so Sprint 4's row-level fix
 * (`src/lib/reports/components.tsx:262-289`) does not reach it. Its row style
 * carries the exact root-cause signature — `minHeight: 24` + `alignItems:
 * 'center'` on a repeated `View` (`IEEE485PDFReport.tsx:112-118`) — and its
 * `loads` array is the USER'S OWN LOAD LIST, with no cap found. That combination
 * is what Sprint 5 Phase 2 had to measure rather than assume.
 *
 * NOT a props factory for the calculators. These values are shaped to be
 * RENDERABLE and MARKER-BEARING, not numerically meaningful — every load carries
 * a unique `type` marker so a rendered-text oracle can count survivors. Do not
 * reuse this to assert anything about IEEE 485 arithmetic; the claim-parity
 * guard at `src/__tests__/tools/ieee485-pdf-claim-parity.test.ts` owns that, and
 * it reads source text rather than rendering.
 *
 * The load count is a PARAMETER because the whole question is what happens as
 * the table crosses a page boundary. 60 is the size at which Sprint 4 measured
 * the loss on `ReportTable` (45 of 60 rows gone, pages 2-4 blank).
 */
import React from 'react';
import type { DocumentProps } from '@react-pdf/renderer';
import type { IEEE485PDFReportProps } from '@/generated/types';
import type { DutyCyclePeriod, IEEE485Result } from '@/lib/calculations/shared/types';
import { BatteryReport } from '@/components/tools/IEEE485PDFReport';

/** `n` uniquely-markered loads. `type` renders uppercased at the row's left. */
export function markerLoads(n: number): IEEE485PDFReportProps['loads'] {
  return Array.from({ length: n }, (_, i) => ({
    type: `load-${i + 1}-of-${n}`,
    power: 1.5 + i * 0.01,
    current: 12.5 + i,
    startTime: i * 5,
    endTime: i * 5 + 5,
    duration: 5,
    description: `Desc ${i + 1} of ${n}`,
  }));
}

/** The marker a rendered-text oracle looks for, as the row prints it. */
export function loadMarker(i: number, n: number): string {
  return `LOAD-${i + 1}-OF-${n}`;
}

/** `n` uniquely-markered duty-cycle periods for the §4 worksheet table. */
export function markerPeriods(n: number): DutyCyclePeriod[] {
  return Array.from({ length: n }, (_, i) => ({
    periodNumber: i + 1,
    startTime: i * 5,
    endTime: i * 5 + 5,
    duration: 5,
    loadAtStart: 10 + i,
    loadAtEnd: 11 + i,
    loadChange: 1,
    timeToEnd: (n - i) * 5,
    Kt: 1.05,
    cellSizeContribution: 2.5,
    // EBATT-429 Sprint 6 — the period row's ONLY uniquely-extractable field, and
    // the value is chosen rather than incidental. The previous `2.5 * (i + 1)`
    // renders "2.50" for period 1, which COLLIDES with every row's
    // `cellSizeContribution: 2.5` — a survivor count built on it reads HIGHER
    // than the truth. `timeToEnd` collides with `startTime` across the sweep for
    // the same reason. 1000 + i renders "1000.00", "1001.00", … and no other
    // numeric field in the row can produce a four-digit integer part (Kt (h) →
    // "0.23810" for 15 min, contribution → "2.50", loads 10-70, times ≤ a few hundred).
    // `periodMarker` below is the matching reader; the non-vacuity case in
    // ieee485-report-pagination.test.ts proves the pair does not over-count.
    cumulativeCellSize: 1000 + i,
    activeLoads: [],
    ktFloorApplied: false,
  }));
}

/** The period marker a rendered-text oracle looks for, as the row prints it. */
export function periodMarker(i: number): string {
  return (1000 + i).toFixed(2);
}

function markerResult(periodCount: number, noteCount: number): IEEE485Result {
  return {
    uncorrectedCellSize: 150.25,
    // EBATT-461 Sprint 6 sweep: a hand-authored RENDERING MARKER, not an engine
    // output. The new IEEE 485-2020 Table 1 engine returns 1.06 at 20 °C, so
    // this pairing no longer reproduces — deliberately. Nothing asserts it:
    // every consumer of this fixture ignores the field, and
    // ieee485-pdf-temperature-copy.test.ts overrides it via documentAt(). Do NOT
    // "correct" it to 1.06; that would imply an engine relationship this
    // fixture explicitly disclaims (:12-17).
    temperatureFactor: 1.052,
    designMargin: 1.1,
    agingFactor: 1.25,
    requiredCellCapacity: 180.5,
    cellsInSeries: 60,
    stringCapacity: 180.5,
    energyCapacity: 21.7,
    periods: markerPeriods(periodCount),
    // EBATT-437 Sprint 4 — LOAD-BEARING, not cosmetic. `worstCasePeriod` is now
    // `S*`, a COUNT of periods in the governing section (ADR-015 :713), and the
    // duty-cycle tables render `—` instead of a number for every period beyond
    // it (spec D2). `periodMarker` above reads `cumulativeCellSize`, the row's
    // only uniquely-extractable field, so leaving this at `1` would make the
    // 40-period sweep in `ieee485-report-pagination.test.ts` find ONE marker
    // instead of 40 — a pagination-geometry failure whose message points
    // nowhere near its cause. This fixture is about page geometry, so every
    // period must stay in-section: `S* = N`.
    worstCasePeriod: periodCount,
    maxCumulativeCellSize: 2.5 * periodCount,
    warnings: [],
    complianceNotes: Array.from(
      { length: noteCount },
      (_, i) => `Compliance note ${i + 1} of ${noteCount} for the swept worksheet.`,
    ),
    totalDurationHours: 8,
    peakCurrent: 240,
    avgCurrent: 115.4,
    peakToAverageRatio: 2.08,
    worstCaseKt: 1.052,
    worstCaseKtPeriod: 1,
    effectiveEfficiency: 0.95,
    tempMarginAdjustment: 1.0,
    subHourFloorApplied: false,
  };
}

export interface IEEE485FixtureOptions {
  loadCount: number;
  /** 0 leaves `ieee485Result` null, which is a supported production shape. */
  periodCount?: number;
  noteCount?: number;
}

export function makeIEEE485Props(
  options: IEEE485FixtureOptions,
): IEEE485PDFReportProps {
  const { loadCount, periodCount = 0, noteCount = 4 } = options;
  return {
    tier: 'submission',
    reportId: 'EBATT-429-SPRINT5',
    batterySpecs: {
      capacity: 180.5,
      voltage: 120,
      type: 'vrla',
      typeName: 'VRLA',
      maxDOD: 0.8,
      temperature: 20,
      industry: 'utility',
      industryName: 'Utility Substation',
    },
    calculations: {
      temperatureFactors: { Kt: 1.052, adjustedPeukertN: 1.15, tempRateFactor: 1.0 },
      loadAnalysis: {
        totalDuration: 480,
        avgCurrent: 115.4,
        peakCurrent: 240,
        peakToAverageRatio: 2.08,
      },
      capacityFactors: {
        tempMarginAdjustment: 1.0,
        effectiveAgingFactor: 1.25,
        effectiveEfficiency: 0.95,
        totalMargin: 1.375,
      },
      finalCapacity: 180.5,
    },
    loads: markerLoads(loadCount),
    chartDataUrl: null,
    ieee485Result: periodCount > 0 ? markerResult(periodCount, noteCount) : null,
  };
}

/** The real `BatteryReport` document, ready for the render harness. */
export function ieee485Document(
  options: IEEE485FixtureOptions,
): React.ReactElement<DocumentProps> {
  return React.createElement(
    BatteryReport,
    makeIEEE485Props(options),
  ) as React.ReactElement<DocumentProps>;
}
