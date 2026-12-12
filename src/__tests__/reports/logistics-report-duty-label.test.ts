// @vitest-environment node
/**
 * EBATT-649 — the PDF's Landed Cost "Duty Rate" cell.
 *
 * Cases 10-11: the US fixture (dutyRatePercent 3.4, destinationCountry 'US')
 * prints "3.4% (indicative)" exactly once, and an NZ override prints no label.
 * The exactly-once count in case 10 is what keeps case 11's negative from
 * passing vacuously.
 */
import { describe, it, expect } from 'vitest';
import { makeLogisticsProps, logisticsDocument } from './logistics-report-fixture';
import { renderText, RENDER_TIMEOUT_MS } from './pdf-render-harness';

function countIndicative(text: string): number {
  return text.split('(indicative)').length - 1;
}

describe('LogisticsReportPDF — duty rate label (EBATT-649)', () => {
  it(
    'should print the Duty Rate as "3.4% (indicative)" for the US fixture',
    async () => {
      const text = await renderText(logisticsDocument(makeLogisticsProps()));
      expect(text).toContain('3.4% (indicative)');
      expect(text).toContain('7.5% (indicative)');
      expect(text.split('3.4% (indicative)').length - 1).toBe(1);
      expect(countIndicative(text)).toBe(2);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should print the Duty Rate without a label for NZ',
    async () => {
      const base = makeLogisticsProps();
      const props = makeLogisticsProps({
        inputSummary: { ...base.inputSummary, destinationCountry: 'NZ' },
      });
      const text = await renderText(logisticsDocument(props));
      expect(text).not.toContain('indicative');
    },
    RENDER_TIMEOUT_MS,
  );
});
