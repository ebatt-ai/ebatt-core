/**
 * EBATT-429 — fixtures and the derived-content oracle for the real IEEE 485
 * Calculation Record.
 *
 * Split out of `pdf-render-harness.ts` (at that file's own
 * "Fixtures for the real Calculation Record" divider) because the two halves
 * answer different questions and neither needs the other's imports: the harness
 * is renderer-facing and knows nothing about IEEE 485, this file is
 * document-facing and performs no rendering or extraction of its own. It also
 * brings both files under `.claude/rules/quality-gates.md`'s 300-line cap, which
 * the single 386-line harness breached.
 *
 * NOT a suite — same reason as the harness: vitest's default collection glob is
 * `**\/*.{test,spec}.?(c|m)[jt]s?(x)`, which no file here matches.
 */
import React from 'react';
import type { DocumentProps } from '@react-pdf/renderer';
import IEEE485ComplianceCert, {
  buildSystemParamsRows,
  buildSizingResultsRows,
  buildAssumptionsRows,
  METHOD_ITEMS,
  formatDesignMarginNote,
} from '@/components/tools/IEEE485ComplianceCert';
import type { IEEE485ComplianceCertProps } from '@/components/tools/IEEE485ComplianceCert';
import type { IEEE485Result } from '@/lib/calculations/shared/types';

/**
 * EBATT-429 Sprint 2: `complianceNotes` AND `warnings` are both non-empty.
 *
 * Sprint 1's fixture shipped `warnings: []`, which made every Method assertion
 * exercise only the `complianceNotes` leg and skip the `warnings` leg silently —
 * the assertion could not fail for a defect it was written to catch. Knock-on,
 * intended: `getCalculationState()` now returns 'ADVISORIES RAISED' for this
 * fixture. No other suite consumes it.
 */
export const makeResult = (): IEEE485Result => ({
  uncorrectedCellSize: 100,
  temperatureFactor: 1.11,
  designMargin: 1.15,
  agingFactor: 1.25,
  requiredCellCapacity: 180.5,
  cellsInSeries: 60,
  stringCapacity: 180.5,
  energyCapacity: 21.7,
  periods: [],
  worstCasePeriod: 3,
  maxCumulativeCellSize: 150,
  warnings: [
    'Ambient temperature is below the 25 °C reference; verify the installed Kt against the cell datasheet.',
    'Peak-to-average current ratio exceeds 2.0; confirm the charger rating covers the recharge duty.',
  ],
  complianceNotes: [
    'Sized per IEEE 485-2020 duty cycle method',
    'Aging factor of 1.25 applied for end-of-life capacity per §6.3.4',
  ],
  totalDurationHours: 8,
  peakCurrent: 250,
  avgCurrent: 120,
  peakToAverageRatio: 2.08,
  worstCaseKt: 1.052,
  worstCaseKtPeriod: 1,
  effectiveEfficiency: 0.95,
  tempMarginAdjustment: 1.05,
  subHourFloorApplied: false,
});

export const makeCertProps = (): IEEE485ComplianceCertProps => ({
  metadata: {
    title: 'IEEE 485 Battery Sizing',
    reportType: 'ieee485_compliance',
    generatedAt: '2026-08-20',
    reportId: 'EBATT-429-TEST',
  },
  batterySpecs: {
    capacity: 180.5,
    voltage: 120,
    type: 'vrla',
    typeName: 'VRLA (Valve Regulated Lead-Acid)',
    maxDOD: 0.8,
    temperature: 25,
    industry: 'telecom',
    industryName: 'Telecommunications',
    designMargin: 15,
  },
  calculations: {
    temperatureFactors: { Kt: 1.052, adjustedPeukertN: 1.12, tempRateFactor: 0.98 },
    loadAnalysis: {
      totalDuration: 8,
      avgCurrent: 120,
      peakCurrent: 250,
      peakToAverageRatio: 2.08,
    },
    capacityFactors: {
      tempMarginAdjustment: 1.05,
      effectiveAgingFactor: 1.25,
      effectiveEfficiency: 0.95,
      totalMargin: 1.44,
    },
    finalCapacity: 180.5,
  },
  ieee485Result: makeResult(),
  pro: true,
});

/**
 * The real Calculation Record as a renderable document.
 *
 * The assertion is needed because a React element is typed by the component's
 * PROPS, not by what it returns: `IEEE485ComplianceCert` renders a `<Document>`,
 * but its element type is `ReactElement<IEEE485ComplianceCertProps>`. Narrowing
 * here keeps `renderText` honestly typed for every other caller.
 *
 * Takes the props so a caller can render the SAME object it derived its
 * expectations from — `makeCertProps()` twice would produce two equal-but-
 * distinct fixtures, and equality is not the property the oracle needs.
 */
export function calculationRecord(
  props: IEEE485ComplianceCertProps = makeCertProps(),
): React.ReactElement<DocumentProps> {
  return React.createElement(
    IEEE485ComplianceCert,
    props,
  ) as React.ReactElement<DocumentProps>;
}

/** One section's worth of strings the rendered record must contain. */
export interface ExpectedSection {
  section: string;
  strings: string[];
}

/**
 * EBATT-429 Sprint 2 — DERIVE what the Calculation Record must contain from the
 * very props it is rendered from.
 *
 * Sprint 1 asserted against a hand-written seven-row literal, so a dropped
 * System Parameters, Assumptions or Method item was invisible to it. Reading the
 * same builders the document reads means the expectation cannot silently drift
 * from the document, and a section that renders as a bare heading fails here.
 *
 * The Method entry carries FOUR sources, not the three SPEC §5 lists: the fixed
 * `METHOD_ITEMS`, the dynamic design-margin bullet (`formatDesignMarginNote`),
 * the engine's `complianceNotes` and its `warnings`. Omitting the design-margin
 * bullet would leave an oracle that cannot fail when that bullet is dropped.
 */
export function expectedRecordStrings(
  props: IEEE485ComplianceCertProps,
): ExpectedSection[] {
  const { batterySpecs, calculations, ieee485Result } = props;
  return [
    {
      section: 'System Parameters',
      strings: buildSystemParamsRows(batterySpecs, calculations, ieee485Result).map((r) =>
        String(r.parameter),
      ),
    },
    {
      section: 'Sizing Results',
      // EBATT-485 (#717): `buildSizingResultsRows` now takes `specs` first — the
      // Energy Capacity row derives kWh from the ceiled Ah, as the paid PDF does.
      // This oracle maps LABELS only, so no expectation moves.
      strings: buildSizingResultsRows(batterySpecs, ieee485Result).map((r) =>
        String(r.parameter),
      ),
    },
    {
      section: 'Assumptions and Basis',
      strings: buildAssumptionsRows(batterySpecs, calculations, ieee485Result).map((r) =>
        String(r.parameter),
      ),
    },
    {
      section: 'Method',
      strings: [
        ...METHOD_ITEMS,
        formatDesignMarginNote(ieee485Result),
        ...ieee485Result.complianceNotes,
        ...ieee485Result.warnings,
      ],
    },
  ];
}
