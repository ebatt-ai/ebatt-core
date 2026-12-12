// @vitest-environment jsdom
/**
 * EBATT-229a Sprint 3 — LocalSuppliersPanel tests (spec §8.1.C).
 *
 * (a) Anonymisation regression: rendered text must contain no @, no /phone/i,
 *     no /email/i. The fixture is hand-curated to be free of those substrings.
 * (b) Get Quote click opens a dialog (asserts role="dialog" present).
 * (c) DIY toggle hides the supplier panel and shows the AS/NZS banner.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';

import { LocalSuppliersPanel } from '@/components/hybrid/LocalSuppliersPanel';
import { DIYProfessionalToggle, type InstallPath } from '@/components/hybrid/DIYProfessionalToggle';
import type { VendorListingSummary } from '@/app/api/v1/hybrid/cost-analysis/route';

const FIXTURE_SUPPLIERS: VendorListingSummary[] = [
  {
    id: 'vl-001',
    manufacturerId: 1,
    manufacturerName: 'SolarHub NZ',
    category: 'solar_pv',
    productName: 'Residential 400W Module',
    brand: 'SolarHub NZ',
    priceAmount: 320,
    priceCurrency: 'NZD',
    priceType: 'unit',
    certifications: ['IEC 61215'],
    leadTimeDays: 14,
    warrantyYears: 25,
  },
  {
    id: 'vl-002',
    manufacturerId: 2,
    manufacturerName: 'BatteryWorks NZ',
    category: 'battery',
    productName: 'LFP Storage Module',
    brand: 'BatteryWorks NZ',
    priceAmount: 1200,
    priceCurrency: 'NZD',
    priceType: 'per_kwh',
    certifications: ['CEC Approved', 'AS NZS 5139'],
    leadTimeDays: 21,
    warrantyYears: 10,
  },
  {
    id: 'vl-003',
    manufacturerId: 3,
    manufacturerName: 'AucklandPower',
    category: 'inverter',
    productName: 'Hybrid Inverter 5kW',
    brand: 'AucklandPower',
    priceAmount: 2400,
    priceCurrency: 'NZD',
    priceType: 'unit',
    certifications: ['AS NZS 4777'],
    leadTimeDays: 7,
    warrantyYears: 5,
  },
];

afterEach(() => {
  cleanup();
});

describe('LocalSuppliersPanel anonymisation', () => {
  it('renders no @ sign, no "phone", no "email" anywhere in panel text', () => {
    render(
      <LocalSuppliersPanel
        suppliers={FIXTURE_SUPPLIERS}
        resolvedCountry="NZ"
        resolvedRegion="NI"
        systemSpec={{ topologyId: 4 }}
      />,
    );
    const text = document.body.textContent ?? '';
    expect(text).not.toContain('@');
    expect(text).not.toMatch(/phone/i);
    expect(text).not.toMatch(/email/i);
  });
});

describe('LocalSuppliersPanel Get Quote', () => {
  it('opens a modal dialog when a Get Quote button is clicked', () => {
    render(
      <LocalSuppliersPanel
        suppliers={FIXTURE_SUPPLIERS}
        resolvedCountry="NZ"
        resolvedRegion="NI"
        systemSpec={{ topologyId: 4 }}
      />,
    );
    const buttons = screen.getAllByRole('button', { name: /get quote/i });
    fireEvent.click(buttons[0]!);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

function ToggleHarness(): React.ReactElement {
  const [path, setPath] = useState<InstallPath>('professional');
  return (
    <div>
      <DIYProfessionalToggle value={path} onChange={setPath} />
      {path === 'professional' ? (
        <LocalSuppliersPanel
          suppliers={FIXTURE_SUPPLIERS}
          resolvedCountry="NZ"
          resolvedRegion="NI"
          systemSpec={{ topologyId: 4 }}
        />
      ) : (
        <div data-testid="asnzs-banner">
          Grid-connect installs in Australia/NZ require a CEC-certified electrician (AS/NZS 4777).
          DIY component prices below; you are responsible for compliance.
        </div>
      )}
    </div>
  );
}

describe('LocalSuppliersPanel + DIYProfessionalToggle integration', () => {
  it('hides the supplier panel and shows the AS/NZS banner when DIY is selected', () => {
    render(<ToggleHarness />);
    expect(screen.getByText(/local suppliers/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^DIY$/ }));
    expect(screen.queryByText(/local suppliers/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('asnzs-banner')).toBeInTheDocument();
    expect(screen.getByTestId('asnzs-banner').textContent).toMatch(/AS\/NZS 4777/);
  });
});
