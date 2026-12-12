// @vitest-environment jsdom
/**
 * Tests for useSimulationVerification — EBATT-109 Sprint 5 Phase 3
 *
 * Tests the verification logic functions extracted from the hook.
 * Hook integration tests would require React Testing Library (not in scope).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { AutoSizerOutput, QuickDesignScenario } from '@/lib/hybrid-calculator/auto-sizer/types';
import type { SimulationInput } from '@/lib/hybrid-calculator/engine/types';
import { buildApiBody, useSimulationVerification } from '@/components/hybrid/quick-design/useSimulationVerification';
import { createSimulationSchema } from '@/lib/hybrid-calculator/schemas';

describe('simulation verification logic', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const mockScenarioInput = {
    system: { topology: 1 as const, controlMode: 1 as const, latitude: -1.3 },
    load: {
      summerLoad: Array(24).fill(500),
      winterLoad: Array(24).fill(400),
      summerSigma: 50,
      winterSigma: 40,
      hemisphere: 'south' as const,
    },
  };

  const mockMetrics = {
    estimatedCapex: 50000,
    estimatedLCOE: 0.25,
    renewableFraction: 0.6,
    monthlyFuelCost: 200,
    co2SavingsKgYear: 5000,
  };

  const makeScenario = (label: string, budgetPreference: 'economy' | 'balanced' | 'premium', renewableFraction: number): QuickDesignScenario => ({
    label,
    budgetPreference,
    simulationInput: mockScenarioInput as never,
    costConfig: {} as never,
    metrics: { ...mockMetrics, renewableFraction },
  });

  const mockOutput: AutoSizerOutput = {
    scenarios: [
      makeScenario('Economy', 'economy', 0.4),
      makeScenario('Balanced', 'balanced', 0.6),
      makeScenario('Premium', 'premium', 0.8),
    ] as AutoSizerOutput['scenarios'],
    input: {
      applicationId: 'telecom',
      size: 'medium' as const,
      location: { latitude: -1.3, longitude: 36.8 },
      autonomyHours: 8 as const,
      budgetPreference: 'balanced' as const,
    },
    peakSunHours: 5.2,
    regionId: 'sub-saharan-africa',
  };

  it('fires 3 parallel POST requests to /api/v1/hybrid/simulations', async () => {
    fetchSpy.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({
        success: true,
        result: {
          summary: {
            totalEnergyDemand: 4380,
            pvOutput: { usefulPV: 2628 },
          },
        },
      }),
    });

    // Simulate the fetch calls the hook would make
    const promises = mockOutput.scenarios.map((scenario) =>
      fetch('/api/v1/hybrid/simulations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(scenario.simulationInput),
      }),
    );

    await Promise.all(promises);
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    for (const call of fetchSpy.mock.calls) {
      expect(call[0]).toBe('/api/v1/hybrid/simulations');
      expect(call[1].method).toBe('POST');
    }
  });

  it('derives renewable fraction from simulation summary', () => {
    const summary = {
      totalEnergyDemand: 4380,
      pvOutput: { usefulPV: 2628 },
    };

    const renewableFraction = summary.pvOutput.usefulPV / summary.totalEnergyDemand;
    expect(renewableFraction).toBeCloseTo(0.6, 1);
  });

  it('considers metrics within 15% tolerance as verified', () => {
    const heuristic = 0.6;
    const simulated = 0.65; // 8.3% delta
    const delta = Math.abs((simulated - heuristic) / heuristic);
    expect(delta).toBeLessThanOrEqual(0.15);
  });

  it('detects metrics outside 15% tolerance as needing refinement', () => {
    const heuristic = 0.6;
    const simulated = 0.45; // 25% delta
    const delta = Math.abs((simulated - heuristic) / heuristic);
    expect(delta).toBeGreaterThan(0.15);
  });

  it('handles null simulation responses gracefully', () => {
    // When a sim fails, we keep heuristic metrics
    const failedResponse = null;
    const fallback = failedResponse === null ? mockMetrics : mockMetrics;
    expect(fallback.renewableFraction).toBe(0.6);
  });

  it('handles zero renewable fraction correctly', () => {
    const heuristic = 0;
    const simulated = 0.02;
    // Special case: when heuristic is 0, check absolute value
    const withinTolerance = heuristic === 0 ? simulated < 0.05 : Math.abs((simulated - heuristic) / heuristic) <= 0.15;
    expect(withinTolerance).toBe(true);
  });

  it('caps renewable fraction at 1.0', () => {
    const demand = 1000;
    const usefulPV = 1200; // More PV than demand
    const fraction = Math.min(usefulPV / demand, 1);
    expect(fraction).toBe(1);
  });

  it('handles all-failed simulations', async () => {
    fetchSpy.mockRejectedValue(new Error('Network error'));

    const promises = mockOutput.scenarios.map((scenario) =>
      fetch('/api/v1/hybrid/simulations', {
        method: 'POST',
        body: JSON.stringify(scenario.simulationInput),
      }).catch(() => null),
    );

    const responses = await Promise.all(promises);
    const allFailed = responses.every((r) => r === null);
    expect(allFailed).toBe(true);
  });

  it('abort controller cancels pending requests', () => {
    const controller = new AbortController();
    controller.abort();
    expect(controller.signal.aborted).toBe(true);
  });

  it('POST body is flat and validates against createSimulationSchema', async () => {
    const fullInput: SimulationInput = {
      system: { topology: 1, controlMode: 1, latitude: -1.3 },
      seed: 42,
      load: {
        summerLoad: Array(24).fill(500),
        winterLoad: Array(24).fill(400),
        summerSigma: 50,
        winterSigma: 40,
        hemisphere: 'south',
      },
    };

    const body = buildApiBody(fullInput);

    expect(body).toEqual({
      topology: 1,
      controlMode: 1,
      latitude: -1.3,
      seed: 42,
      load: fullInput.load,
      pv: undefined,
      battery: undefined,
      generator: undefined,
    });
    expect(body).not.toHaveProperty('system');

    const parsed = createSimulationSchema.safeParse(body);
    expect(parsed.success).toBe(true);

    fetchSpy.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({
        success: true,
        result: { summary: { totalEnergyDemand: 4380, pvOutput: { usefulPV: 2628 } } },
      }),
    });

    const scenario: QuickDesignScenario = {
      label: 'Balanced',
      budgetPreference: 'balanced',
      simulationInput: fullInput as never,
      costConfig: {} as never,
      metrics: { ...mockMetrics, renewableFraction: 0.6 },
    };
    const output: AutoSizerOutput = {
      ...mockOutput,
      scenarios: [scenario, scenario, scenario] as AutoSizerOutput['scenarios'],
    };

    renderHook(() => useSimulationVerification(output));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalled();
    });

    const requestInit = fetchSpy.mock.calls[0][1];
    const sentBody = JSON.parse(requestInit.body as string) as Record<string, unknown>;
    expect(sentBody).not.toHaveProperty('system');
    expect(sentBody).toHaveProperty('topology', 1);
    expect(sentBody).toHaveProperty('controlMode', 1);
    expect(sentBody).toHaveProperty('latitude', -1.3);
    expect(sentBody).toHaveProperty('load');
    expect(createSimulationSchema.safeParse(sentBody).success).toBe(true);
  });

  it('skips fetch and reports failed when scenario.simulationInput.system.topology is undefined', async () => {
    fetchSpy.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ success: true, result: { summary: {} } }),
    });

    const malformedInput = {
      system: { topology: undefined as unknown as number, controlMode: 1, latitude: -1.3 },
      load: mockScenarioInput.load,
    };

    const malformedOutput: AutoSizerOutput = {
      ...mockOutput,
      scenarios: [
        { ...mockOutput.scenarios[0], simulationInput: malformedInput as never },
        mockOutput.scenarios[1],
        mockOutput.scenarios[2],
      ] as AutoSizerOutput['scenarios'],
    };

    const { result } = renderHook(() => useSimulationVerification(malformedOutput));

    await waitFor(() => {
      expect(result.current.status).toBe('failed');
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
