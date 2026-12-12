// @vitest-environment jsdom
/**
 * QuickDesignResults — catalogue chemistry follows the CYC-1 battery
 * (EBATT-952 Sprint 1).
 *
 * The real component is rendered with a mocked ScenarioDetail (its quote button
 * is the only surface needed here), a mocked verification hook and a mocked
 * lead-capture modal. Both fetch bodies — match-products and quotes — must carry
 * the scenario's chemistry, with `LiFePO4` kept for a pre-952 or lithium output.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@/components/hybrid/quick-design/useSimulationVerification', () => ({
  useSimulationVerification: () => ({ status: 'failed' }),
}));

vi.mock('@/components/hybrid/quick-design/ScenarioDetail', () => ({
  ScenarioDetail: ({
    onRequestQuote,
  }: {
    onRequestQuote?: (manufacturerId: number) => void;
  }) => (
    <button type="button" onClick={() => onRequestQuote?.(1)}>
      Request quote
    </button>
  ),
}));

vi.mock('@/components/hybrid/quick-design/LeadCaptureModal', () => ({
  LeadCaptureModal: () => null,
}));

import { QuickDesignResults } from '@/components/hybrid/quick-design/QuickDesignResults';
import { generateQuickDesignScenarios } from '@/lib/hybrid-calculator/auto-sizer/auto-sizer';
import type {
  QuickDesignBatterySizing,
  QuickDesignInput,
} from '@/lib/hybrid-calculator/auto-sizer/types';

const INPUT: QuickDesignInput = {
  applicationId: 'telecom',
  size: 'medium',
  location: { latitude: -1.29, longitude: 36.82 },
  autonomyHours: 12,
  budgetPreference: 'balanced',
};

function battery(
  installedAh: number,
  batteryShare: number,
  patch: Partial<QuickDesignBatterySizing> = {},
): QuickDesignBatterySizing {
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
    designMarginNote: null,
    provisional: null,
    warnings: [],
    notChecked: [],
    ...patch,
  };
}

const VRLA_BATTERIES: readonly [
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
] = [
  battery(12800, 0.4, { chemistry: 'vrla', ratedAh100h: 1200 }),
  battery(16000, 0.5, { chemistry: 'vrla', ratedAh100h: 1200 }),
  battery(19200, 0.6, { chemistry: 'vrla', ratedAh100h: 1200 }),
];

const LITHIUM_BATTERIES: readonly [
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
] = [
  battery(12800, 0.4, { chemistry: 'lithium', ratedAh100h: null }),
  battery(16000, 0.5, { chemistry: 'lithium', ratedAh100h: null }),
  battery(19200, 0.6, { chemistry: 'lithium', ratedAh100h: null }),
];

function stubFetch(): ReturnType<typeof vi.spyOn> {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({ result: { products: [], vendors: [] } }),
  } as unknown as Response);
}

function bodyOf(call: [unknown, unknown]): Record<string, unknown> {
  return JSON.parse(String((call[1] as RequestInit).body)) as Record<string, unknown>;
}

function findCall(
  spy: ReturnType<typeof vi.spyOn>,
  path: string,
): [unknown, unknown] | undefined {
  return spy.mock.calls.find((call: [unknown, unknown]) =>
    String(call[0]).includes(path),
  ) as [unknown, unknown] | undefined;
}

async function expandBalancedAndQuote(
  batteries: readonly QuickDesignBatterySizing[],
): Promise<ReturnType<typeof vi.spyOn>> {
  const spy = stubFetch();
  const output = generateQuickDesignScenarios(INPUT, batteries);
  render(
    <QuickDesignResults output={output} onCustomize={() => {}} onReset={() => {}} />,
  );

  fireEvent.click(screen.getAllByText('View Full Design')[1]);

  await waitFor(() => {
    expect(findCall(spy, 'match-products')).toBeDefined();
  });

  fireEvent.click(screen.getByText('Request quote'));

  await waitFor(() => {
    expect(findCall(spy, '/api/v1/quotes')).toBeDefined();
  });

  return spy;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('QuickDesignResults catalogue chemistry', () => {
  it('should post VRLA to both catalogue bodies for a lead-acid battery', async () => {
    const spy = await expandBalancedAndQuote(VRLA_BATTERIES);

    const matchBody = bodyOf(findCall(spy, 'match-products')!);
    expect(matchBody.chemistry).toBe('VRLA');

    const quoteBody = bodyOf(findCall(spy, '/api/v1/quotes')!);
    expect(quoteBody.chemistry).toBe('VRLA');
  });

  it('should keep LiFePO4 for a lithium battery', async () => {
    const spy = await expandBalancedAndQuote(LITHIUM_BATTERIES);

    const matchBody = bodyOf(findCall(spy, 'match-products')!);
    expect(matchBody.chemistry).toBe('LiFePO4');

    const quoteBody = bodyOf(findCall(spy, '/api/v1/quotes')!);
    expect(quoteBody.chemistry).toBe('LiFePO4');
  });
});
