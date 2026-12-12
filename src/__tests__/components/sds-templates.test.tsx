// @vitest-environment jsdom
/**
 * Unit tests for SDS / SHIP / HAZMAT PDF templates (EBATT-226 Sprint 2).
 * Verifies section count, key content fields, and watermark conditional.
 *
 * `@react-pdf/renderer` primitives are mocked to render fragments so the
 * component trees can be inspected via @testing-library/react.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';

vi.mock('@react-pdf/renderer', () => ({
  Document: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Page: ({ children }: { children: React.ReactNode }) => <div data-testid="page">{children}</div>,
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  StyleSheet: { create: (s: unknown) => s },
}));

vi.mock('@/lib/pdf/watermark', () => ({
  Watermark: ({ status }: { status: string }) => (
    <div data-testid="watermark" data-status={status}>
      WATERMARK
    </div>
  ),
}));

import SafetyDataSheetPDF from '@/components/sds/SafetyDataSheetPDF';
import ShippingDeclarationPDF from '@/components/shipping/ShippingDeclarationPDF';
import HazmatDeclarationPDF from '@/components/hazmat/HazmatDeclarationPDF';
import { getSDSContent } from '@/lib/deliverables/sds-content';
import { buildShippingContext } from '@/lib/deliverables/shipping-content';
import type { HazmatClassification, ContainerLoadResult } from '@/lib/logistics/types';

const project = { name: 'Demo', code: 'DEMO-1', id: 'p1' };

const stubHazmat: HazmatClassification = {
  unNumber: '2800',
  properShippingName: 'Batteries, wet, non-spillable',
  hazardClass: '8',
  packingGroup: 'III',
  requiredLabels: ['Class 8 corrosive'],
  requiredDocuments: ['DG Declaration'],
  transportRestrictions: { sea: 'Class 8 PG III', road: 'Class 8 PG III', air: 'PI872' },
  specialProvisions: ['A67'],
};

const stubContainer: ContainerLoadResult = {
  containerType: '20ft',
  containersRequired: 1,
  batteriesPerPallet: 12,
  stackingLevels: 1,
  palletsRequired: 4,
  totalBatteriesLoaded: 48,
  volumeUtilizationPercent: 65,
  weightUtilizationPercent: 80,
  palletsPerContainer: 8,
  wastedCapacity: 0,
};

const shipCtx = buildShippingContext({
  requirements: { chemistry: 'vrla', batteryModel: 'AGM-200', batteryWeightKg: 60 },
  sizingResult: { cellsInSeries: 24 },
  logisticsResult: { hazmat: stubHazmat, containerization: stubContainer },
  quoteResponse: {
    manufacturerName: 'Acme Cells',
    manufacturerCountry: 'DE',
    unitPriceAmount: 100,
    unitPriceCurrency: 'USD',
    totalPriceAmount: 4800,
  },
});

describe('SDS / SHIP / HAZMAT PDF templates', () => {
  afterEach(() => {
    cleanup();
  });

  it('SDS renders all 16 GHS sections', () => {
    const expectedSectionCount = getSDSContent('vrla').sections.length;
    expect(expectedSectionCount).toBe(16);

    const { container } = render(
      <SafetyDataSheetPDF
        battery={{ chemistry: 'vrla', model: 'AGM-200' }}
        project={project}
      />,
    );

    const sectionTitles = Array.from(container.querySelectorAll('span')).filter((el) =>
      /^Section \d+:/.test(el.textContent ?? ''),
    );
    expect(sectionTitles).toHaveLength(16);
  });

  it('SHIP includes UN number and manufacturer (UN/MFR fields)', () => {
    const { container } = render(
      <ShippingDeclarationPDF data={shipCtx} project={project} />,
    );

    expect(container.textContent ?? '').toContain('UN2800');
    expect(container.textContent ?? '').toContain('Acme Cells');
    expect(container.textContent ?? '').toContain('8507.20');
  });

  it('HAZMAT renders without crash for a minimal data shape', () => {
    expect(() =>
      render(
        <HazmatDeclarationPDF
          data={{ chemistry: 'lithium' }}
          project={project}
        />,
      ),
    ).not.toThrow();
  });

  it('HAZMAT prints HS 8507.20 for a VRLA declaration with no caller hsCode', () => {
    const { container } = render(
      <HazmatDeclarationPDF data={{ chemistry: 'vrla' }} project={project} />,
    );
    const text = container.textContent ?? '';
    expect(text).toContain('8507.20');
    expect(text).not.toContain('8507.10');
  });

  it('Pro variant drops the watermark (pro=true)', () => {
    const { queryAllByTestId } = render(
      <SafetyDataSheetPDF
        battery={{ chemistry: 'vrla' }}
        project={project}
        pro={true}
      />,
    );
    expect(queryAllByTestId('watermark')).toHaveLength(0);
  });

  it('DRAFT variant renders the watermark (pro=false default)', () => {
    const { queryAllByTestId } = render(
      <SafetyDataSheetPDF
        battery={{ chemistry: 'vrla' }}
        project={project}
      />,
    );
    expect(queryAllByTestId('watermark').length).toBeGreaterThan(0);
  });
});
