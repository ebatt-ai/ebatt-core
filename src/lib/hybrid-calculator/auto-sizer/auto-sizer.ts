/**
 * Auto-Sizer — EBATT-109 Sprint 1
 *
 * Main entry point: converts 5 Quick Design answers into 3 optimized
 * SimulationInput configurations with heuristic cost/performance metrics.
 *
 * Pure function — no network calls and no side effects on the sync path.
 *
 * EBATT-227 Sprint 2 added an optional async path: when callers pass a
 * `D1Database` with `countryCode` / `regionCode`, the layered cost
 * resolver is consulted and the call returns a promise.
 *
 * EBATT-944 Sprint 3 makes the CYC-1 batteries a required argument: the
 * unsourced 0.80 heuristic is gone, so a caller must pass the three banks the
 * route sized. The one-argument overload was removed on purpose.
 */

import { getRegionalConfig } from '../cost-model/defaults';
import { resolveCostConfig } from '../cost-model/cost-data-service';
import {
  sizePV,
  sizeGenerator,
  computeMetrics,
  BUDGET_SCENARIOS,
} from './sizing-rules';
import { buildBatteryParams, buildSimulationInput } from './simulation-input';
import { buildScenarioBases } from './scenario-bases';
import type {
  QuickDesignInput,
  AutoSizerOutput,
  QuickDesignScenario,
  QuickDesignBatterySizing,
} from './types';
import type { CostModelConfig } from '../cost-model/types';
import type { D1Database, KVNamespace } from '@/lib/cloudflare-types';

/** Optional resolver wiring for the async path. */
export interface QuickDesignResolverOptions {
  db: D1Database;
  kv?: KVNamespace | null;
  countryCode?: string | null;
  regionCode?: string | null;
}

/**
 * Generate 3 Quick Design scenarios from 5 user answers and the three CYC-1
 * batteries the sizing route returned (`SCENARIO_ORDER`: economy, balanced,
 * premium).
 *
 * Sync path: pass `input` and `batteries`. Cost config comes from the
 * regional preset matching `inferRegion(country)`.
 *
 * Async path (EBATT-227 Sprint 2): add `options` with a `D1Database` and
 * either a `countryCode` or `regionCode`. The cost config is resolved via
 * the layered resolver (vendor → country → region → global).
 *
 * @throws Error if applicationId doesn't match a known preset, or if
 *         `batteries` does not line up with the three budget bases
 */
export function generateQuickDesignScenarios(
  input: QuickDesignInput,
  batteries: readonly QuickDesignBatterySizing[],
): AutoSizerOutput;
export function generateQuickDesignScenarios(
  input: QuickDesignInput,
  batteries: readonly QuickDesignBatterySizing[],
  options: QuickDesignResolverOptions,
): Promise<AutoSizerOutput>;
export function generateQuickDesignScenarios(
  input: QuickDesignInput,
  batteries: readonly QuickDesignBatterySizing[],
  options?: QuickDesignResolverOptions,
): AutoSizerOutput | Promise<AutoSizerOutput> {
  const { regionId, peakSunHours, bases } = buildScenarioBases(input);
  if (batteries.length !== bases.length) {
    throw new Error(
      `Expected ${bases.length} CYC-1 batteries for ${bases.length} scenarios, received ${batteries.length}`,
    );
  }

  const useResolver =
    options?.db != null &&
    (options.countryCode != null || options.regionCode != null);

  const buildOutput = (costConfig: CostModelConfig): AutoSizerOutput => {
    const scenarios = bases.map((basis, index): QuickDesignScenario => {
      const scenario = BUDGET_SCENARIOS[basis.budgetPreference];

      const pvWatts = sizePV(
        basis.dailyLoadKWh,
        peakSunHours,
        scenario.pvCoverageFraction,
      );
      const generatorKW = sizeGenerator(
        basis.peakLoadKW,
        scenario.generatorSizingFraction,
      );

      const simulationInput = buildSimulationInput({
        scaledSummerLoads: [...basis.scaledSummerLoads],
        scaledWinterLoads: [...basis.scaledWinterLoads],
        latitude: input.location.latitude,
        pvWatts,
        battery: buildBatteryParams(batteries[index]),
        generatorKW,
        controlMode: scenario.controlMode,
        solarData: input.solarData,
        fuelCostPerLitre: scenario.fuelCostPerLitre,
      });

      const metrics = computeMetrics(
        simulationInput,
        costConfig,
        scenario.fuelCostPerLitre,
      );

      return {
        label: scenario.label,
        budgetPreference: basis.budgetPreference,
        simulationInput,
        costConfig,
        metrics,
        batterySizing: batteries[index],
      };
    }) as [QuickDesignScenario, QuickDesignScenario, QuickDesignScenario];

    return {
      scenarios,
      input,
      peakSunHours,
      regionId,
    };
  };

  if (useResolver) {
    return resolveCostConfig(options!.db, options!.kv ?? null, {
      countryCode: options!.countryCode ?? null,
      regionCode: options!.regionCode ?? null,
      regionId,
    }).then((resolved) => buildOutput(resolved.config));
  }

  return buildOutput(getRegionalConfig(regionId));
}
