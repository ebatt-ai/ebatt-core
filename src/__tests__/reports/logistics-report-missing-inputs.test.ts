// @vitest-environment node
/**
 * EBATT-661 — a real render of `LogisticsReportPDF` built from
 * `buildLogisticsInputSummary()`: missing inputs print `—`, never a literal.
 *
 * T7 (baseline): the fully-populated fixture renders every Shipment Summary
 * value and carries no em dash in that section.
 * T6 (legacy): a pre-EBATT-661 stored step yields Quantity from
 * `containerization.totalBatteriesLoaded` and four `—` cells, and the render
 * does not throw — the guards at `transportMode.toUpperCase()` and
 * `formatDimensions()` are exercised by real `renderToBuffer` + `unpdf`.
 *
 * Em dashes are counted only inside the slice between the "Shipment Summary"
 * and "Hazmat Classification" headings (amendment A5): the Class-9 warning box
 * and the footer disclaimer each add one em dash to every render, so a
 * whole-document count would measure them instead of the summary cells.
 */
import { describe, it, expect } from 'vitest';
import { makeLogisticsProps, logisticsDocument } from './logistics-report-fixture';
import { renderText, RENDER_TIMEOUT_MS } from './pdf-render-harness';
import { buildLogisticsInputSummary } from '@/lib/design-package/logistics-input-summary';

/** The printed sentinel; spelled as the real U+2014 character. */
const EM_DASH = '—';

/**
 * The Shipment Summary slice, bounded by the two section headings.
 *
 * Asserts both headings are present and ordered before slicing — never slice on
 * an absent index (`-1` would silently measure the wrong region).
 */
function shipmentSummarySlice(text: string): string {
  const start = text.indexOf('Shipment Summary');
  const end = text.indexOf('Hazmat Classification');
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return text.slice(start, end);
}

function emDashes(text: string): number {
  return text.split(EM_DASH).length - 1;
}

/** Real `HazmatClassification` keys (no chemistry field exists on it). */
function hazmat() {
  return {
    unNumber: 'UN3480',
    properShippingName: 'Lithium ion batteries',
    hazardClass: '9' as const,
    packingGroup: null,
    requiredLabels: ['Class 9 Lithium Battery'],
    requiredDocuments: ['Dangerous Goods Declaration'],
    transportRestrictions: { sea: 'IMDG', road: 'ADR', air: 'IATA' },
    specialProvisions: ['SP188'],
  };
}

/** Real `ContainerLoadResult` keys; only `totalBatteriesLoaded` is a legacy input. */
function legacyStep(destinationCountry: string) {
  return {
    hazmat: hazmat(),
    containerization: {
      containerType: '40ft_hc' as const,
      batteriesPerPallet: 24,
      stackingLevels: 3,
      palletsRequired: 2,
      containersRequired: 1,
      totalBatteriesLoaded: 40,
      volumeUtilizationPercent: 12.5,
      weightUtilizationPercent: 30,
      palletsPerContainer: 10,
      wastedCapacity: 4,
    },
    destinationCountry,
  };
}

describe('LogisticsReportPDF — missing Shipment Summary inputs (EBATT-661)', () => {
  // T7 first: its em-dash count is the baseline T6 measures against.
  it(
    'T7: a fully-populated summary renders every value and no em dash',
    async () => {
      const text = await renderText(logisticsDocument(makeLogisticsProps()));
      const slice = shipmentSummarySlice(text);

      expect(slice).toMatch(/LiFePO4/);
      expect(slice).toMatch(/62\.5 kg/);
      expect(slice).toMatch(/Quantity\s*432/);
      expect(slice).toMatch(/SEA/);
      expect(slice).toMatch(/600 × 400 × 300 mm/);
      expect(emDashes(slice)).toBe(0);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'T6: a legacy step prints its stored quantity and four em dashes',
    async () => {
      const base = makeLogisticsProps();
      const populatedText = await renderText(logisticsDocument(makeLogisticsProps()));
      const baseline = emDashes(shipmentSummarySlice(populatedText));

      const props = makeLogisticsProps({
        inputSummary: buildLogisticsInputSummary(legacyStep('NZ')),
        result: base.result,
      });
      const text = await renderText(logisticsDocument(props));
      const slice = shipmentSummarySlice(text);

      expect(slice).toMatch(/Quantity\s*40/);
      expect(slice).toMatch(/Destination\s*NZ/);
      expect(emDashes(slice)).toBe(baseline + 4);
      expect(slice).not.toContain('VRLA');
      expect(slice).not.toContain('SEA');
      expect(text).not.toContain('0 × 0 × 0 mm');
    },
    RENDER_TIMEOUT_MS,
  );
});
