// @vitest-environment jsdom
/**
 * ScenarioDetail — CYC-1 result copy (EBATT-944 Sprint 4).
 *
 * jsdom has no ResizeObserver, so the two recharts children are replaced with
 * null; the subject is the BOM text and the three lines below it, not the
 * charts. Every string below is read from `scenario.batterySizing`, so a
 * hard-coded sentence in the component would fail these assertions.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

vi.mock('@/components/hybrid/quick-design/LoadGenerationChart', () => ({
  LoadGenerationChart: () => null,
}));

vi.mock('@/components/hybrid/quick-design/CostBreakdownPie', () => ({
  CostBreakdownPie: () => null,
}));

import { ScenarioDetail } from '@/components/hybrid/quick-design/ScenarioDetail';
import { generateQuickDesignScenarios } from '@/lib/hybrid-calculator/auto-sizer/auto-sizer';
import type {
  AutonomyHours,
  QuickDesignBatterySizing,
  QuickDesignInput,
  QuickDesignScenario,
} from '@/lib/hybrid-calculator/auto-sizer/types';

const MARGIN_NOTE =
  'No design margin applied (ADR-078: none by default; enter designMargin to add one).';

function battery(installedAh: number, batteryShare: number): QuickDesignBatterySizing {
  return {
    methodVersion: 'CYC-1',
    standard: 'AS/NZS 4509.2:2010',
    governingCheck: 'energy-storage',
    designTemperatureC: 29.2,
    systemVoltage: 48,
    installedAh,
    batteryKWh: (installedAh * 48) / 1000,
    nBatt: Math.max(1, Math.ceil(installedAh / 100)),
    socMin: 0.2,
    batteryShare,
    designMarginNote: MARGIN_NOTE,
    provisional: null,
    warnings: [],
    notChecked: [],
  };
}

const BATTERIES_12: readonly [
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
] = [battery(12800, 0.4), battery(16000, 0.5), battery(19200, 0.6)];

const BATTERIES_24: readonly [
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
] = [battery(25600, 0.8), battery(32000, 1.0), battery(38400, 1.2)];

function input(autonomyHours: AutonomyHours): QuickDesignInput {
  return {
    applicationId: 'telecom',
    size: 'medium',
    location: { latitude: -1.29, longitude: 36.82 },
    autonomyHours,
    budgetPreference: 'balanced',
  };
}

function scenarioAt(
  autonomyHours: AutonomyHours,
  index: 0 | 1 | 2,
  batteries: readonly QuickDesignBatterySizing[],
): QuickDesignScenario {
  return generateQuickDesignScenarios(input(autonomyHours), batteries).scenarios[index];
}

function patchBatterySizing(
  scenario: QuickDesignScenario,
  patch: Partial<QuickDesignBatterySizing>,
): QuickDesignScenario {
  return {
    ...scenario,
    batterySizing: { ...scenario.batterySizing!, ...patch },
  };
}

afterEach(cleanup);

describe('ScenarioDetail CYC-1 result copy', () => {
  it('shows the exact method row and the design-temperature qualifier', () => {
    render(<ScenarioDetail scenario={scenarioAt(12, 1, BATTERIES_12)} />);

    expect(screen.getByText('CYC-1 — AS/NZS 4509.2:2010')).toBeInTheDocument();
    expect(screen.getByText('29.2 °C (coldest monthly mean)')).toBeInTheDocument();
  });

  it('renders the provisional sentence only when it is non-null', () => {
    const base = scenarioAt(12, 1, BATTERIES_12);
    render(<ScenarioDetail scenario={base} />);
    expect(screen.queryByText('Provisional: recheck at commissioning.')).not.toBeInTheDocument();
    cleanup();

    render(
      <ScenarioDetail
        scenario={patchBatterySizing(base, { provisional: 'Provisional: recheck at commissioning.' })}
      />,
    );

    expect(screen.getByText('Provisional: recheck at commissioning.')).toBeInTheDocument();
  });

  it('renders the design-margin sentence from the result, and omits it when null', () => {
    render(<ScenarioDetail scenario={scenarioAt(12, 1, BATTERIES_12)} />);
    expect(screen.getByText(MARGIN_NOTE)).toBeInTheDocument();
    cleanup();

    render(
      <ScenarioDetail
        scenario={patchBatterySizing(scenarioAt(12, 1, BATTERIES_12), {
          designMarginNote: null,
        })}
      />,
    );
    expect(screen.queryByText(MARGIN_NOTE)).not.toBeInTheDocument();
  });

  it('states the balanced 12-hour share as 50% of the daily load', () => {
    render(<ScenarioDetail scenario={scenarioAt(12, 1, BATTERIES_12)} />);

    expect(
      screen.getByText(
        'Battery sized to supply 50% of the daily load between recharges; PV and the generator serve the rest directly.',
      ),
    ).toBeInTheDocument();
  });

  it('states the premium 24-hour share as 100% for 1.20 days', () => {
    render(<ScenarioDetail scenario={scenarioAt(24, 2, BATTERIES_24)} />);

    expect(
      screen.getByText(
        'Battery sized to supply 100% of the daily load between recharges for 1.20 days; PV and the generator serve the rest directly.',
      ),
    ).toBeInTheDocument();
  });

  it('names the lead-acid chemistry and its 100 h basis', () => {
    render(
      <ScenarioDetail
        scenario={patchBatterySizing(scenarioAt(12, 1, BATTERIES_12), {
          chemistry: 'vrla',
          ratedAh100h: 1200,
        })}
      />,
    );

    expect(screen.getByText('Lead-acid (VRLA)')).toBeInTheDocument();
    expect(screen.getByText('1200 Ah at 100 h')).toBeInTheDocument();
  });

  it('names lithium and omits the lead-acid capacity basis', () => {
    render(
      <ScenarioDetail
        scenario={patchBatterySizing(scenarioAt(12, 1, BATTERIES_12), {
          chemistry: 'lithium',
          ratedAh100h: 1200,
        })}
      />,
    );

    expect(screen.getByText('LFP (lithium)')).toBeInTheDocument();
    expect(screen.queryByText('Capacity basis')).not.toBeInTheDocument();
    expect(screen.queryByText('1200 Ah at 100 h')).not.toBeInTheDocument();
  });

  it('renders only the old battery rows when batterySizing is absent', () => {
    const withoutSizing = { ...scenarioAt(12, 1, BATTERIES_12) };
    delete withoutSizing.batterySizing;

    render(<ScenarioDetail scenario={withoutSizing} />);

    expect(screen.getByText('Capacity')).toBeInTheDocument();
    expect(screen.getByText('DC bus voltage')).toBeInTheDocument();
    expect(screen.queryByText(/^CYC-1 —/)).not.toBeInTheDocument();
    expect(screen.queryByText(MARGIN_NOTE)).not.toBeInTheDocument();
    expect(screen.queryByText(/of the daily load between recharges/)).not.toBeInTheDocument();
    expect(screen.queryByText('Chemistry')).not.toBeInTheDocument();
    expect(screen.queryByText('Capacity basis')).not.toBeInTheDocument();
  });
});
