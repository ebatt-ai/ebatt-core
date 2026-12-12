// @vitest-environment node
/**
 * EBATT-653 — real render of a `LogisticsReportPDF` built from
 * `buildLogisticsInputSummary()`.
 *
 * T10: an NZ destination prints the Destination row and no "(indicative)".
 * T11: an AU destination prints "5% (indicative)" exactly once — the
 * exactly-once count keeps T10's negative from passing vacuously (the
 * EBATT-649 precedent in logistics-report-duty-label.test.ts).
 */
import { describe, it, expect } from 'vitest';
import { makeLogisticsProps, logisticsDocument } from './logistics-report-fixture';
import { renderText, RENDER_TIMEOUT_MS } from './pdf-render-harness';
import { buildLogisticsInputSummary } from '@/lib/design-package/logistics-input-summary';

function storedStep(destinationCountry: string, dutyRatePercent: number) {
  return {
    hazmat: { chemistry: 'LiFePO4', unNumber: 'UN3480' },
    containerization: { containersNeeded: 2, totalWeightKg: 120 },
    landedCost: { dutyRatePercent, transportMode: 'sea' },
    destinationCountry,
  };
}

function propsFor(destinationCountry: string, dutyRatePercent: number) {
  const base = makeLogisticsProps();
  return makeLogisticsProps({
    inputSummary: buildLogisticsInputSummary(storedStep(destinationCountry, dutyRatePercent)),
    result: {
      ...base.result,
      landedCost: { ...base.result.landedCost!, dutyRatePercent },
    },
  });
}

describe('LogisticsReportPDF — destination from the stored step (EBATT-653)', () => {
  it(
    'T10: prints the Destination row for NZ and no indicative label',
    async () => {
      const text = await renderText(logisticsDocument(propsFor('NZ', 0)));

      expect(text).toContain('Destination');
      expect(text).toContain('NZ');
      expect(text).not.toContain('indicative');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'T11: prints "5% (indicative)" exactly once for AU',
    async () => {
      const text = await renderText(logisticsDocument(propsFor('AU', 5)));

      expect(text).toContain('5% (indicative)');
      expect(text).toContain('7.5% (indicative)');
      // 2 is correct: '7.5% (indicative)' contains '5% (indicative)'.
      expect(text.split('5% (indicative)').length - 1).toBe(2);
      expect(text.split('(indicative)').length - 1).toBe(2);
    },
    RENDER_TIMEOUT_MS,
  );
});
