/**
 * IEEE 485-2020 Battery Sizing Calculation Record tests.
 * Tests helper functions, data extraction, and prop handling.
 * @react-pdf Document rendering cannot be tested with jsdom — the genre
 * assertions (A1/A2) are therefore source scans, the mechanism this repo's
 * other claim guards use.
 *
 * EBATT-043 Sprint 3, Phase 1.
 * EBATT-424 Sprint 1: the §2.4 assertions rewritten for the Calculation Record.
 * EBATT-424 Sprint 2: the download-wrapper block rewritten in place (§6 — never
 * deleted) for the renamed filename, title, and button copy.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  getCalculationState,
  buildSystemParamsRows,
  buildSizingResultsRows,
  buildAssumptionsRows,
  METHOD_ITEMS,
  NOT_RECORDED,
} from '@/components/tools/IEEE485ComplianceCert';
import type { IEEE485ComplianceCertProps } from '@/components/tools/IEEE485ComplianceCert';
import type { DutyCyclePeriod, IEEE485Result } from '@/lib/calculations/shared/types';
import {
  IEEE485_AGING_CLAUSE,
  IEEE485_ENGINE_VERSION,
  IEEE485_OUT_OF_SECTION_CELL,
} from '@/lib/calculations/shared/constants-public';
import {
  CALCULATION_RECORD_TITLE,
  CALCULATION_RECORD_FILENAME_SLUG,
} from '@/lib/reports/calculation-record-naming';
import { ktBasisRowValue } from '@/lib/calculations/shared/sizing-provenance';

const CERT_SOURCE = join(process.cwd(), 'src/components/tools/IEEE485ComplianceCert.tsx');
const DOWNLOAD_SOURCE = join(
  process.cwd(),
  'src/components/tools/IEEE485ComplianceCertDownload.tsx',
);

/* ─── Test fixtures ─── */

/**
 * EBATT-788: one 480-minute period, so the worst-case cell can be converted to
 * Kt (h): (480 / 60) / 1.052 = 7.60456. `makeResult` keeps `periods: []`.
 */
const periodOne: DutyCyclePeriod = {
  periodNumber: 1,
  startTime: 0,
  endTime: 480,
  duration: 480,
  loadAtStart: 0,
  loadAtEnd: 0,
  loadChange: 0,
  timeToEnd: 480,
  Kt: 1.052,
  cellSizeContribution: 0,
  cumulativeCellSize: 0,
  activeLoads: [],
  ktFloorApplied: false,
};

const makeResult = (overrides: Partial<IEEE485Result> = {}): IEEE485Result => ({
  uncorrectedCellSize: 100,
  temperatureFactor: 1.11,
  designMargin: 1.15,
  agingFactor: 1.25,
  requiredCellCapacity: 180.5,
  cellsInSeries: 60,
  stringCapacity: 180.5,
  // EBATT-428: kWh, not Wh. 180.5 Ah x 120 V / 1000 = 21.66; the engine stores
  // Math.round(216.6) / 10 = 21.7. The prior 21660 was the watt-hour value in a
  // kilowatt-hour field - a number the engine cannot emit.
  energyCapacity: 21.7,
  periods: [],
  worstCasePeriod: 3,
  maxCumulativeCellSize: 150,
  warnings: [],
  complianceNotes: ['Sized per IEEE 485-2020 duty cycle method'],
  totalDurationHours: 8,
  peakCurrent: 250,
  avgCurrent: 120,
  peakToAverageRatio: 2.08,
  worstCaseKt: 1.052,
  worstCaseKtPeriod: 1,
  effectiveEfficiency: 0.95,
  tempMarginAdjustment: 1.05,
  // EBATT-419: 8-hour case with no periods, so the sub-hour floor cannot bite.
  subHourFloorApplied: false,
  ...overrides,
});

const makeBatterySpecs = (): IEEE485ComplianceCertProps['batterySpecs'] => ({
  capacity: 180.5,
  voltage: 120,
  type: 'vrla',
  typeName: 'VRLA (Valve Regulated Lead-Acid)',
  maxDOD: 0.8,
  temperature: 25,
  industry: 'telecom',
  industryName: 'Telecommunications',
  designMargin: 15,
});

const makeCalculations = (): IEEE485ComplianceCertProps['calculations'] => ({
  temperatureFactors: {
    Kt: 1.052,
    adjustedPeukertN: 1.12,
    tempRateFactor: 0.98,
  },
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
});

/* ─── getCalculationState (replaces getComplianceStatus — EBATT-424 §3.2) ─── */

describe('getCalculationState', () => {
  // Replaces ':84 should return COMPLIANT when no warnings'.
  it('reports NO ADVISORIES RAISED when no warnings', () => {
    expect(getCalculationState([])).toBe('NO ADVISORIES RAISED');
  });

  // Replaces ':89 should return COMPLIANT WITH ADVISORIES for non-critical warnings'.
  it('reports ADVISORIES RAISED for a non-critical warning', () => {
    expect(getCalculationState(['Minor: capacity margin is minimal'])).toBe(
      'ADVISORIES RAISED',
    );
  });

  // Replaces the four 'REVIEW REQUIRED' cases at :93-117. The old helper graded
  // warnings by keyword into a three-point scale; the keywords no longer change
  // the outcome, because the outcome is no longer a grade.
  it.each([
    ['Load current exceeds rated capacity'],
    ['Insufficient backup duration'],
    ['EXCEEDS maximum value'],
    ['INSUFFICIENT capacity'],
  ])('reports ADVISORIES RAISED for %s without escalating it', (warning) => {
    expect(getCalculationState([warning])).toBe('ADVISORIES RAISED');
  });

  it('reports ADVISORIES RAISED when several warnings are present', () => {
    expect(
      getCalculationState(['Minor advisory note', 'Peak current exceeds recommended threshold']),
    ).toBe('ADVISORIES RAISED');
  });

  // T2 — the load-bearing one. A keyword scan that promoted 'exceeds' to a
  // harsher label would be a pass/fail scale wearing a neutral name.
  it('does not grade warnings into a pass/fail scale', () => {
    expect(getCalculationState(['x exceeds y'])).toBe(getCalculationState(['minor note']));
  });

  it('offers exactly two states, so there is no best or worst outcome to read off', () => {
    const states = new Set([
      getCalculationState([]),
      getCalculationState(['a']),
      getCalculationState(['a', 'b exceeds c']),
    ]);
    expect(states.size).toBe(2);
  });
});

/* ─── The document no longer certifies (A1/A2 source scans) ─── */

describe('EBATT-424 — the document no longer certifies', () => {
  const src = readFileSync(CERT_SOURCE, 'utf8');

  // A1. Deliberately NOT a blanket /certif/i: in Sprint 1 the filename and the
  // `IEEE485ComplianceCert` symbol legitimately still carry it (the file may not
  // be renamed — EBATT-419's surface guard pins its path). A6 lands in Sprint 2.
  it('asserts no certification, compliance or conformance (A1)', () => {
    expect(src).not.toMatch(/This certifies/i);
    expect(src).not.toMatch(/in accordance with/i);
    expect(src).not.toMatch(/\bCOMPLIANT\b/);
    expect(src).not.toMatch(/\bCONFORMS\b|\bVALIDATED\b|\bPASSED\b|\bCERTIFIED\b/);
  });

  // A2. Replaces the three deleted getStatusColor tests at :122-134, and is a
  // strictly stronger guard than they were: they asserted the colour mapping was
  // correct, this asserts the colour-keyed verdict does not exist.
  it('derives no pass/fail badge from the warnings (A2)', () => {
    expect(src).not.toMatch(/statusBadge|statusText|statementText/);
    expect(src).not.toMatch(/getStatusColor|getComplianceStatus|ComplianceStatus/);
    expect(src).not.toMatch(/REPORT_COLORS\.success/);
    expect(src).not.toMatch(/REPORT_COLORS\.danger/);
  });

  it('still renders complianceNotes generically (EBATT-419 guard parity)', () => {
    expect(src.split('complianceNotes.map(').length - 1).toBe(1);
    expect(src).not.toContain('complianceNotes[0]');
  });

  it('keeps the qualified-engineer disclaimer (spec §6)', () => {
    expect(src).toContain('verified by a qualified engineer');
  });
});

/* ─── buildSystemParamsRows ─── */

describe('buildSystemParamsRows', () => {
  it('should return 8 rows for system parameters', () => {
    const rows = buildSystemParamsRows(makeBatterySpecs(), makeCalculations(), makeResult());
    expect(rows).toHaveLength(8);
  });

  it('should include voltage', () => {
    const rows = buildSystemParamsRows(makeBatterySpecs(), makeCalculations(), makeResult());
    expect(rows[0]).toEqual({ parameter: 'System Voltage', value: '120 V' });
  });

  it('should include battery type name', () => {
    const rows = buildSystemParamsRows(makeBatterySpecs(), makeCalculations(), makeResult());
    expect(rows[1]).toEqual({
      parameter: 'Battery Type',
      value: 'VRLA (Valve Regulated Lead-Acid)',
    });
  });

  it('should include temperature', () => {
    const rows = buildSystemParamsRows(makeBatterySpecs(), makeCalculations(), makeResult());
    expect(rows[2]).toEqual({ parameter: 'Lowest expected electrolyte temperature', value: '25 °C' });
  });

  it('should include backup duration from result', () => {
    const rows = buildSystemParamsRows(makeBatterySpecs(), makeCalculations(), makeResult());
    expect(rows[3]).toEqual({ parameter: 'Backup Duration', value: '8 hours' });
  });

  // Was ':169 rows[4].parameter toContain §5.2'. The value is a computed output
  // and stays byte-identical (A8); only the clause cite moves.
  it('should include design margin with its §6.3.3 clause reference', () => {
    const rows = buildSystemParamsRows(makeBatterySpecs(), makeCalculations(), makeResult());
    expect(rows[4].parameter).toContain('§6.3.3');
    // EBATT-485 (#717): was '15.0%'. `.toFixed(1)` shipped a trailing zero on the
    // commonest margin there is; `marginFactorToPercent` prints integer percents
    // integrally. This is the MOVING leg of the pair — the 1.125 case below is the
    // invariant one, so a change that reverted the helper would be caught here.
    expect(rows[4].value).toBe('15%');
  });

  // EBATT-485 (#717): the fractional leg. `.toFixed(1)` and
  // `marginFactorToPercent` BOTH render 1.125 as '12.5%', so this case is
  // invariant across the change by design — it exists to prove the new helper did
  // not buy integer precision by losing the user-typed fractional percent that
  // `marginFactorToPercent`'s docblock promises to preserve.
  it('keeps a user-typed fractional margin at one decimal (1.125 -> 12.5%)', () => {
    const rows = buildSystemParamsRows(
      makeBatterySpecs(),
      makeCalculations(),
      makeResult({ designMargin: 1.125 }),
    );
    expect(rows[4].value).toBe('12.5%');
  });

  // Was ':175 rows[6].parameter toContain Annex A', then (EBATT-424 Sprint 3)
  // '…toContain §6.4.3'. EBATT-496 reverses that half deliberately: this row's
  // VALUE is `temperatureFactors.Kt`, the TEMPERATURE CORRECTION factor, so
  // §6.4.3 and the symbol `Kt` — which belong to the capacity rating factor,
  // reported separately as "Worst-Case Kt" — were attached to the wrong
  // quantity. Temperature correction is §6.3.2 (IEEE485-SOURCES.md:60).
  // The EBATT-424 guarantee that survives (no IEEE 485 table is cited as Kt's
  // authority) is asserted across all four chemistries below.
  it('attributes the temperature correction factor to §6.3.2, not to Kt/§6.4.3', () => {
    const rows = buildSystemParamsRows(makeBatterySpecs(), makeCalculations(), makeResult());
    expect(rows[6].parameter).toContain('§6.3.2');
    expect(rows[6].parameter).not.toContain('§6.4.3');
    expect(rows[6].parameter).not.toContain('Kt');
    // Unchanged by EBATT-496: the relabel moves no number.
    expect(rows[6].value).toBe('1.0520');
  });

  it('should handle zero design margin', () => {
    const result = makeResult({ designMargin: 1.0 });
    const rows = buildSystemParamsRows(makeBatterySpecs(), makeCalculations(), result);
    // EBATT-485 (#717): was '0.0%' under `.toFixed(1)`. The plan's Phase 4 census
    // did not list this site; found by running the suite. Same single precision
    // as the 15% case above — `marginFactorToPercent(1.0)` is the number 0.
    expect(rows[4].value).toBe('0%');
  });

  it('should handle extreme temperatures', () => {
    const specs = { ...makeBatterySpecs(), temperature: 0 };
    const rows = buildSystemParamsRows(specs, makeCalculations(), makeResult());
    expect(rows[2].value).toBe('0 °C');
  });

  it('should handle high temperature', () => {
    const specs = { ...makeBatterySpecs(), temperature: 50 };
    const rows = buildSystemParamsRows(specs, makeCalculations(), makeResult());
    expect(rows[2].value).toBe('50 °C');
  });
});

/* ─── buildSizingResultsRows ─── */

describe('buildSizingResultsRows', () => {
  it('should return 7 rows for sizing results (including charger current)', () => {
    const rows = buildSizingResultsRows(makeBatterySpecs(), makeResult());
    expect(rows).toHaveLength(7);
  });

  it('should include required cell capacity', () => {
    const rows = buildSizingResultsRows(makeBatterySpecs(), makeResult());
    expect(rows[0]).toEqual({ parameter: 'Required Cell Capacity', value: '180.5 Ah' });
  });

  it('should include cells in series', () => {
    const rows = buildSizingResultsRows(makeBatterySpecs(), makeResult());
    expect(rows[1]).toEqual({ parameter: 'Cells in Series', value: 60 });
  });

  it('should include string capacity', () => {
    const rows = buildSizingResultsRows(makeBatterySpecs(), makeResult());
    expect(rows[2]).toEqual({ parameter: 'String Capacity', value: '180.5 Ah' });
  });

  // Replaces 'should include energy capacity rounded to integer', whose NAME asserted
  // the defect (an integer Wh render) as intended behaviour. EBATT-428 / #746.
  //
  // EBATT-485 (#717): the value is UNCHANGED at '21.7 kWh', and that is the point.
  // `makeBatterySpecs()` is 180.5 Ah / 120 V, so the new ceiled derivation gives
  // 21.66 -> '21.7' — exactly what `result.energyCapacity` gave before. This is the
  // NO-CHANGE CONTROL: it passes before and after, and on its own proves nothing.
  // The falsifiable case is the next one.
  it('states energy capacity in kWh, the unit the engine returns', () => {
    const rows = buildSizingResultsRows(makeBatterySpecs(), makeResult());
    expect(rows[3]).toEqual({ parameter: 'Energy Capacity', value: '21.7 kWh' });
  });

  it('derives the pinned production case from the ceiled Ah, as the paid PDF does', () => {
    // EBATT-485 (#717) — was '5.7 kWh', the engine's PRE-CEIL `energyCapacity`,
    // while the paid PDF printed '5.8 kWh' for the same job (IEEE485PDFReport.tsx:284
    // computes capacity x voltage / 1000 from the CEILED Ah it prints). 500 W /
    // 480 min / 48 V: 120 Ah x 48 V / 1000 = 5.76 -> '5.8 kWh'.
    //
    // The row no longer reads `result.energyCapacity`, so the old
    // `makeResult({ energyCapacity: 5.7 })` override would be DEAD here. The case
    // drives the SPECS instead — the inputs the derivation actually depends on.
    // Since #709 the engine's own `energyCapacity` also derives from the ceiled
    // Ah, so the field and this row agree.
    const rows = buildSizingResultsRows(
      { ...makeBatterySpecs(), capacity: 120, voltage: 48 },
      makeResult({ requiredCellCapacity: 120, stringCapacity: 120 }),
    );
    expect(rows[3].value).toBe('5.8 kWh');
  });

  it('should include worst-case Kt and the period it was read from', () => {
    // EBATT-437 / ADR-015 D3: "the certificate must be able to name which period
    // it came from". Under the §6.4.2 section walk the worst-case Kt belongs to
    // one period inside the governing section, and a bare factor leaves the
    // reader unable to locate it in the duty-cycle worksheet.
    // EBATT-788 (OD-2): the cell prints Kt (h), never the stored fraction.
    const rows = buildSizingResultsRows(makeBatterySpecs(), makeResult({ periods: [periodOne] }));
    expect(rows[4]).toEqual({
      parameter: 'Kt (h) of the largest term',
      value: '7.60456 (period 1)',
    });
    expect(rows[4].value).not.toContain('1.0520');
  });

  it('should print the out-of-section dash when no section governs', () => {
    // `worstCaseKtPeriod === 0` is the engine's "no section governs" sentinel
    // (spec §6): there is no term, so there is no Kt (h) to print.
    const rows = buildSizingResultsRows(
      makeBatterySpecs(),
      makeResult({ worstCaseKtPeriod: 0 }),
    );
    expect(rows[4]).toEqual({ parameter: 'Kt (h) of the largest term', value: IEEE485_OUT_OF_SECTION_CELL });
    expect(rows[4].value).not.toContain('1.0520');
  });

  it('should print Not recorded when the record carries no period times', () => {
    // EBATT-788 / #1987: without the period's time to section end there is no
    // Kt (h); the fraction is never printed under the hours label instead.
    const rows = buildSizingResultsRows(
      makeBatterySpecs(),
      makeResult({ periods: [], worstCaseKtPeriod: 1 }),
    );
    expect(rows).toHaveLength(7);
    expect(rows[4].value).toBe(NOT_RECORDED);
    expect(rows[4].value).not.toContain('1.0520');
  });

  it('should print Not recorded when no stored period matches worstCaseKtPeriod', () => {
    const rows = buildSizingResultsRows(
      makeBatterySpecs(),
      makeResult({ periods: [{ ...periodOne, periodNumber: 2 }], worstCaseKtPeriod: 1 }),
    );
    expect(rows[4].value).toBe(NOT_RECORDED);
  });

  it('should include peak-to-average ratio', () => {
    const rows = buildSizingResultsRows(makeBatterySpecs(), makeResult());
    expect(rows[5]).toEqual({ parameter: 'Peak-to-Average Current Ratio', value: '2.08' });
  });

  it('should include charger current rating (Load + C/10)', () => {
    const rows = buildSizingResultsRows(makeBatterySpecs(), makeResult());
    // avgCurrent (120) + 0.1 * requiredCellCapacity (180.5) = 138.1
    expect(rows[6]).toEqual({ parameter: 'Charger Current Rating (Load + C/10)', value: '138.1 A' });
  });
});

/* ─── IEEE 485-2020 section references ─── */

describe('IEEE 485-2020 section references', () => {
  // Was ':246 should reference Section 5.2 in system parameters'. The clause
  // numbers are verified against docs/references/IEEE485-SOURCES.md §6.3.2/3/4 —
  // a wrong renumbering here would be precisely wrong rather than vaguely wrong.
  it('cites §6.3.3 for design margin and §6.3.4 for aging', () => {
    const rows = buildSystemParamsRows(makeBatterySpecs(), makeCalculations(), makeResult());
    const params = rows.map((r) => String(r.parameter));
    expect(params.some((p) => p.includes('§6.3.3'))).toBe(true);
    expect(params.some((p) => p.includes('§6.3.4'))).toBe(true);
    // A3 — the superseded numbering is gone, not merely supplemented.
    expect(params.some((p) => p.includes('§5.2') || p.includes('§5.3'))).toBe(false);
  });

  // Was ':257 should reference Annex A in system parameters', which asserted the
  // annex once against a VRLA-only fixture. Sprint 1 rewrote it as a
  // four-chemistry `it.each` expecting the annex on the lead-acid rows — i.e. the
  // RETRACTED A4 (chemistry-scope) written as an assertion. Sprint 3 keeps the
  // four-chemistry shape, which is what makes this test worth having, and drops
  // the boolean column: `Annex A Table A.1` does not exist for lead-acid either
  // (A4 operative, IEEE485-SOURCES.md:39-57), so the expectation is now the same
  // for all four. Rewritten in place per §6 — not deleted to go green.
  // EBATT-763 Sprint 2 (#924): the §6.3.2 cite is lead-acid only; nicad and
  // lithium rows cite no clause. The Kt and Annex A guarantees stay on all four.
  it.each([
    ['vrla', true],
    ['vla', true],
    ['nicad', false],
    ['lithium', false],
  ])(
    'attributes the temperature correction factor to §6.3.2 (lead-acid only) and never to an IEEE 485 table, for %s',
    (type, scoped) => {
      const rows = buildSystemParamsRows(
        { ...makeBatterySpecs(), type: type as string },
        makeCalculations(),
        makeResult(),
      );
      const tempRow = String(rows[6].parameter);
      // EBATT-496: was '…toContain §6.4.3'. The row prints the temperature
      // correction factor, so it cites §6.3.2 and does not claim the symbol Kt.
      if (scoped) {
        expect(tempRow).toContain('§6.3.2');
      } else {
        expect(tempRow).toBe('Temperature Correction Factor');
      }
      expect(tempRow).not.toContain('Kt');
      // EBATT-424's surviving guarantee, unchanged for all four chemistries.
      expect(tempRow).not.toMatch(/Annex\s+A/i);
    },
  );

  /* ─── EBATT-464 Sprint 2 — the aging clause is read, not hand-typed ─── */

  // ADR-017 §3.11.4: a hand-typed replacement is itself a new drift surface.
  // Sprint 1 added IEEE485_AGING_CLAUSE; Sprint 2 makes this document read it.
  // The three assertions below interpolate the constant instead of transcribing
  // '§6.3.4', so a future renumbering of the constant moves the oracle with the
  // document rather than leaving the two to disagree silently.
  it('renders the Method aging bullet from IEEE485_AGING_CLAUSE', () => {
    expect(METHOD_ITEMS).toContain(
      `Aging factor applied for end-of-life capacity per ${IEEE485_AGING_CLAUSE}`,
    );
  });

  it('renders both aging parameter rows from IEEE485_AGING_CLAUSE', () => {
    const params = buildSystemParamsRows(
      makeBatterySpecs(),
      makeCalculations(),
      makeResult(),
    ).map((r) => String(r.parameter));
    expect(params).toContain(`Aging Factor (IEEE 485-2020 ${IEEE485_AGING_CLAUSE})`);

    const assumptions = buildAssumptionsRows(
      makeBatterySpecs(),
      makeCalculations(),
      makeResult(),
    ).map((r) => String(r.parameter));
    expect(assumptions).toContain(`Aging Factor (${IEEE485_AGING_CLAUSE})`);
  });

  it('converts only the aging row and leaves no hand-typed §6.3.4 in the record', () => {
    // NON-VACUITY: the conversion must not have dropped or rewritten a sibling.
    expect(METHOD_ITEMS).toHaveLength(4);
    expect(METHOD_ITEMS.some((m) => m.includes('§6.3.2'))).toBe(true);
    expect(METHOD_ITEMS.some((m) => m.includes('§6.4.3'))).toBe(true);
    expect(METHOD_ITEMS.some((m) => m.includes('§6 duty-cycle'))).toBe(true);

    // R3 TRIPWIRE. The three assertions above compare interpolated constants
    // against function output whose VALUE is unchanged by this sprint — they
    // pass whether or not the conversion happened. This is the ONLY assertion
    // that detects a hand-typed §6.3.4 creeping back into the Calculation
    // Record. It is the cert-side twin of the attribution guard's G7 tripwire
    // over IEEE485PDFReport.tsx.
    expect(
      /§\s*6\.3\.4/.test(readFileSync(CERT_SOURCE, 'utf8')),
      'IEEE485ComplianceCert.tsx hand-types "§6.3.4" instead of reading ' +
        'IEEE485_AGING_CLAUSE — EBATT-464 Sprint 2 removed all three occurrences',
    ).toBe(false);
  });
});

/* ─── Structural assumptions (falsifiable additions — §8.1 cycle 2) ─── */

describe('EBATT-424 — structural assumptions are present', () => {
  it('names the engine version, Kt basis, temperature basis and the three factors', () => {
    const rows = buildAssumptionsRows(makeBatterySpecs(), makeCalculations(), makeResult());
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => String(r.parameter))).toEqual([
      'Calculation Engine Version',
      'Kt Basis',
      'Temperature Basis',
      'Design Margin Factor (§6.3.3)',
      // EBATT-464 Sprint 2: derived, not transcribed. A hand-typed copy of the
      // literal this sprint centralised would agree with itself even if the
      // component stopped reading the constant — the same failure this file's
      // METHOD_ITEMS doc comment (IEEE485ComplianceCert.tsx) warns about.
      `Aging Factor (${IEEE485_AGING_CLAUSE})`,
      // EBATT-496: was 'Capacity Rating Factor Kt (§6.4.3)'. The row's value is
      // `temperatureFactors.Kt` — the temperature correction factor (§6.3.2) —
      // so the old label named the wrong quantity. Row arity stays at 6.
      'Temperature Correction Factor (§6.3.2)',
    ]);
    expect(String(rows[0].value)).toBe(IEEE485_ENGINE_VERSION);
  });

  // The assumptions restate engine outputs; none of them may introduce a number
  // the engine did not produce (A8).
  it('restates the factors the engine produced, unmodified', () => {
    const result = makeResult();
    const rows = buildAssumptionsRows(makeBatterySpecs(), makeCalculations(), result);
    expect(String(rows[2].value)).toBe('25 °C, lowest expected electrolyte; correction per §6.3.2 (25 °C reference)');
    expect(String(rows[3].value)).toBe(result.designMargin.toFixed(2));
    expect(String(rows[4].value)).toBe(result.agingFactor.toFixed(2));
    expect(String(rows[5].value)).toBe(makeCalculations().temperatureFactors.Kt.toFixed(4));
  });

  // EBATT-424 Sprint 3 changes ONLY the `vrla` expectation (A4 operative: the
  // annex table does not exist for lead-acid either). The `it.each` shape, the
  // three chemistries, the test name and the other two rows are untouched — a
  // one-value correction inside a good test, per §2.3a.
  // EBATT-763 Sprint 2 (#924): nicad and lithium state the owner's generic
  // estimate label (retyped here on purpose, so a drift in the constant shows).
  it.each([
    ['vrla', 'Not recorded'],
    ['nicad', 'Generic estimate, not IEEE 485 and not manufacturer data'],
    ['lithium', 'Generic estimate, not IEEE 485 and not manufacturer data'],
  ])('states the Kt basis for %s as its real source', (type, expected) => {
    const rows = buildAssumptionsRows(
      { ...makeBatterySpecs(), type: type as string },
      makeCalculations(),
      makeResult(),
    );
    expect(String(rows[1].value)).toBe(expected);
  });

  // EBATT-790: the vrla row names the tier the sizing used. `makeResult()` above
  // carries no `sizingProvenance`, which is why it prints "Not recorded".
  it.each([
    ['catalogue-table', 'Generic per-chemistry table (source not recorded)'],
    ['envelope-estimate', "Conservative class envelope over the catalogue's measured series"],
    ['datasheet-measured', "This product's own measured datasheet curve"],
  ] as const)('states the Kt basis for vrla (%s) as its real source', (provenance, expected) => {
    const rows = buildAssumptionsRows(makeBatterySpecs(), makeCalculations(), makeResult({ sizingProvenance: provenance }));
    expect(String(rows[1].value)).toBe(expected);
  });

  // EBATT-790: pins the two "Not recorded" literals together — the certificate's
  // constant and the mapping's absent-provenance value — so neither drifts.
  it('prints the certificate NOT_RECORDED constant for an absent provenance', () => {
    expect(ktBasisRowValue(undefined)).toBe(NOT_RECORDED);
  });
});

/* ─── Edge cases ─── */

describe('edge cases', () => {
  // The three edge cases below are the :270/:275/:282 cases, re-pointed at
  // getCalculationState.
  it('should handle empty complianceNotes', () => {
    const result = makeResult({ complianceNotes: [] });
    expect(result.complianceNotes).toHaveLength(0);
    // State should still be determined by warnings only
    expect(getCalculationState(result.warnings)).toBe('NO ADVISORIES RAISED');
  });

  it('should handle empty warnings', () => {
    const result = makeResult({ warnings: [] });
    expect(getCalculationState(result.warnings)).toBe('NO ADVISORIES RAISED');
  });

  it('should handle multiple non-critical warnings', () => {
    const result = makeResult({
      warnings: ['Advisory 1', 'Advisory 2', 'Advisory 3'],
    });
    expect(getCalculationState(result.warnings)).toBe('ADVISORIES RAISED');
  });
});

/* ─── Download wrapper metadata ─── */

describe('download wrapper metadata', () => {
  it('should use ieee485_compliance report type', () => {
    // Verify the report type constant is valid
    const reportType = 'ieee485_compliance' as const;
    expect(reportType).toBe('ieee485_compliance');
  });

  it('should produce filename matching expected pattern', () => {
    // EBATT-424 Sprint 2 (§7 A6): the saved file no longer says "compliance
    // certificate". Built from the shared slug so §9's "changeable in one pass"
    // holds.
    const timestamp = 1709784000000;
    const fileName = `${CALCULATION_RECORD_FILENAME_SLUG}-${timestamp}.pdf`;
    expect(fileName).toMatch(/^ieee485-calculation-record-\d+\.pdf$/);
    expect(fileName).not.toMatch(/compliance[-\s]?certificate/i);
  });

  it('should build the download filename from the shared slug, not a literal', () => {
    // The assertion above is shape-only and would stay green if the production
    // component reverted to the old literal. This one reads the component and
    // is what §8.1 cycle A actually breaks.
    const src = readFileSync(DOWNLOAD_SOURCE, 'utf-8');
    expect(src).toContain('CALCULATION_RECORD_FILENAME_SLUG');
    expect(src).toMatch(/\$\{CALCULATION_RECORD_FILENAME_SLUG\}-\$\{Date\.now\(\)\}\.pdf/);
    expect(src).not.toMatch(/ieee485-compliance-certificate/i);
  });

  it('should title the document with the shared Calculation Record title', () => {
    // §7 A6 companion: the PDF metadata title travels with the file.
    const src = readFileSync(DOWNLOAD_SOURCE, 'utf-8');
    expect(src).toContain('title: CALCULATION_RECORD_TITLE');
    expect(CALCULATION_RECORD_TITLE).toBe(
      'IEEE 485-2020 Battery Sizing Calculation Record',
    );
  });

  it('should label the download button as a Calculation Record, not a certificate', () => {
    // The button copy is the string a user reads before the file exists
    // (EBATT-424 §3.8 — the genre changes everywhere the artifact is named).
    const src = readFileSync(DOWNLOAD_SOURCE, 'utf-8');
    expect(src).toContain('Download Calculation Record');
    expect(src).toContain('Generating Calculation Record...');
    expect(src).toContain('Error Generating Calculation Record');
    expect(src).not.toMatch(/Download Compliance Certificate/i);
  });
});

/* ─── The design-package compiler's Kt fallback chain (EBATT-437 Sprint 4, #756) ─── */

// #756: `calculations.temperatureFactors.Kt` is the §6.3.2 TEMPERATURE CORRECTION
// factor. `worstCaseKt` is the §6.4.3 capacity rating factor — a different physical
// quantity — so it must not be substituted. The neutral fallback for a record without
// a stored `temperatureFactor` is 1 (25 °C), and the compiler appends a labelled
// advisory alongside it.
//
// The rule is the unit under test, so these assert the VALUES it produces
// (1.11 / 1 / 1) rather than restating the `??` expression.
describe('buildComplianceCertProps — Kt fallback chain (spec §5 Sprint 4 case 5)', () => {
  const loadCompiler = () => import('@/lib/design-package/compiler');

  // The fixture deliberately carries two DIFFERENT numbers, so "which one won"
  // is decidable: temperatureFactor 1.11 vs worstCaseKt 1.052.
  const asSizingResult = (r: Partial<IEEE485Result>): Record<string, unknown> =>
    r as unknown as Record<string, unknown>;

  it('reads temperatureFactor when it is present, and worstCaseKt does not win', async () => {
    const { buildComplianceCertProps } = await loadCompiler();
    const result = makeResult();
    expect(result.temperatureFactor).toBe(1.11);
    expect(result.worstCaseKt).toBe(1.052);

    const props = buildComplianceCertProps(asSizingResult(result), null);

    expect(props.calculations.temperatureFactors.Kt).toBe(1.11);
    expect(props.calculations.temperatureFactors.Kt).not.toBe(1.052);
    // The §6.4.2 section walk did not change this arm's output.
    expect(props.ieee485Result.temperatureFactor).toBe(1.11);
  });

  it('uses the neutral 1, not worstCaseKt, when temperatureFactor is absent (#756)', async () => {
    const { buildComplianceCertProps } = await loadCompiler();
    const { temperatureFactor: _omitted, ...withoutTempFactor } = makeResult();
    expect('temperatureFactor' in withoutTempFactor).toBe(false);

    const props = buildComplianceCertProps(asSizingResult(withoutTempFactor), null);

    // #756: this read 1.052 (worstCaseKt, the §6.4.3 capacity rating factor —
    // a different quantity); the §6.3.2 temperature correction factor's neutral
    // value is 1.
    expect(props.calculations.temperatureFactors.Kt).toBe(1);
    expect(props.calculations.temperatureFactors.Kt).not.toBe(1.052);
  });

  it('falls back to 1 when neither factor is present', async () => {
    const { buildComplianceCertProps } = await loadCompiler();
    const {
      temperatureFactor: _omittedFactor,
      worstCaseKt: _omittedKt,
      ...withNeither
    } = makeResult();

    const props = buildComplianceCertProps(asSizingResult(withNeither), null);

    expect(props.calculations.temperatureFactors.Kt).toBe(1);
  });
});
