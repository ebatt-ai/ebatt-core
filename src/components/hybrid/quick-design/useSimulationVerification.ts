/**
 * useSimulationVerification — EBATT-109 Sprint 5 Phase 3
 *
 * After Quick Design shows heuristic results, fires 3 background simulations
 * to verify accuracy. Compares simulation metrics against heuristic estimates
 * and returns a verification status + optionally refined metrics.
 */

import { useState, useEffect, useRef } from 'react';
import type { AutoSizerOutput, QuickDesignMetrics } from '@/lib/hybrid-calculator/auto-sizer/types';
import type { SimulationInput } from '@/lib/hybrid-calculator/engine/types';

export type VerificationStatus = 'pending' | 'verified' | 'refined' | 'failed';

/** Flatten SimulationInput into the shape expected by createSimulationSchema. */
export function buildApiBody(input: SimulationInput): Record<string, unknown> {
  return {
    topology: input.system.topology,
    controlMode: input.system.controlMode,
    latitude: input.system.latitude,
    seed: input.seed,
    load: input.load,
    pv: input.pv,
    battery: input.battery,
    generator: input.generator,
  };
}

export interface VerificationResult {
  status: VerificationStatus;
  /** Per-scenario refined metrics (only set when status is 'refined') */
  refinedMetrics?: QuickDesignMetrics[];
}

const TOLERANCE = 0.15; // 15% delta threshold

interface SimulationResponse {
  success: boolean;
  result?: {
    summary?: {
      totalEnergyDemand?: number;
      pvOutput?: { usefulPV?: number };
      generatorOutput?: { fuelUsed?: number };
    };
  };
}

function deriveRenewableFraction(summary: SimulationResponse['result']): number | null {
  const demand = summary?.summary?.totalEnergyDemand;
  const usefulPV = summary?.summary?.pvOutput?.usefulPV;
  if (!demand || demand <= 0 || usefulPV === undefined) return null;
  return Math.min(usefulPV / demand, 1);
}

function isWithinTolerance(heuristic: number, simulated: number): boolean {
  if (heuristic === 0 && simulated === 0) return true;
  if (heuristic === 0) return simulated < 0.05;
  return Math.abs((simulated - heuristic) / heuristic) <= TOLERANCE;
}

export function useSimulationVerification(output: AutoSizerOutput): VerificationResult {
  const [result, setResult] = useState<VerificationResult>({ status: 'pending' });
  const hasFired = useRef(false);

  useEffect(() => {
    if (hasFired.current) return;
    hasFired.current = true;

    const controller = new AbortController();

    async function verify(): Promise<void> {
      try {
        const malformed = output.scenarios.some((scenario) => {
          const input = scenario.simulationInput;
          return input.system?.topology == null
            || input.system?.latitude == null
            || input.load == null;
        });
        if (malformed) {
          setResult({ status: 'failed' });
          return;
        }

        const promises = output.scenarios.map((scenario) =>
          fetch('/api/v1/hybrid/simulations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(buildApiBody(scenario.simulationInput)),
            signal: controller.signal,
          }).then((res) => (res.ok ? res.json() as Promise<SimulationResponse> : null))
            .catch(() => null),
        );

        const responses = await Promise.all(promises);

        // Check if all requests failed
        if (responses.every((r) => r === null)) {
          setResult({ status: 'failed' });
          return;
        }

        let needsRefinement = false;
        const refinedMetrics: QuickDesignMetrics[] = [];

        for (let i = 0; i < output.scenarios.length; i++) {
          const heuristic = output.scenarios[i].metrics;
          const simResponse = responses[i];
          const simRenewable = simResponse ? deriveRenewableFraction(simResponse.result) : null;

          if (simRenewable === null) {
            // This scenario's sim failed — keep heuristic
            refinedMetrics.push({ ...heuristic });
            continue;
          }

          if (!isWithinTolerance(heuristic.renewableFraction, simRenewable)) {
            needsRefinement = true;
            // Derive a refined estimate by scaling metrics proportionally
            const ratio = heuristic.renewableFraction > 0
              ? simRenewable / heuristic.renewableFraction
              : 1;
            refinedMetrics.push({
              ...heuristic,
              renewableFraction: simRenewable,
              // If renewable fraction changed, adjust fuel cost inversely
              monthlyFuelCost: heuristic.monthlyFuelCost * (1 / Math.max(ratio, 0.1)),
            });
          } else {
            refinedMetrics.push({ ...heuristic });
          }
        }

        if (needsRefinement) {
          setResult({ status: 'refined', refinedMetrics });
        } else {
          setResult({ status: 'verified' });
        }
      } catch {
        if (!controller.signal.aborted) {
          setResult({ status: 'failed' });
        }
      }
    }

    verify();

    return () => { controller.abort(); };
  }, [output]);

  return result;
}
