// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

vi.mock('@react-pdf/renderer', () => ({
  PDFDownloadLink: ({ children }: { children: (props: { loading: boolean; error: Error | null }) => React.ReactNode }) =>
    React.createElement(React.Fragment, null, children({ loading: false, error: null })),
  Document: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  Page: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
  View: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
  Text: ({ children }: { children: React.ReactNode }) => React.createElement('span', null, children),
  StyleSheet: { create: (s: unknown) => s },
}));

import { AttributionPill } from '@/components/hybrid/AttributionPill';
import { AttributionPopover } from '@/components/hybrid/AttributionPopover';
import { LocalSuppliersPanel } from '@/components/hybrid/LocalSuppliersPanel';
import { SimulationHistoryPanel } from '@/components/hybrid/SimulationHistoryPanel';
import { PdfDownloadSection } from '@/components/hybrid/PdfDownloadSection';
import { GetQuoteModal } from '@/components/hybrid/GetQuoteModal';

import type { CostConfidence } from '@/lib/hybrid-calculator/cost-model/cost-data-types';
import type { VendorListingSummary } from '@/app/api/v1/hybrid/cost-analysis/route';
import type { SimulationSummary, SimulationOutput } from '@/lib/hybrid-calculator/engine/types';
import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';
import {
  DEFAULT_PV,
  DEFAULT_BATTERY,
  DEFAULT_GENERATOR,
  DEFAULT_SUMMER_LOADS,
  DEFAULT_WINTER_LOADS,
} from '@/lib/hybrid-calculator/form-defaults';

afterEach(cleanup);

const STUB_SUMMARY: SimulationSummary = {
  totalEnergyDemand: 10_000,
  energyUnsupplied: 100,
  unsuppliedPercent: 1.0,
  pvOutput: { totalGHI: 0, totalIncident: 0, totalPV: 8_000, usefulPV: 7_500, excessPV: 500 },
  batterySupplied: 1_200,
  generatorOutput: { loadSupplied: 1_200, excessGen: 0, fuelUsed: 50 },
};

const STUB_FORM: HybridFormState = {
  topology: 4,
  latitude: '-1.286',
  longitude: '36.817',
  controlMode: 1,
  summerLoads: DEFAULT_SUMMER_LOADS.map(String),
  winterLoads: DEFAULT_WINTER_LOADS.map(String),
  summerSigma: '0.1',
  winterSigma: '0.1',
  loadPreset: 'telecom',
  pv: { ...DEFAULT_PV, monthlyClearness: [...DEFAULT_PV.monthlyClearness], monthlyTemps: [...DEFAULT_PV.monthlyTemps] },
  battery: { ...DEFAULT_BATTERY, dischargeHours: [...DEFAULT_BATTERY.dischargeHours], dischargeCurrents: [...DEFAULT_BATTERY.dischargeCurrents] },
  generator: { ...DEFAULT_GENERATOR },
};

const STUB_VENDOR: VendorListingSummary = {
  id: '1',
  manufacturerId: 42,
  manufacturerName: 'SolarTech Ltd',
  category: 'solar_pv',
  productName: 'SolarPanel X200',
  brand: 'SolarTech',
  priceAmount: 250,
  priceCurrency: 'USD',
  priceType: 'per_kwh',
  certifications: ['IEC 61215'],
  leadTimeDays: 30,
  warrantyYears: 10,
};

describe('Sprint 2c-v cosmic chrome hooks — AttributionPill', () => {
  it('renders hybrid-attribution-pill hook class with data-confidence attribute', () => {
    const { container } = render(
      <AttributionPill
        confidence={'high' as CostConfidence}
        source="IEA 2024"
        onClick={vi.fn()}
      />
    );
    const pill = container.querySelector('.hybrid-attribution-pill');
    expect(pill).toBeInTheDocument();
    expect(pill).toHaveAttribute('data-confidence', 'high');
    expect(container.querySelector('.hybrid-attribution-pill__source')).toBeInTheDocument();
  });
});

describe('Sprint 2c-v cosmic chrome hooks — AttributionPopover', () => {
  it('renders hybrid-attribution-popover outer + header + table + row + confidence-cell hooks', () => {
    const STUB_ATTR = [{ field: 'pvCostPerKWp' as const, source: 'IEA 2024', effectiveDate: '2024-01-01', confidence: 'high' as CostConfidence, layer: 'global' as const }];
    const { container } = render(
      <AttributionPopover attributions={STUB_ATTR} onClose={vi.fn()} />
    );
    expect(container.querySelector('.hybrid-attribution-popover')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-attribution-popover__header')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-attribution-popover__table')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-attribution-popover__row')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-attribution-popover__confidence-cell[data-confidence="high"]')).toBeInTheDocument();
  });
});

describe('Sprint 2c-v cosmic chrome hooks — LocalSuppliersPanel', () => {
  it('renders --empty modifier when suppliers list is empty', () => {
    const { container } = render(
      <LocalSuppliersPanel
        suppliers={[]}
        resolvedCountry="Kenya"
        resolvedRegion={null}
        systemSpec={{}}
      />
    );
    expect(container.querySelector('.hybrid-local-suppliers--empty')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-local-suppliers__empty-message')).toBeInTheDocument();
  });

  it('renders __grid + __card + [data-category] when suppliers present', () => {
    const { container } = render(
      <LocalSuppliersPanel
        suppliers={[STUB_VENDOR]}
        resolvedCountry="Kenya"
        resolvedRegion={null}
        systemSpec={{}}
      />
    );
    expect(container.querySelector('.hybrid-local-suppliers__grid')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-local-suppliers__card[data-category="solar_pv"]')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-local-suppliers__cta')).toBeInTheDocument();
  });
});

describe('Sprint 2c-v cosmic chrome hooks — SimulationHistoryPanel', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ result: { simulations: [] } }),
    }));
  });

  it('renders loading branch with --loading modifier before fetch resolves', () => {
    const { container } = render(
      <SimulationHistoryPanel onLoadSimulation={vi.fn()} onBack={vi.fn()} />
    );
    expect(container.querySelector('.hybrid-simulation-history--loading')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-simulation-history__status-text')).toBeInTheDocument();
  });
});

describe('Sprint 2c-v cosmic chrome hooks — PdfDownloadSection', () => {
  it('renders __button with [data-state] attribute (loading branch under jsdom)', () => {
    const { container } = render(
      <PdfDownloadSection
        simulationId="sim-001"
        topologyId={4}
        summary={STUB_SUMMARY}
        formState={STUB_FORM}
        hourlyData={null as unknown as SimulationOutput}
      />
    );
    const btn = container.querySelector('.hybrid-pdf-download-section__button');
    expect(btn).toBeInTheDocument();
    expect(btn).toHaveAttribute('data-state');
  });
});

describe('Sprint 2c-v cosmic chrome hooks — GetQuoteModal', () => {
  it('renders __overlay + __panel + __form when open=true', () => {
    const { container } = render(
      <GetQuoteModal
        open={true}
        vendorId={42}
        vendorName="SolarTech Ltd"
        systemSpec={{}}
        locationSummary={{}}
        onClose={vi.fn()}
      />
    );
    expect(container.querySelector('.hybrid-quote-modal__overlay')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-quote-modal__panel')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-quote-modal__form')).toBeInTheDocument();
  });

  it('renders nothing (null) when open=false', () => {
    const { container } = render(
      <GetQuoteModal
        open={false}
        vendorId={42}
        vendorName="SolarTech Ltd"
        systemSpec={{}}
        locationSummary={{}}
        onClose={vi.fn()}
      />
    );
    expect(container.querySelector('.hybrid-quote-modal__overlay')).not.toBeInTheDocument();
  });
});
