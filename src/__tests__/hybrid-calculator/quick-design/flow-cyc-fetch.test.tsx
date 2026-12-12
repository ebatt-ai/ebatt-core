// @vitest-environment jsdom
/**
 * QuickDesignFlow — CYC-1 sizing fetch (EBATT-944 Sprint 3).
 *
 * The five selector components are replaced with buttons that invoke their
 * callbacks, so the subject is `handleBudgetComplete`, not the wizard UI. The
 * analytics module is mocked because every step handler calls
 * `trackQuickDesignEvent`, which fetches; without the mock the "exactly one
 * fetch" assertion is unsatisfiable.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

vi.mock('@/lib/hybrid-calculator/auto-sizer/analytics', () => ({
  trackQuickDesignEvent: vi.fn(),
}));

vi.mock('@/components/hybrid/quick-design/ApplicationSelector', () => ({
  ApplicationSelector: ({ onSelect }: { onSelect: (id: string) => void }) =>
    React.createElement('button', { onClick: () => onSelect('telecom') }, 'choose-application'),
}));

vi.mock('@/components/hybrid/quick-design/SizeSelector', () => ({
  SizeSelector: ({ onSelect }: { onSelect: (size: string) => void }) =>
    React.createElement('button', { onClick: () => onSelect('medium') }, 'choose-size'),
}));

vi.mock('@/components/hybrid/quick-design/LocationInput', () => ({
  LocationInput: ({
    onLocationSelect,
  }: {
    onLocationSelect: (location: unknown, solar: unknown) => void;
  }) =>
    React.createElement(
      'button',
      {
        onClick: () =>
          onLocationSelect(
            { latitude: -1.29, longitude: 36.82, displayName: 'Nairobi' },
            null,
          ),
      },
      'choose-location',
    ),
}));

vi.mock('@/components/hybrid/quick-design/AutonomySelector', () => ({
  AutonomySelector: ({ onSelect }: { onSelect: (hours: number) => void }) =>
    React.createElement('button', { onClick: () => onSelect(12) }, 'choose-autonomy'),
}));

vi.mock('@/components/hybrid/quick-design/BudgetSelector', () => ({
  BudgetSelector: ({ onComplete }: { onComplete: (preference: string) => void }) =>
    React.createElement('button', { onClick: () => onComplete('balanced') }, 'choose-budget'),
}));

import { QuickDesignFlow } from '@/components/hybrid/quick-design/QuickDesignFlow';
import type {
  AutoSizerOutput,
  QuickDesignBatterySizing,
} from '@/lib/hybrid-calculator/auto-sizer/types';

const BATTERIES: readonly [
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
] = [
  {
    methodVersion: 'CYC-1',
    standard: 'AS/NZS 4509.2:2010',
    governingCheck: 'energy-storage',
    designTemperatureC: 29.2,
    systemVoltage: 48,
    installedAh: 12800,
    batteryKWh: (12800 * 48) / 1000,
    nBatt: 128,
    socMin: 0.2,
    batteryShare: 0.4,
    designMarginNote:
      'No design margin applied (ADR-078: none by default; enter designMargin to add one).',
    provisional: null,
    warnings: [],
    notChecked: [],
  },
  {
    methodVersion: 'CYC-1',
    standard: 'AS/NZS 4509.2:2010',
    governingCheck: 'energy-storage',
    designTemperatureC: 29.2,
    systemVoltage: 48,
    installedAh: 16000,
    batteryKWh: (16000 * 48) / 1000,
    nBatt: 160,
    socMin: 0.2,
    batteryShare: 0.5,
    designMarginNote:
      'No design margin applied (ADR-078: none by default; enter designMargin to add one).',
    provisional: null,
    warnings: [],
    notChecked: [],
  },
  {
    methodVersion: 'CYC-1',
    standard: 'AS/NZS 4509.2:2010',
    governingCheck: 'energy-storage',
    designTemperatureC: 29.2,
    systemVoltage: 48,
    installedAh: 19200,
    batteryKWh: (19200 * 48) / 1000,
    nBatt: 192,
    socMin: 0.2,
    batteryShare: 0.6,
    designMarginNote:
      'No design margin applied (ADR-078: none by default; enter designMargin to add one).',
    provisional: null,
    warnings: [],
    notChecked: [],
  },
];

function envelope(batteries: readonly QuickDesignBatterySizing[]): {
  ok: boolean;
  json: () => Promise<unknown>;
} {
  return {
    ok: true,
    json: async () => ({ success: true, result: { batteries } }),
  };
}

async function reachStepFive(): Promise<void> {
  fireEvent.click(await screen.findByText('choose-application'));
  fireEvent.click(await screen.findByText('choose-size'));
  fireEvent.click(await screen.findByText('choose-location'));
  fireEvent.click(await screen.findByText('choose-autonomy'));
}

async function clickThroughWizard(): Promise<void> {
  await reachStepFive();
  fireEvent.click(await screen.findByText('choose-budget'));
}

function requestBody(): Record<string, unknown> {
  const init = fetchMock.mock.calls[0][1] as RequestInit;
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('QuickDesignFlow CYC-1 sizing fetch', () => {
  it('makes exactly one sizing request and completes with the three batteries', async () => {
    fetchMock.mockResolvedValue(envelope(BATTERIES));
    const onComplete = vi.fn();

    render(<QuickDesignFlow onComplete={onComplete} onSwitchToFineTune={vi.fn()} />);
    await clickThroughWizard();

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/hybrid/quick-design');

    const output = onComplete.mock.calls[0][0] as AutoSizerOutput;
    expect(output.scenarios).toHaveLength(3);
    output.scenarios.forEach((scenario, index) => {
      expect(scenario.batterySizing).toBe(BATTERIES[index]);
    });

    // The untouched default selection adds no chemistry and no cycling block.
    const body = requestBody();
    expect(body).not.toHaveProperty('chemistry');
    expect(body).not.toHaveProperty('cycling');
  });

  it('posts the entered VRLA chemistry and cycling figures', async () => {
    fetchMock.mockResolvedValue(envelope(BATTERIES));
    const onComplete = vi.fn();

    render(<QuickDesignFlow onComplete={onComplete} onSwitchToFineTune={vi.fn()} />);
    await reachStepFive();

    fireEvent.click(await screen.findByRole('button', { name: 'Cycling details (optional)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lead-acid (VRLA)' }));
    fireEvent.change(screen.getByLabelText('100 h capacity (Ah)'), {
      target: { value: '1200' },
    });
    fireEvent.change(screen.getByLabelText('Maximum depth of discharge (%)'), {
      target: { value: '50' },
    });
    fireEvent.change(screen.getByLabelText('Daily depth of discharge (%)'), {
      target: { value: '50' },
    });
    fireEvent.click(screen.getByText('choose-budget'));

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));

    const body = requestBody();
    expect(body.chemistry).toBe('vrla');
    expect(body.cycling).toMatchObject({
      ratedAh100h: 1200,
      maxDepthOfDischarge: 0.5,
      dailyDepthOfDischargeLimit: 0.5,
    });
  });

  it('shows the engine message and does not navigate on a 400', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        success: false,
        error: { type: 'validation_error', message: 'CYC-1 refused this design' },
      }),
    });
    const onComplete = vi.fn();

    render(<QuickDesignFlow onComplete={onComplete} onSwitchToFineTune={vi.fn()} />);
    await clickThroughWizard();

    expect(await screen.findByText('CYC-1 refused this design')).toBeInTheDocument();
    expect(onComplete).not.toHaveBeenCalled();
  });
});
