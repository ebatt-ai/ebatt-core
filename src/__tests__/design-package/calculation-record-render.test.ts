/**
 * #1987 — the design-package Calculation Record must render from builder output.
 *
 * `buildComplianceCertProps` rebuilds the certificate props from a stored
 * `sizing_result_json` record. Before this fix it never copied `worstCaseKt`,
 * `peakToAverageRatio`, `avgCurrent` or `worstCaseKtPeriod`, so
 * `buildSizingResultsRows` threw `Cannot read properties of undefined (reading
 * 'toFixed')` and the whole `compliance_cert` item failed for every record — full
 * or legacy. These cases exercise both the row builder and the REAL component
 * under `@react-pdf`'s `renderToBuffer` (via `renderText`).
 *
 * jsdom cannot render @react-pdf, so this file is a node-environment suite
 * (precedent: `src/__tests__/reports/calculation-record-content.test.ts:16-18`).
 * The compiler is imported dynamically, the house pattern in the sibling
 * `compliance-cert-props-fallbacks.test.ts`.
 */
// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  buildSizingResultsRows,
  NOT_RECORDED,
} from '@/components/tools/IEEE485ComplianceCert';
import type { IEEE485ComplianceCertProps } from '@/components/tools/IEEE485ComplianceCert';
import type { DutyCyclePeriod, IEEE485Result } from '@/lib/calculations/shared/types';
import { RENDER_TIMEOUT_MS, renderText } from '../reports/pdf-render-harness';
import { makeResult, makeCertProps, calculationRecord } from '../reports/ieee485-record-fixture';

const loadCompiler = () => import('@/lib/design-package/compiler');

/**
 * EBATT-788: one 480-minute period, so the worst-case cell converts to Kt (h):
 * (480 / 60) / 1.052 = 7.60456. The shared record fixture carries `periods: []`.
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

/**
 * An engine-shaped stored record: every field the certificate reads is present.
 * EBATT-790: the certificate now reads `sizingProvenance` for the "Kt Basis" row,
 * and an engine-shaped record always carries it (EBATT-456), so the whole-text
 * `not.toContain(NOT_RECORDED)` below stays meaningful instead of being weakened.
 */
const FULL = { ...makeResult(), sizingProvenance: 'catalogue-table' as const, periods: [periodOne] } as unknown as Record<string, unknown>;

/** A legacy record: none of the four #1987 fields, and no engine analytics. */
const LEGACY = {
  requiredCellCapacity: 180,
  designMargin: 1.15,
  agingFactor: 1.25,
  temperatureFactor: 1.11,
  warnings: [],
};

/** compiler.tsx:295's cast — the builder's declared shape is narrower than the component's. */
const asCertResult = (result: unknown): IEEE485Result => result as IEEE485Result;

const asCertCalcs = (props: {
  calculations: unknown;
}): IEEE485ComplianceCertProps['calculations'] =>
  props.calculations as IEEE485ComplianceCertProps['calculations'];

/** The real Calculation Record, rendered from compiler-built props. */
async function renderFromSizingResult(sizingResult: Record<string, unknown>): Promise<string> {
  const { buildComplianceCertProps } = await loadCompiler();
  const props = buildComplianceCertProps(sizingResult, null);
  return renderText(
    calculationRecord({
      ...makeCertProps(),
      batterySpecs: props.batterySpecs,
      calculations: asCertCalcs(props),
      ieee485Result: asCertResult(props.ieee485Result),
    }),
  );
}

describe('design-package Calculation Record — #1987', () => {
  it('should print the stored worst-case Kt, ratio and charger current for a full stored record', async () => {
    const { buildComplianceCertProps } = await loadCompiler();
    const props = buildComplianceCertProps(FULL, null);

    const rows = buildSizingResultsRows(props.batterySpecs, asCertResult(props.ieee485Result));

    expect(rows).toHaveLength(7);
    expect(rows[4]).toEqual({ parameter: 'Kt (h) of the largest term', value: '7.60456 (period 1)' });
    expect(rows[4].value).not.toContain('1.0520');
    expect(rows[5].value).toBe('2.08');
    // avgCurrent (120) + 0.1 * requiredCellCapacity (180.5) = 138.1
    expect(rows[6].value).toBe('138.1 A');
  });

  it(
    'should render the design-package Calculation Record for a full stored record',
    async () => {
      const text = await renderFromSizingResult(FULL);

      // EBATT-788: no whole-text check for the fraction's absence: the
      // temperature-correction row prints 1.0520 too.
      expect(text).toContain('7.60456');
      expect(text).toContain('(period 1)');
      expect(text).toContain('2.08');
      expect(text).not.toContain(NOT_RECORDED);
    },
    RENDER_TIMEOUT_MS,
  );

  it('should print Not recorded, not a default, for figures a legacy record lacks', async () => {
    const { buildComplianceCertProps } = await loadCompiler();
    const props = buildComplianceCertProps(LEGACY, null);

    // No fabricated number reaches the certificate.
    expect(props.ieee485Result.worstCaseKt).toBeUndefined();
    expect(props.ieee485Result.worstCaseKtPeriod).toBeUndefined();
    expect(props.ieee485Result.peakToAverageRatio).toBeUndefined();
    expect(props.ieee485Result.avgCurrent).toBeUndefined();

    const rows = buildSizingResultsRows(props.batterySpecs, asCertResult(props.ieee485Result));

    expect(rows).toHaveLength(7);
    expect(rows[4]).toEqual({ parameter: 'Kt (h) of the largest term', value: NOT_RECORDED });
    expect(rows[5].value).toBe(NOT_RECORDED);
    expect(rows[6].value).toBe(NOT_RECORDED);
    // Rows 0–3 keep reading only fields the stored record carries.
    expect(rows[0].value).toBe('180.0 Ah');
  });

  it(
    'should render the Calculation Record for a legacy record without throwing',
    async () => {
      const text = await renderFromSizingResult(LEGACY);

      expect(text).toContain(NOT_RECORDED);
    },
    RENDER_TIMEOUT_MS,
  );

  it('should print Not recorded when a stored record predates worstCaseKtPeriod', async () => {
    // EBATT-788: the fraction alone cannot give Kt (h), and it is never printed
    // under the hours label.
    const { buildComplianceCertProps } = await loadCompiler();
    const props = buildComplianceCertProps({ ...LEGACY, worstCaseKt: 0.85 }, null);

    const rows = buildSizingResultsRows(props.batterySpecs, asCertResult(props.ieee485Result));

    expect(rows[4].value).toBe(NOT_RECORDED);
    expect(rows[4].value).not.toContain('0.85');
  });

  it('should drop a malformed stored periods value and print Not recorded', async () => {
    // EBATT-788 spec §5 case 5: a non-array `periods` is not copied; the other
    // stored figures are unaffected.
    const { buildComplianceCertProps } = await loadCompiler();
    const props = buildComplianceCertProps({ ...FULL, periods: 'garbage' }, null);

    expect(props.ieee485Result.periods).toBeUndefined();

    const rows = buildSizingResultsRows(props.batterySpecs, asCertResult(props.ieee485Result));

    expect(rows[4].value).toBe(NOT_RECORDED);
    expect(rows[5].value).toBe('2.08');
    expect(rows[6].value).toBe('138.1 A');
  });

  it('should treat a non-numeric stored worstCaseKt as not recorded', async () => {
    const { buildComplianceCertProps } = await loadCompiler();
    const props = buildComplianceCertProps({ ...LEGACY, worstCaseKt: '0.85' }, null);

    expect(props.ieee485Result.worstCaseKt).toBeUndefined();

    const rows = buildSizingResultsRows(props.batterySpecs, asCertResult(props.ieee485Result));

    expect(rows[4].value).toBe(NOT_RECORDED);
  });
});
