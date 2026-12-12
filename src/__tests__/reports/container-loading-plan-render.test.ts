// @vitest-environment node
/**
 * EBATT-663 — a real render of `ContainerLoadingPlanPDF` built from
 * `buildContainerLoadingPlanInput`, through `renderToBuffer` + `unpdf`.
 *
 * T10: a pre-EBATT-661 step prints `—` for every unrecorded value, omits the
 * top-down drawing and stacking cross-section, and says the dimensions were not
 * recorded (A8 pairs each label with its dash).
 * T11: a new-shape step with stored estimate flags draws the layout and labels
 * the estimated values ` (estimated)` (A4: only where the value is defined).
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import type { DocumentProps } from '@react-pdf/renderer';
import ContainerLoadingPlanPDF from '@/components/tools/ContainerLoadingPlanPDF';
import { buildContainerLoadingPlanInput } from '@/lib/design-package/logistics-input-summary';
import type { SharedReportMetadata } from '@/lib/reports/types';
import { renderText, RENDER_TIMEOUT_MS } from './pdf-render-harness';

const METADATA: SharedReportMetadata = {
  title: 'Container Loading Plan',
  reportType: 'container_loading_plan',
  generatedAt: '2026-11-07T00:00:00Z',
  reportId: 'clp-663',
};

const DIMENSIONS_NOT_RECORDED =
  'Battery dimensions were not recorded for this logistics step.';

function containerization() {
  return {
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
  };
}

function legacyStep() {
  return {
    hazmat: { unNumber: 'UN3480', properShippingName: 'Lithium ion batteries', hazardClass: '9' },
    containerization: containerization(),
    destinationCountry: 'NZ',
  };
}

function newShapeStep() {
  return {
    ...legacyStep(),
    calculationInput: {
      chemistry: 'LiFePO4',
      batteryWeightKg: 62.5,
      batteryDimensions: { lengthMm: 600, widthMm: 400, heightMm: 300 },
      quantity: 40,
      palletType: 'EUR',
      transportMode: 'sea',
      originCountry: 'CN',
      destinationCountry: 'NZ',
    },
    estimatedInputs: { weight: true, dimensions: true, quantity: true },
  };
}

function documentFrom(inputParams: Record<string, unknown>): React.ReactElement<DocumentProps> {
  return React.createElement(ContainerLoadingPlanPDF, {
    metadata: METADATA,
    pro: true,
    ...buildContainerLoadingPlanInput(inputParams, null),
  }) as React.ReactElement<DocumentProps>;
}

describe('ContainerLoadingPlanPDF — stored-row rendering (EBATT-663)', () => {
  it(
    'T10: a legacy step prints dashes and no layout',
    async () => {
      const text = await renderText(documentFrom(legacyStep()));

      expect(text).toContain(DIMENSIONS_NOT_RECORDED);
      expect(text).not.toContain('Top-Down View');
      expect(text).not.toContain('Stacking Configuration');
      expect(text).not.toContain('VRLA');
      expect(text).not.toContain('Unknown');
      expect(text).not.toContain('Battery Project');
      expect(text).not.toContain('0 kg');
      expect(text).not.toContain('0 VDC');
      expect(text).not.toContain('0 × 0 × 0 mm');

      // A8: every unrecorded label is paired with the dash.
      expect(text).toMatch(/Project\s*—/);
      expect(text).toMatch(/Battery Model\s*—/);
      expect(text).toMatch(/Chemistry\s*—/);
      expect(text).toMatch(/System Voltage\s*—/);
      expect(text).toMatch(/Unit Weight\s*—/);
      expect(text).toMatch(/Battery Dimensions\s*—/);
      // Not vacuous: the stored battery count still renders.
      expect(text).toMatch(/Quantity\s*40/);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'T11: a new-shape step draws the layout and labels its estimates',
    async () => {
      const text = await renderText(documentFrom(newShapeStep()));

      expect(text).toContain('Top-Down View');
      expect(text).toMatch(/Unit Weight\s*62\.5 kg \(estimated\)/);
      expect(text).toMatch(/Quantity\s*40 \(estimated\)/);
      expect(text).toMatch(/Battery Dimensions\s*600 × 400 × 300 mm \(estimated\)/);
    },
    RENDER_TIMEOUT_MS,
  );
});
