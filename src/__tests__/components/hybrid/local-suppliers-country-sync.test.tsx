// @vitest-environment jsdom
/**
 * BUG-FIX-122 — country-override → LocalSuppliersPanel sync.
 *
 * Mounts <SimulationResultsView> with a mocked global.fetch that returns:
 *   • empty localSuppliers when no countryCode param is present
 *   • one AU/NSW VendorListingSummary fixture when countryCode=AU&regionCode=NSW
 *
 * Asserts: changing the Country override <select> from default to "AU:NSW"
 * causes <LocalSuppliersPanel> to re-render with the AU listings (proving
 * that the parent's single shared fetch is the source of truth, not the
 * stale country-less mount fetch that previously stuck the panel on the
 * empty state).
 *
 * Renders the production component (faithful path) — the spec's harness
 * alternative is not used here because the production component mounts
 * cleanly under jsdom once the dynamic PdfDownloadSection / auth / quote
 * hook modules are mocked.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';
import type { VendorListingSummary } from '@/app/api/v1/hybrid/cost-analysis/route';

vi.mock('next/dynamic', () => ({
  default: () => {
    function MockedDynamic(): React.ReactElement {
      return <div data-testid="mocked-dynamic" />;
    }
    return MockedDynamic;
  },
}));

vi.mock('@/hooks/useAuthCheck', () => ({
  useAuthCheck: () => ({ user: null }),
}));

vi.mock('@/hooks/useRequestQuote', () => ({
  useRequestQuote: () => ({ requestQuote: vi.fn(), isLoading: false, error: null }),
  buildHybridQuoteTitle: () => 'Quote',
  serializeHybridSourceData: () => '{}',
  estimateAnnualCycles: () => 0,
  averageDOD: () => 0,
}));

import { SimulationResultsView } from '@/app/hybrid-calculator/SimulationResultsView';

const AU_NSW_SUPPLIER: VendorListingSummary = {
  id: 'vl-au-nsw-1',
  manufacturerId: 42,
  manufacturerName: 'EverExceed Australia',
  category: 'battery',
  productName: 'EverExceed LFP 5kWh',
  brand: 'EverExceed',
  priceAmount: 2500,
  priceCurrency: 'AUD',
  priceType: 'unit',
  certifications: ['CEC Approved'],
  leadTimeDays: 14,
  warrantyYears: 10,
};

const ZERO_COST_PAYLOAD = {
  costResult: { lcoe: 0, totalCapex: 0, annualFuel: 0, annualOM: 0, lifecycleCost: 0 },
  componentCosts: { pvCapex: 0, batteryCapex: 0, generatorCapex: 0, bosCapex: 0, totalCapex: 0 },
  annualCosts: {
    fuel: 0,
    pvOM: 0,
    batteryOM: 0,
    generatorOMFixed: 0,
    generatorOMRuntime: 0,
    totalOM: 0,
    totalAnnual: 0,
  },
  config: { projectLifetimeYears: 25, discountRate: 0.08, batteryLifetimeYears: 10 },
  batteryReplacementYears: [],
};

function makeFormState(): HybridFormState {
  return {
    topology: 4,
    latitude: '-33.86',
    longitude: '151.20',
    controlMode: 1,
    summerLoads: Array(24).fill('1000'),
    winterLoads: Array(24).fill('1000'),
    summerSigma: '0.1',
    winterSigma: '0.1',
    loadPreset: 'custom',
    pv: {
      dcOutput: '5000',
      coupling: 'DC',
      acOutput: '5000',
      powerTempCoefficient: '-0.4',
      environmentalDerating: '5',
      manufacturerToleranceDerating: '3',
      efficiency: '95',
      tilt: '30',
      azimuth: '0',
      albedo: '0.2',
      monthlyClearness: Array(12).fill('0.6'),
      monthlyTemps: Array(12).fill('20'),
    },
    battery: {
      numBatteries: '4',
      nominalCapacity: '200',
      nominalVoltage: '48',
      efficiency: '95',
      initialCharge: '50',
      minCharge: '20',
      chargeSetpoint: '90',
      pvOutputSetpoint: '80',
      rampStartTime: '06:00',
      rampStopTime: '18:00',
      dischargeHours: ['1'],
      dischargeCurrents: ['10'],
    },
    generator: {
      numGenerators: '1',
      nominalCapacity: '5000',
      minLoading: '30',
      fuelEfficiency: '0.3',
      chargerEfficiency: '85',
    },
  };
}

function makeSummary(): SimulationSummary {
  return {
    totalEnergyDemand: 8760,
    energyUnsupplied: 0,
    unsuppliedPercent: 0,
  };
}

beforeEach(() => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    const isCostAnalysis = url.includes('/api/v1/hybrid/cost-analysis');
    if (!isCostAnalysis) {
      return new Response(JSON.stringify({ result: null }), { status: 200 });
    }
    const params = new URL(url, 'http://localhost').searchParams;
    const countryCode = params.get('countryCode');
    const regionCode = params.get('regionCode');
    if (countryCode === 'AU' && regionCode === 'NSW') {
      return new Response(
        JSON.stringify({
          result: {
            ...ZERO_COST_PAYLOAD,
            localSuppliers: [AU_NSW_SUPPLIER],
            resolvedCountry: 'AU',
            resolvedRegion: 'NSW',
            detectedFromProjectContext: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        result: {
          ...ZERO_COST_PAYLOAD,
          localSuppliers: [],
          resolvedCountry: null,
          resolvedRegion: null,
          detectedFromProjectContext: false,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  // Seed sessionStorage so CountryOverrideSelect's persisted value is the
  // default ('') and the test starts in the country-less state regardless
  // of prior runs.
  if (typeof window !== 'undefined') {
    window.sessionStorage.clear();
  }
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('LocalSuppliersPanel ↔ Country override sync', () => {
  it('repopulates from empty → AU/NSW listings when the dropdown changes', async () => {
    render(
      <SimulationResultsView
        simulationId="sim-test-122"
        simulationSummary={makeSummary()}
        topologyId={4}
        formState={makeFormState()}
        onBack={() => {}}
      />,
    );

    // Initial mount fetch (no country params) → empty supplier list.
    await waitFor(() => {
      expect(screen.getByText(/no local suppliers/i)).toBeInTheDocument();
    });
    expect(screen.queryAllByText(/EverExceed/)).toHaveLength(0);

    // User picks "Australia / NSW" in the country override dropdown.
    const countrySelect = screen.getByLabelText(/country override/i) as HTMLSelectElement;
    fireEvent.change(countrySelect, { target: { value: 'AU:NSW' } });

    // Parent's lifted state triggers a fresh fetch with countryCode/regionCode;
    // <LocalSuppliersPanel> then renders the seeded AU/NSW listing.
    await waitFor(() => {
      expect(screen.queryAllByText(/EverExceed/).length).toBeGreaterThan(0);
    });
    expect(screen.queryByText(/no local suppliers/i)).not.toBeInTheDocument();
  });
});
