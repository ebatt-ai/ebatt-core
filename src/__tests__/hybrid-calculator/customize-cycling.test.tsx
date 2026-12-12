// @vitest-environment jsdom
/**
 * Both hybrid clients — Customize This Design carries the CYC-1 bank
 * (EBATT-952 Sprint 3).
 *
 * `useHybridForm` and the two quick-design children are mocked so the subject
 * is `handleQuickDesignCustomize`'s last `updateField` call: the carried
 * `cyclingSizing` must land after the topology/latitude/PV/battery prefills,
 * and a scenario without a bank must carry `null`. The mock factories are
 * hoisted, so every value they close over lives in `vi.hoisted`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

interface TestScenario {
  simulationInput: {
    system: { topology: number; latitude: number; longitude: number; controlMode: number };
    pv: null;
    battery: null;
    generator: null;
  };
  batterySizing?: { chemistry: string; ratedAh100h: number | null };
}

function scenario(withBank: boolean): TestScenario {
  return {
    simulationInput: {
      system: { topology: 3, latitude: -1.29, longitude: 36.82, controlMode: 1 },
      pv: null,
      battery: null,
      generator: null,
    },
    ...(withBank ? { batterySizing: { chemistry: 'lithium', ratedAh100h: null } } : {}),
  };
}

const BALANCED = scenario(true);

const { form, state } = vi.hoisted(() => {
  const balanced = {
    simulationInput: {
      system: { topology: 3, latitude: -1.29, longitude: 36.82, controlMode: 1 },
      pv: null,
      battery: null,
      generator: null,
    },
    batterySizing: { chemistry: 'lithium', ratedAh100h: null },
  };
  const noBank = {
    simulationInput: {
      system: { topology: 3, latitude: -1.29, longitude: 36.82, controlMode: 1 },
      pv: null,
      battery: null,
      generator: null,
    },
  };
  const withBattery = {
    simulationInput: {
      system: { topology: 4, latitude: -1.29, longitude: 36.82, controlMode: 2 },
      pv: null,
      battery: { nBatt: 214, vDc: 48, socMin: 0.4 },
      generator: null,
    },
    batterySizing: { chemistry: 'lithium', ratedAh100h: null as number | null, installedAh: 21369.36, nBatt: 214 },
  };
  const fakeForm = {
    formState: {} as Record<string, unknown>,
    currentStep: 0,
    setCurrentStep: vi.fn(),
    updateField: vi.fn(),
    handleTopologySelect: vi.fn(),
    handlePresetChange: vi.fn(),
    handleLoadCellChange: vi.fn(),
    handlePVUpdate: vi.fn(),
    handleBatteryUpdate: vi.fn(),
    handleGeneratorUpdate: vi.fn(),
    isStepValid: vi.fn(() => true),
    handleNext: vi.fn(),
    handleBack: vi.fn(),
  };
  return {
    form: fakeForm,
    state: {
      output: { scenarios: [balanced, balanced, balanced] } as {
        scenarios: Array<typeof balanced | typeof noBank | typeof withBattery>;
      },
      outputWithBank: { scenarios: [balanced, balanced, balanced] },
      outputWithoutBank: { scenarios: [noBank, noBank, noBank] },
      outputWithBattery: { scenarios: [withBattery, withBattery, withBattery] },
      balanced,
      withBattery,
    },
  };
});

vi.mock('@/hooks/useHybridForm', async () => {
  const { createDefaultFormState } = await import('@/lib/hybrid-calculator/form-defaults');
  form.formState = createDefaultFormState() as unknown as Record<string, unknown>;
  return { useHybridForm: () => form };
});

vi.mock('@/components/hybrid/quick-design/QuickDesignFlow', async () => {
  const React = await import('react');
  return {
    QuickDesignFlow: ({ onComplete }: { onComplete: (output: unknown) => void }) => {
      React.useEffect(() => {
        onComplete(state.output);
      }, [onComplete]);
      return React.createElement('div', null, 'quick-design-flow');
    },
  };
});

vi.mock('@/components/hybrid/quick-design/QuickDesignResults', async () => {
  const React = await import('react');
  return {
    QuickDesignResults: ({ onCustomize }: { onCustomize: (scenario: unknown) => void }) =>
      React.createElement(
        'button',
        { onClick: () => onCustomize(state.output.scenarios[1]) },
        'customize-design',
      ),
  };
});

import LegacyHybridClient from '@/app/hybrid-calculator/LegacyHybridClient';
import { CosmicHybridClient } from '@/app/hybrid-calculator/CosmicHybridClient';

beforeEach(() => {
  vi.clearAllMocks();
  state.output = state.outputWithBank;
});

afterEach(() => {
  cleanup();
});

async function customizeAndReadLastCarry(): Promise<unknown[]> {
  render(
    // Both clients are rendered by the caller's `describe`; this helper only
    // clicks through to the customize handler.
    <Harness />,
  );
  fireEvent.click(await screen.findByText('customize-design'));
  await waitFor(() => expect(form.updateField).toHaveBeenCalled());
  return form.updateField.mock.calls.at(-1) as unknown[];
}

let Harness: () => ReactElement;

describe('LegacyHybridClient customize carry', () => {
  beforeEach(() => {
    Harness = () => <LegacyHybridClient />;
  });

  it('carries the balanced scenario batterySizing as the last updateField call', async () => {
    const last = await customizeAndReadLastCarry();
    expect(last).toEqual(['cyclingSizing', BALANCED.batterySizing]);
  });

  it('carries null when the scenario has no batterySizing', async () => {
    state.output = state.outputWithoutBank;
    const last = await customizeAndReadLastCarry();
    expect(last).toEqual(['cyclingSizing', null]);
  });

  it('prefills the CYC-1 per-string discharge curve and the percent SoC floor', async () => {
    state.output = state.outputWithBattery;
    render(<Harness />);
    fireEvent.click(await screen.findByText('customize-design'));
    await waitFor(() => expect(form.updateField).toHaveBeenCalled());
    const perUnitAh = state.withBattery.batterySizing.installedAh / state.withBattery.batterySizing.nBatt;
    const c10 = perUnitAh / 10;
    expect(form.handleBatteryUpdate).toHaveBeenCalledWith('nominalCapacity', perUnitAh.toFixed(1));
    expect(form.handleBatteryUpdate).toHaveBeenCalledWith(
      'dischargeCurrents',
      [6, 2.6, 1.8, 1.2, 1].map((factor) => (c10 * factor).toFixed(2)),
    );
    expect(form.handleBatteryUpdate).toHaveBeenCalledWith('minCharge', '40');
    expect(form.updateField).toHaveBeenLastCalledWith('cyclingSizing', state.withBattery.batterySizing);
  });
});

describe('CosmicHybridClient customize carry', () => {
  beforeEach(() => {
    Harness = () => <CosmicHybridClient />;
  });

  it('carries the balanced scenario batterySizing as the last updateField call', async () => {
    const last = await customizeAndReadLastCarry();
    expect(last).toEqual(['cyclingSizing', BALANCED.batterySizing]);
  });

  it('carries null when the scenario has no batterySizing', async () => {
    state.output = state.outputWithoutBank;
    const last = await customizeAndReadLastCarry();
    expect(last).toEqual(['cyclingSizing', null]);
  });

  it('prefills the CYC-1 per-string discharge curve and the percent SoC floor', async () => {
    state.output = state.outputWithBattery;
    render(<Harness />);
    fireEvent.click(await screen.findByText('customize-design'));
    await waitFor(() => expect(form.updateField).toHaveBeenCalled());
    const perUnitAh = state.withBattery.batterySizing.installedAh / state.withBattery.batterySizing.nBatt;
    const c10 = perUnitAh / 10;
    expect(form.handleBatteryUpdate).toHaveBeenCalledWith('nominalCapacity', perUnitAh.toFixed(1));
    expect(form.handleBatteryUpdate).toHaveBeenCalledWith(
      'dischargeCurrents',
      [6, 2.6, 1.8, 1.2, 1].map((factor) => (c10 * factor).toFixed(2)),
    );
    expect(form.handleBatteryUpdate).toHaveBeenCalledWith('minCharge', '40');
    expect(form.updateField).toHaveBeenLastCalledWith('cyclingSizing', state.withBattery.batterySizing);
  });
});
