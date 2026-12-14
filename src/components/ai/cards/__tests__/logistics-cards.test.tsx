// @vitest-environment jsdom
/**
 * EBATT-649 — the AI logistics card's duty chip; EBATT-812 adds the tax chip.
 *
 * Cases 7-9 from the spec: an unsourced country (AU) shows
 * "Duty 5% (indicative)", NZ (sourced) shows "Duty 0%" with no label, and a
 * card persisted without `inputSummary` labels the chip because the country is
 * unknown.
 *
 * EBATT-812: the tax chip runs through `formatVatRate`, so an uncited country's
 * chip reads "Tax 10% (indicative)" (case added below) while NZ's reads
 * "Tax 10%" (the null `indicative` check in the NZ case now covers both chips).
 *
 * `next/dynamic` is mocked so the report-download button does not pull
 * `@react-pdf/renderer` into jsdom.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

import { LogisticsCard } from '../logistics-cards';
import type { LogisticsOutput } from '../logistics-cards';

vi.mock('next/dynamic', () => ({ default: () => () => null }));

afterEach(cleanup);

interface DataOptions {
  dutyRatePercent: number;
  destinationCountry?: string;
  withInputSummary?: boolean;
  totalLandedCostUsd?: number | null;
  lineAmount?: number | null;
}

/**
 * A complete `LogisticsOutput`. The duty and tax chips carry "indicative" for an
 * uncited or absent destination (EBATT-812), so only a sourced country such as
 * NZ renders none. A null amount renders as an em dash (EBATT-BUGFIX-3441).
 */
function makeData({
  dutyRatePercent,
  destinationCountry,
  withInputSummary = true,
  totalLandedCostUsd = 0,
  lineAmount = 0,
}: DataOptions): LogisticsOutput {
  return {
    hazmat: {
      unNumber: 'UN2800',
      properShippingName: 'Batteries, wet, non-spillable',
      hazardClass: '8',
      packingGroup: null,
      requiredLabels: ['Corrosive'],
      requiredDocuments: ['Dangerous Goods Declaration'],
      specialProvisions: ['SP238'],
    },
    containerization: {
      containerType: '40ft_hc',
      batteriesPerPallet: 24,
      stackingLevels: 3,
      palletsRequired: 5,
      containersRequired: 1,
      totalBatteriesLoaded: 100,
      volumeUtilizationPercent: 40,
      weightUtilizationPercent: 30,
      palletsPerContainer: 24,
      wastedCapacity: 0,
    },
    landedCost: {
      lineItems: [
        { component: 'Import Duty', amount: lineAmount, description: 'Cost component 1' },
      ],
      totalLandedCostUsd,
      currency: 'USD',
      hsCode: '8507.20',
      dutyRatePercent,
      taxRatePercent: 10,
      disclaimer: 'Estimates only. Consult a licensed customs broker.',
    },
    ...(withInputSummary
      ? {
          inputSummary: {
            chemistry: 'VRLA',
            batteryWeightKg: 30,
            quantity: 100,
            batteryDimensions: { lengthMm: 300, widthMm: 170, heightMm: 220 },
            transportMode: 'sea',
            originCountry: 'CN',
            destinationCountry,
          },
        }
      : {}),
  };
}

describe('LogisticsCard duty chip (EBATT-649)', () => {
  it('should show the duty chip as "Duty 5% (indicative)" for an AU shipment', () => {
    render(
      <LogisticsCard
        data={makeData({ dutyRatePercent: 5, destinationCountry: 'AU' })}
      />,
    );
    expect(screen.getByText('Duty 5% (indicative)')).toBeInTheDocument();
  });

  it('should show the tax chip as "Tax 10% (indicative)" for an AU shipment', () => {
    render(
      <LogisticsCard
        data={makeData({ dutyRatePercent: 5, destinationCountry: 'AU' })}
      />,
    );
    expect(screen.getByText('Tax 10% (indicative)')).toBeInTheDocument();
  });

  it('should show "Duty 0%" without a label for an NZ shipment', () => {
    render(
      <LogisticsCard
        data={makeData({ dutyRatePercent: 0, destinationCountry: 'NZ' })}
      />,
    );
    expect(screen.getByText('Duty 0%')).toBeInTheDocument();
    expect(screen.queryByText(/indicative/)).toBeNull();
  });

  it('should label the chip when inputSummary is absent', () => {
    render(
      <LogisticsCard
        data={makeData({ dutyRatePercent: 3.4, withInputSummary: false })}
      />,
    );
    expect(screen.getByText('Duty 3.4% (indicative)')).toBeInTheDocument();
  });
});

describe('LogisticsCard unavailable amount rendering (EBATT-BUGFIX-3441)', () => {
  it('should show DE duty but "Tax not available" and render a null total without throwing', () => {
    render(
      <LogisticsCard
        data={makeData({
          dutyRatePercent: 3.7,
          destinationCountry: 'DE',
          totalLandedCostUsd: null,
          lineAmount: 462.5,
        })}
      />,
    );
    expect(screen.getByText('Duty 3.7% (indicative)')).toBeInTheDocument();
    expect(screen.getByText('Tax not available')).toBeInTheDocument();
    // null line amount and null total both render as the em dash, never "$0.00".
    expect(screen.queryByText('$0.00')).toBeNull();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('should show "Duty not available" and "Tax not available" for CA with null amounts', () => {
    render(
      <LogisticsCard
        data={makeData({
          dutyRatePercent: 0,
          destinationCountry: 'CA',
          totalLandedCostUsd: null,
          lineAmount: null,
        })}
      />,
    );
    expect(screen.getByText('Duty not available')).toBeInTheDocument();
    expect(screen.getByText('Tax not available')).toBeInTheDocument();
    expect(screen.queryByText('$0.00')).toBeNull();
  });
});
