// @vitest-environment jsdom
/**
 * EBATT-642 cases 7–8 — the DIY compliance banner rendered from the production
 * <SimulationResultsView>.
 *
 * Mounts the real component (not a harness copy of the banner) and drives the
 * same path a user takes: wait for the cost-analysis data so the Country
 * override <select> renders, choose NZ (or AU as the control), press DIY, then
 * assert the amber banner text. A mocked global.fetch answers the cost-analysis
 * GET with `resolvedCountry` mirroring the requested `countryCode`.
 *
 * The `.border-amber-700` class is not unique (it also appears on the fetch
 * error and in two other panels), so assertions are made on text content, never
 * on the class alone.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';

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
    latitude: '-41.27',
    longitude: '173.28',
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

const costUrls: string[] = [];

function renderResults(): void {
  render(
    <SimulationResultsView
      simulationId="sim-test-642"
      simulationSummary={makeSummary()}
      topologyId={4}
      formState={makeFormState()}
      onBack={() => {}}
    />,
  );
}

async function selectCountry(value: string): Promise<HTMLSelectElement> {
  const select = (await screen.findByLabelText(/country override/i)) as HTMLSelectElement;
  fireEvent.change(select, { target: { value } });
  await waitFor(() => {
    expect(costUrls.some((u) => u.includes(`countryCode=${value}`))).toBe(true);
  });
  return select;
}

beforeEach(() => {
  costUrls.length = 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    const isCostAnalysis = url.includes('/api/v1/hybrid/cost-analysis');
    if (!isCostAnalysis) {
      return new Response(JSON.stringify({ result: null }), { status: 200 });
    }
    costUrls.push(url);
    const params = new URL(url, 'http://localhost').searchParams;
    const countryCode = params.get('countryCode');
    return new Response(
      JSON.stringify({
        result: {
          ...ZERO_COST_PAYLOAD,
          localSuppliers: [],
          resolvedCountry: countryCode ?? null,
          resolvedRegion: null,
          detectedFromProjectContext: false,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  if (typeof window !== 'undefined') {
    window.sessionStorage.clear();
  }
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('EBATT-642 NZ DIY compliance banner', () => {
  it('should show the EWRB/CoC banner for NZ on the DIY path', async () => {
    renderResults();
    await selectCountry('NZ');

    fireEvent.click(screen.getByRole('button', { name: 'DIY' }));

    const banner = await screen.findByText(/EWRB/);
    expect(banner.textContent).toMatch(/EWRB/);
    expect(banner.textContent).toMatch(/Certificate of Compliance \(CoC\)/);
    expect(banner.textContent).not.toMatch(/CEC/);
  });

  it('should keep the CEC banner for AU on the DIY path', async () => {
    renderResults();
    await selectCountry('AU');

    fireEvent.click(screen.getByRole('button', { name: 'DIY' }));

    const banner = await screen.findByText(/CEC accreditation/);
    expect(banner.textContent).toMatch(/CEC accreditation/);
  });
});
