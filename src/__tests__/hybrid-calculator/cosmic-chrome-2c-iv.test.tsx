// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

import { SummaryCards } from '@/components/hybrid/SummaryCards';
import { InputSummaryCards } from '@/components/hybrid/InputSummaryCards';
import { CostBreakdownPanel } from '@/components/hybrid/CostBreakdownPanel';
import { EnergyBalanceChart } from '@/components/hybrid/EnergyBalanceChart';

import {
  DEFAULT_PV,
  DEFAULT_BATTERY,
  DEFAULT_GENERATOR,
  DEFAULT_SUMMER_LOADS,
  DEFAULT_WINTER_LOADS,
} from '@/lib/hybrid-calculator/form-defaults';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';
import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';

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

const STUB_COST_DATA = {
  costResult: { lcoe: 0.32, totalCapex: 100_000, annualFuel: 2_000, annualOM: 1_000, lifecycleCost: 250_000 },
  componentCosts: { pvCapex: 40_000, batteryCapex: 30_000, generatorCapex: 20_000, bosCapex: 10_000, totalCapex: 100_000 },
  annualCosts: {
    fuel: 2_000, pvOM: 200, batteryOM: 300,
    generatorOMFixed: 200, generatorOMRuntime: 300,
    totalOM: 1_000, totalAnnual: 3_000,
  },
  config: { projectLifetimeYears: 20, discountRate: 0.07, batteryLifetimeYears: 10 },
  batteryReplacementYears: [10],
};

describe('Sprint 2c-iv cosmic chrome hooks', () => {
  it('SummaryCards renders hybrid-summary-cards hook class with per-card data-color', () => {
    const { container } = render(<SummaryCards summary={STUB_SUMMARY} topologyId={4} />);
    expect(container.querySelector('.hybrid-summary-cards')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-summary-cards__card[data-color]')).toBeInTheDocument();
  });

  it('InputSummaryCards renders hybrid-input-summary outer + card + row hooks', () => {
    const { container } = render(<InputSummaryCards formState={STUB_FORM} />);
    expect(container.querySelector('.hybrid-input-summary')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-input-summary__card')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-input-summary__row')).toBeInTheDocument();
  });

  it('CostBreakdownPanel renders hybrid-cost-breakdown outer + lcoe + section hooks', () => {
    const { container } = render(
      <CostBreakdownPanel
        data={STUB_COST_DATA as never}
        loading={false}
        error={null}
        regionId="global"
        onRegionChange={vi.fn()}
        countryOverride={{ country: null, region: null }}
        onCountryChange={vi.fn()}
      />
    );
    expect(container.querySelector('.hybrid-cost-breakdown')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-cost-breakdown__lcoe')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-cost-breakdown__section[data-section="capex"]')).toBeInTheDocument();
  });

  it('EnergyBalanceChart renders hybrid-energy-balance hook class + svg + legend', () => {
    const { container } = render(<EnergyBalanceChart summary={STUB_SUMMARY} topologyId={4} />);
    expect(container.querySelector('.hybrid-energy-balance')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-energy-balance__svg')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-energy-balance__legend')).toBeInTheDocument();
  });
});
