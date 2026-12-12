// @vitest-environment node
/**
 * EBATT-663 — a real render of `LogisticsReportPDF` built from
 * `buildLogisticsInputSummary()`: a value the logistics bridge estimated is
 * labelled ` (estimated)`, and an absent value stays a bare `—` (amendment A4).
 *
 * T17: weight, quantity and dimensions each print the label exactly once.
 * T17b: a true estimate flag over an undefined value prints the bare em dash —
 * the guard is on the value, not on the flag.
 */
import { describe, it, expect } from 'vitest';
import { makeLogisticsProps, logisticsDocument } from './logistics-report-fixture';
import { renderText, RENDER_TIMEOUT_MS } from './pdf-render-harness';
import { buildLogisticsInputSummary } from '@/lib/design-package/logistics-input-summary';

/** The Shipment Summary slice, bounded by the two section headings. */
function shipmentSummarySlice(text: string): string {
  const start = text.indexOf('Shipment Summary');
  const end = text.indexOf('Hazmat Classification');
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return text.slice(start, end);
}

describe('LogisticsReportPDF — estimated input labels (EBATT-663)', () => {
  it(
    'T17: labels an estimated weight, quantity and dimensions',
    async () => {
      const row = {
        calculationInput: {
          chemistry: 'LiFePO4',
          batteryWeightKg: 62.5,
          batteryDimensions: { lengthMm: 600, widthMm: 400, heightMm: 300 },
          quantity: 432,
        },
        estimatedInputs: { weight: true, dimensions: true, quantity: true },
      };
      const props = makeLogisticsProps({
        inputSummary: buildLogisticsInputSummary(row),
      });
      const text = await renderText(logisticsDocument(props));
      const slice = shipmentSummarySlice(text);

      expect(slice).toMatch(/Battery Weight\s*62\.5 kg \(estimated\)/);
      expect(slice).toMatch(/Quantity\s*432 \(estimated\)/);
      expect(slice).toMatch(/Dimensions\s*600 × 400 × 300 mm \(estimated\)/);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'T17b: an undefined value with a true flag prints a bare em dash',
    async () => {
      const row = {
        calculationInput: {},
        estimatedInputs: { quantity: true, weight: true },
      };
      const props = makeLogisticsProps({
        inputSummary: buildLogisticsInputSummary(row),
      });
      const text = await renderText(logisticsDocument(props));
      const slice = shipmentSummarySlice(text);

      expect(slice).toMatch(/Quantity\s*—/);
      expect(slice).toMatch(/Battery Weight\s*—/);
      expect(slice).not.toContain('— (estimated)');
    },
    RENDER_TIMEOUT_MS,
  );
});
