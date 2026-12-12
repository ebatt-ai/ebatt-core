/**
 * AI tool for hybrid energy system cost analysis.
 * Factory pattern: createCostAnalysisTools(env) returns tool set.
 *
 * EBATT-107 Sprint 2.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { getSimulation } from '@/lib/hybrid-calculator/queries';
import { retrieveSimulationOutput } from '@/lib/hybrid-calculator/storage';
import {
  computeCosts,
  computeComponentCosts,
  computeAnnualOperatingCosts,
  getBatteryReplacementYears,
  resolveCostConfig,
  REGIONAL_PRESETS,
} from '@/lib/hybrid-calculator/cost-model';
import type { CostAttribution, CostModelConfig } from '@/lib/hybrid-calculator/cost-model';
import type { SimulationInput } from '@/lib/hybrid-calculator/engine/types';

/**
 * Format a dollar amount for display.
 */
function fmtDollar(n: number): string {
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

/**
 * Format a percentage for display.
 */
function fmtPct(n: number, total: number): string {
  if (total <= 0) return '0%';
  return `${((n / total) * 100).toFixed(1)}%`;
}

/**
 * Collapse the per-field attribution list into a short list of unique source
 * strings the chat layer can mention to the user (e.g. "Estimated from
 * CSIRO GenCost 2025, IRENA 2023"). Preserves source order of first
 * appearance.
 */
function summariseAttributionSources(attributions: CostAttribution[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of attributions) {
    if (seen.has(a.source)) continue;
    seen.add(a.source);
    out.push(a.source);
  }
  return out;
}

/**
 * Create cost analysis tools with injected env bindings.
 * @param userId - Authenticated user ID for ownership checks.
 */
export function createCostAnalysisTools(env: AIEnv, userId?: string) {
  return {
    estimateSystemCost: tool({
      description:
        'Estimate the cost of a hybrid energy system based on a completed simulation. Returns LCOE ($/kWh), capital expenditure breakdown (PV/battery/generator/BOS), annual operating costs (fuel/O&M), lifecycle NPV, and battery replacement schedule. Use after a hybrid simulation has completed.',
      inputSchema: z.object({
        simulationId: z.string().describe('ID of a completed hybrid simulation'),
        regionId: z
          .enum(['global', 'sub-saharan-africa', 'southeast-asia'])
          .default('global')
          .describe('Regional cost preset'),
        countryCode: z
          .string()
          .min(2)
          .max(8)
          .optional()
          .describe('ISO 3166-1 alpha-2 country code (e.g. AU, NZ) — overrides project context'),
        regionCode: z
          .string()
          .min(2)
          .max(64)
          .optional()
          .describe('Sub-national code (e.g. NSW, NI) when countryCode is set'),
        batteryCapacityKwhOverride: z
          .number()
          .positive()
          .optional()
          .describe('Override battery capacity in kWh (use engine-derived value if available)'),
      }),
      execute: async (params) => {
        const startMs = Date.now();

        try {
          // Validate simulation exists and is complete
          const simulation = await getSimulation(env.DB, params.simulationId);
          if (!simulation) {
            return {
              error: 'Simulation not found. Please provide a valid simulation ID.',
              processingTimeMs: Date.now() - startMs,
            };
          }

          // Ownership check — matches route.ts:59-61 pattern
          if (userId && simulation.userId !== userId) {
            return {
              error: 'You do not own this simulation.',
              processingTimeMs: Date.now() - startMs,
            };
          }

          if (simulation.status !== 'completed') {
            return {
              error: `Simulation is "${simulation.status}" — cost analysis requires a completed simulation. Run the simulation first.`,
              processingTimeMs: Date.now() - startMs,
            };
          }

          // Load r2_key and input_json from D1
          const row = await env.DB
            .prepare('SELECT r2_key, input_json FROM hybrid_simulations WHERE id = ?')
            .bind(params.simulationId)
            .first<{ r2_key: string | null; input_json: string | null }>();

          if (!row?.r2_key) {
            return {
              error: 'Simulation output not available in storage.',
              processingTimeMs: Date.now() - startMs,
            };
          }

          // Load output from R2
          if (!env.WORKFLOW_OUTPUTS) {
            return {
              error: 'Storage binding not configured.',
              processingTimeMs: Date.now() - startMs,
            };
          }
          const output = await retrieveSimulationOutput(env.WORKFLOW_OUTPUTS, row.r2_key);
          if (!output) {
            return {
              error: 'Failed to retrieve simulation output from storage.',
              processingTimeMs: Date.now() - startMs,
            };
          }

          // Parse input — dedicated try/catch for structured error
          let input: SimulationInput;
          try {
            input = JSON.parse(row.input_json ?? '{}') as SimulationInput;
          } catch {
            return {
              error: 'Failed to parse simulation input data.',
              processingTimeMs: Date.now() - startMs,
            };
          }

          // Resolve config via the layered resolver (EBATT-227).
          const resolved = await resolveCostConfig(env.DB, env.AI_CACHE ?? null, {
            countryCode: params.countryCode ?? null,
            regionCode: params.regionCode ?? null,
            regionId: params.regionId,
          });
          const config: CostModelConfig = {
            ...resolved.config,
            ...(params.batteryCapacityKwhOverride != null
              ? { batteryCapacityKwhOverride: params.batteryCapacityKwhOverride }
              : {}),
          };

          // Run cost analysis
          const costResult = computeCosts(config, input, output.summary);
          const componentCosts = computeComponentCosts(input, config);
          const annualCosts = computeAnnualOperatingCosts(input, output.summary, config, componentCosts);
          const replacementYears = getBatteryReplacementYears(config);

          const regionPreset = REGIONAL_PRESETS.find((p) => p.id === params.regionId);
          const sourceSummary = summariseAttributionSources(resolved.attributions);

          const warnings: string[] = [];
          if (output.summary.totalEnergyDemand <= 0) {
            warnings.push('Zero demand — LCOE is not meaningful for this simulation');
          }

          return {
            lcoe: costResult.lcoe,
            lcoeFormatted: costResult.lcoe > 0
              ? `$${costResult.lcoe.toFixed(4)}/kWh`
              : '$0.00/kWh (no demand)',
            regionName: regionPreset?.name ?? 'Global Average',
            regionId: params.regionId,
            resolvedCountry: params.countryCode ?? null,
            resolvedRegion: params.regionCode ?? null,
            attributions: resolved.attributions,
            overallConfidence: resolved.overallConfidence,
            sourceSummary,
            capex: {
              pv: fmtDollar(componentCosts.pvCapex),
              pvPct: fmtPct(componentCosts.pvCapex, componentCosts.totalCapex),
              battery: fmtDollar(componentCosts.batteryCapex),
              batteryPct: fmtPct(componentCosts.batteryCapex, componentCosts.totalCapex),
              generator: fmtDollar(componentCosts.generatorCapex),
              generatorPct: fmtPct(componentCosts.generatorCapex, componentCosts.totalCapex),
              bos: fmtDollar(componentCosts.bosCapex),
              bosPct: fmtPct(componentCosts.bosCapex, componentCosts.totalCapex),
              total: fmtDollar(componentCosts.totalCapex),
            },
            annualCosts: {
              fuel: fmtDollar(annualCosts.fuel),
              pvOM: fmtDollar(annualCosts.pvOM),
              batteryOM: fmtDollar(annualCosts.batteryOM),
              generatorOM: fmtDollar(annualCosts.generatorOMFixed + annualCosts.generatorOMRuntime),
              totalAnnual: fmtDollar(annualCosts.totalAnnual),
            },
            lifecycle: {
              npv: fmtDollar(costResult.lifecycleCost),
              projectYears: config.projectLifetimeYears,
              discountRate: `${(config.discountRate * 100).toFixed(1)}%`,
            },
            batteryReplacementYears: replacementYears,
            ...(warnings.length > 0 ? { warnings } : {}),
            processingTimeMs: Date.now() - startMs,
          };
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : 'Cost analysis failed',
            processingTimeMs: Date.now() - startMs,
          };
        }
      },
    }),
  };
}
